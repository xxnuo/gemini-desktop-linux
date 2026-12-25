package cua

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/godbus/dbus/v5"
)

const (
	portalBusName        = "org.freedesktop.portal.Desktop"
	portalObjPath        = dbus.ObjectPath("/org/freedesktop/portal/desktop")
	portalRemoteDesktop  = "org.freedesktop.portal.RemoteDesktop"
	portalScreenCast     = "org.freedesktop.portal.ScreenCast"
	portalScreenshot     = "org.freedesktop.portal.Screenshot"
	portalRequestIface   = "org.freedesktop.portal.Request"
	portalSessionIface   = "org.freedesktop.portal.Session"
	portalTokenFilename  = "cua-portal-token"
	evdevButtonLeft      = int32(272)
	evdevButtonRight     = int32(273)
	evdevButtonMiddle    = int32(274)
	portalAxisVertical   = uint32(0)
	portalAxisHorizontal = uint32(1)
)

// ProbeWaylandPortal reports whether org.freedesktop.portal.RemoteDesktop supports
// both keyboard (1) and pointer (2) injection.
func ProbeWaylandPortal(ctx context.Context) bool {
	cctx, cancel := context.WithTimeout(ctx, 750*time.Millisecond)
	defer cancel()
	conn, err := dbus.SessionBus()
	if err != nil {
		return false
	}
	done := make(chan bool, 1)
	go func() {
		v, err := conn.Object(portalBusName, portalObjPath).GetProperty(portalRemoteDesktop + ".AvailableDeviceTypes")
		if err != nil {
			done <- false
			return
		}
		if mask, ok := v.Value().(uint32); ok {
			done <- (mask & 3) == 3
			return
		}
		done <- false
	}()
	select {
	case ok := <-done:
		return ok
	case <-cctx.Done():
		return false
	}
}

// WaylandPortalBackend implements Backend over xdg-desktop-portal RemoteDesktop + ScreenCast + PipeWire/GStreamer.
type WaylandPortalBackend struct {
	stateDir  string
	tokenPath string
	selfPID   map[int]bool

	mu          sync.Mutex
	conn        *dbus.Conn
	sessionPath dbus.ObjectPath
	streamNode  uint32
	streamW     int
	streamH     int
	closed      bool
	sigCh       chan *dbus.Signal

	capMu      sync.Mutex
	gstCmd     *exec.Cmd
	pwFile     *os.File
	lastFrame  *image.RGBA
	lastSeq    uint64
	frameCond  *sync.Cond
	capRunning bool
}

// NewWaylandPortalBackend constructs a lazy Wayland portal backend.
// The permission prompt is triggered lazily on the first CUA call rather than at daemon startup.
func NewWaylandPortalBackend(cfg BackendConfig) (*WaylandPortalBackend, error) {
	conn, err := dbus.SessionBus()
	if err != nil {
		return nil, fmt.Errorf("wayland portal dbus connect: %w", err)
	}
	tokPath := ""
	if strings.TrimSpace(cfg.StateDir) != "" {
		tokPath = filepath.Join(cfg.StateDir, portalTokenFilename)
	}
	b := &WaylandPortalBackend{
		stateDir:  cfg.StateDir,
		tokenPath: tokPath,
		selfPID:   collectSelfPIDs(cfg.ParentPID),
		conn:      conn,
	}
	b.frameCond = sync.NewCond(&b.capMu)
	return b, nil
}

func (b *WaylandPortalBackend) Name() string {
	return "wayland-portal"
}

func (b *WaylandPortalBackend) SelfPIDs() map[int]bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make(map[int]bool, len(b.selfPID))
	for k, v := range b.selfPID {
		out[k] = v
	}
	return out
}

func (b *WaylandPortalBackend) Close() error {
	b.mu.Lock()
	b.closed = true
	b.teardownSessionLocked()
	b.mu.Unlock()
	return nil
}

func (b *WaylandPortalBackend) teardownSessionLocked() {
	b.stopCapturePipe()
	if b.sessionPath != "" {
		_ = b.conn.Object(portalBusName, b.sessionPath).Call(portalSessionIface+".Close", 0).Err
		b.sessionPath = ""
	}
	if b.sigCh != nil {
		b.conn.RemoveSignal(b.sigCh)
		b.sigCh = nil
	}
	b.streamNode = 0
	b.streamW = 0
	b.streamH = 0
}

func (b *WaylandPortalBackend) stopCapturePipe() {
	b.capMu.Lock()
	cmd := b.gstCmd
	pw := b.pwFile
	b.gstCmd = nil
	b.pwFile = nil
	b.capRunning = false
	b.frameCond.Broadcast()
	b.capMu.Unlock()
	if cmd != nil && cmd.Process != nil {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
	}
	if pw != nil {
		_ = pw.Close()
	}
}

func randomPortalToken(prefix string) string {
	var raw [8]byte
	_, _ = rand.Read(raw[:])
	return prefix + "_" + hex.EncodeToString(raw[:])
}

func portalSenderName(conn *dbus.Conn) string {
	names := conn.Names()
	for _, n := range names {
		if strings.HasPrefix(n, ":") {
			return strings.ReplaceAll(strings.TrimPrefix(n, ":"), ".", "_")
		}
	}
	return ""
}

func (b *WaylandPortalBackend) loadRestoreToken() string {
	if b.tokenPath == "" {
		return ""
	}
	raw, err := os.ReadFile(b.tokenPath)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

func (b *WaylandPortalBackend) saveRestoreToken(tok string) {
	tok = strings.TrimSpace(tok)
	if b.tokenPath == "" || tok == "" {
		return
	}
	_ = os.MkdirAll(filepath.Dir(b.tokenPath), 0o700)
	tmp := fmt.Sprintf("%s.%d.tmp", b.tokenPath, os.Getpid())
	if err := os.WriteFile(tmp, []byte(tok+"\n"), 0o600); err == nil {
		_ = os.Rename(tmp, b.tokenPath)
	}
}

func (b *WaylandPortalBackend) callPortalRequestLocked(ctx context.Context, iface, method string, args ...any) (uint32, map[string]dbus.Variant, error) {
	token := randomPortalToken("cua")
	sender := portalSenderName(b.conn)
	if sender == "" {
		return 2, nil, errors.New("wayland portal: cannot determine unique D-Bus name")
	}
	expectedPath := dbus.ObjectPath(fmt.Sprintf("/org/freedesktop/portal/desktop/request/%s/%s", sender, token))

	// Inject handle_token into the trailing options map (always last arg).
	if len(args) > 0 {
		if opts, ok := args[len(args)-1].(map[string]dbus.Variant); ok {
			opts["handle_token"] = dbus.MakeVariant(token)
		}
	}

	// Subscribe to Response BEFORE making the D-Bus call to avoid missing fast replies.
	ch := make(chan *dbus.Signal, 4)
	b.conn.Signal(ch)
	defer b.conn.RemoveSignal(ch)
	_ = b.conn.AddMatchSignal(
		dbus.WithMatchInterface(portalRequestIface),
		dbus.WithMatchMember("Response"),
		dbus.WithMatchObjectPath(expectedPath),
	)
	defer func() {
		_ = b.conn.RemoveMatchSignal(
			dbus.WithMatchInterface(portalRequestIface),
			dbus.WithMatchMember("Response"),
			dbus.WithMatchObjectPath(expectedPath),
		)
	}()

	var handle dbus.ObjectPath
	call := b.conn.Object(portalBusName, portalObjPath).CallWithContext(ctx, iface+"."+method, 0, args...)
	if call.Err != nil {
		return 2, nil, fmt.Errorf("portal %s.%s: %w", iface, method, call.Err)
	}
	if err := call.Store(&handle); err != nil {
		return 2, nil, fmt.Errorf("portal %s.%s store handle: %w", iface, method, err)
	}
	if handle != expectedPath {
		_ = b.conn.AddMatchSignal(
			dbus.WithMatchInterface(portalRequestIface),
			dbus.WithMatchMember("Response"),
			dbus.WithMatchObjectPath(handle),
		)
		defer func() {
			_ = b.conn.RemoveMatchSignal(
				dbus.WithMatchInterface(portalRequestIface),
				dbus.WithMatchMember("Response"),
				dbus.WithMatchObjectPath(handle),
			)
		}()
	}

	for {
		select {
		case sig := <-ch:
			if sig == nil || (sig.Path != expectedPath && sig.Path != handle) {
				continue
			}
			if sig.Name == portalRequestIface+".Response" {
				return decodePortalResponse(sig.Body)
			}
		case <-ctx.Done():
			return 2, nil, ctx.Err()
		}
	}
}

func decodePortalResponse(body []any) (uint32, map[string]dbus.Variant, error) {
	if len(body) < 1 {
		return 2, nil, errors.New("portal Response missing status code")
	}
	code, ok := body[0].(uint32)
	if !ok {
		return 2, nil, fmt.Errorf("portal Response unexpected status type %T", body[0])
	}
	results := map[string]dbus.Variant{}
	if len(body) >= 2 {
		if m, ok := body[1].(map[string]dbus.Variant); ok {
			results = m
		}
	}
	return code, results, nil
}

func (b *WaylandPortalBackend) ensureSessionLocked(ctx context.Context) error {
	if b.closed {
		return errors.New("wayland portal backend closed")
	}
	if b.sessionPath != "" {
		return nil
	}

	sctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()

	// 1. CreateSession
	sessTok := randomPortalToken("sess")
	code, res, err := b.callPortalRequestLocked(sctx, portalRemoteDesktop, "CreateSession", map[string]dbus.Variant{
		"session_handle_token": dbus.MakeVariant(sessTok),
	})
	if err != nil {
		return err
	}
	if code != 0 {
		return &PolicyError{Code: ErrCodeSecurityBlocked, Message: fmt.Sprintf("Wayland RemoteDesktop session denied (code=%d)", code)}
	}
	sessStr, _ := res["session_handle"].Value().(string)
	if sessStr == "" {
		return errors.New("portal CreateSession returned empty session_handle")
	}
	sessPath := dbus.ObjectPath(sessStr)
	b.sessionPath = sessPath

	// Watch Session.Closed to invalidate state if user revokes sharing.
	sigCh := make(chan *dbus.Signal, 4)
	b.sigCh = sigCh
	b.conn.Signal(sigCh)
	_ = b.conn.AddMatchSignal(
		dbus.WithMatchInterface(portalSessionIface),
		dbus.WithMatchMember("Closed"),
		dbus.WithMatchObjectPath(sessPath),
	)
	go func(target dbus.ObjectPath, ch chan *dbus.Signal) {
		for sig := range ch {
			if sig != nil && sig.Path == target && sig.Name == portalSessionIface+".Closed" {
				b.mu.Lock()
				if b.sessionPath == target {
					b.teardownSessionLocked()
				}
				b.mu.Unlock()
				return
			}
		}
	}(sessPath, sigCh)

	restoreTok := b.loadRestoreToken()

	// 2. SelectDevices (keyboard=1 | pointer=2 = 3, persist_mode=2)
	devOpts := map[string]dbus.Variant{
		"types":        dbus.MakeVariant(uint32(3)),
		"persist_mode": dbus.MakeVariant(uint32(2)),
	}
	if restoreTok != "" {
		devOpts["restore_token"] = dbus.MakeVariant(restoreTok)
	}
	code, _, err = b.callPortalRequestLocked(sctx, portalRemoteDesktop, "SelectDevices", sessPath, devOpts)
	if err != nil {
		b.teardownSessionLocked()
		return err
	}
	if code != 0 {
		b.teardownSessionLocked()
		return &PolicyError{Code: ErrCodeSecurityBlocked, Message: fmt.Sprintf("Wayland input device selection denied (code=%d)", code)}
	}

	// 3. ScreenCast.SelectSources (MONITOR=1, embedded cursor=2 fallback hidden=1)
	// On a combined RemoteDesktop session, persist_mode and restore_token must only
	// be passed to RemoteDesktop.SelectDevices; passing them to ScreenCast.SelectSources
	// causes xdg-desktop-portal to reject the call with InvalidArgument.
	scOpts := map[string]dbus.Variant{
		"types":       dbus.MakeVariant(uint32(1)),
		"multiple":    dbus.MakeVariant(false),
		"cursor_mode": dbus.MakeVariant(uint32(2)),
	}
	if code, _, err = b.callPortalRequestLocked(sctx, portalScreenCast, "SelectSources", sessPath, scOpts); err != nil || code != 0 {
		scOpts["cursor_mode"] = dbus.MakeVariant(uint32(1))
		code, _, err = b.callPortalRequestLocked(sctx, portalScreenCast, "SelectSources", sessPath, scOpts)
		if err != nil || code != 0 {
			// Continue without PipeWire stream; Screenshot portal fallback remains available.
		}
	}

	// 4. RemoteDesktop.Start
	code, startRes, err := b.callPortalRequestLocked(sctx, portalRemoteDesktop, "Start", sessPath, "", map[string]dbus.Variant{})
	if err != nil {
		b.teardownSessionLocked()
		return err
	}
	if code != 0 {
		b.teardownSessionLocked()
		return &PolicyError{Code: ErrCodeUserStopped, Message: fmt.Sprintf("Wayland RemoteDesktop permission canceled or denied (code=%d)", code)}
	}
	if newTok, ok := startRes["restore_token"].Value().(string); ok && strings.TrimSpace(newTok) != "" {
		b.saveRestoreToken(newTok)
	}

	// Parse stream node and logical dimensions if returned.
	if streamsVal, ok := startRes["streams"]; ok {
		b.parsePortalStreamsLocked(streamsVal)
	}

	if b.streamNode != 0 {
		b.startPipeWireCaptureLocked()
	}
	return nil
}

func (b *WaylandPortalBackend) parsePortalStreamsLocked(v dbus.Variant) {
	// Expected signature: a(ua{sv})
	rows, ok := v.Value().([][]any)
	if !ok {
		return
	}
	for _, row := range rows {
		if len(row) < 2 {
			continue
		}
		nodeID, ok := row[0].(uint32)
		if !ok || nodeID == 0 {
			continue
		}
		b.streamNode = nodeID
		props, _ := row[1].(map[string]dbus.Variant)
		if sz, ok := props["logical_size"].Value().([]any); ok && len(sz) == 2 {
			b.streamW = anyToInt(sz[0])
			b.streamH = anyToInt(sz[1])
		}
		if b.streamW <= 0 || b.streamH <= 0 {
			if sz, ok := props["size"].Value().([]any); ok && len(sz) == 2 {
				b.streamW = anyToInt(sz[0])
				b.streamH = anyToInt(sz[1])
			}
		}
		break
	}
}

func anyToInt(v any) int {
	switch x := v.(type) {
	case int32:
		return int(x)
	case uint32:
		return int(x)
	case int:
		return x
	case int64:
		return int(x)
	default:
		return 0
	}
}

func (b *WaylandPortalBackend) startPipeWireCaptureLocked() {
	gstPath, err := exec.LookPath("gst-launch-1.0")
	if err != nil {
		return
	}
	var fd dbus.UnixFD
	call := b.conn.Object(portalBusName, portalObjPath).Call(portalScreenCast+".OpenPipeWireRemote", 0, b.sessionPath, map[string]dbus.Variant{})
	if call.Err != nil || call.Store(&fd) != nil {
		return
	}
	pwFile := os.NewFile(uintptr(fd), "pipewire-remote")
	if pwFile == nil {
		return
	}
	cmd := exec.Command(
		gstPath, "-q",
		"pipewiresrc", "fd=3", fmt.Sprintf("path=%d", b.streamNode), "do-timestamp=true", "keepalive-time=1000",
		"!", "videoconvert",
		"!", "videorate", "drop-only=true", "max-rate=4",
		"!", "jpegenc", "quality=85",
		"!", "fdsink", "fd=1",
	)
	cmd.ExtraFiles = []*os.File{pwFile}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = pwFile.Close()
		return
	}
	if err := cmd.Start(); err != nil {
		_ = pwFile.Close()
		return
	}

	b.capMu.Lock()
	b.gstCmd = cmd
	b.pwFile = pwFile
	b.capRunning = true
	b.capMu.Unlock()

	go b.readJPEGStream(stdout)
}

func (b *WaylandPortalBackend) readJPEGStream(r io.Reader) {
	defer func() {
		b.capMu.Lock()
		b.capRunning = false
		b.frameCond.Broadcast()
		b.capMu.Unlock()
	}()
	br := bufio.NewReaderSize(r, 256*1024)
	for {
		frame, err := readNextJPEGFrame(br)
		if err != nil {
			return
		}
		img, _, err := image.Decode(bytes.NewReader(frame))
		if err != nil {
			continue
		}
		rgba := imageToRGBA(img)
		b.capMu.Lock()
		b.lastFrame = rgba
		b.lastSeq++
		b.frameCond.Broadcast()
		b.capMu.Unlock()
	}
}

// readNextJPEGFrame extracts one complete JPEG frame from a concatenated stream
// by properly walking JPEG marker segments (handling SOS entropy data and byte stuffing).
func readNextJPEGFrame(r *bufio.Reader) ([]byte, error) {
	const maxFrameBytes = 32 << 20
	var out bytes.Buffer

	// Seek SOI (0xFF 0xD8).
	for {
		b0, err := r.ReadByte()
		if err != nil {
			return nil, err
		}
		if b0 != 0xff {
			continue
		}
		b1, err := r.ReadByte()
		if err != nil {
			return nil, err
		}
		if b1 == 0xd8 {
			out.Write([]byte{0xff, 0xd8})
			break
		}
		if b1 == 0xff {
			_ = r.UnreadByte()
		}
	}

	inScan := false
	for {
		if out.Len() > maxFrameBytes {
			return nil, errors.New("jpeg frame exceeds limit")
		}
		b0, err := r.ReadByte()
		if err != nil {
			return nil, err
		}
		if inScan {
			out.WriteByte(b0)
			if b0 != 0xff {
				continue
			}
			b1, err := r.ReadByte()
			if err != nil {
				return nil, err
			}
			out.WriteByte(b1)
			// Stuffed 0x00 or restart markers RST0..RST7 stay inside entropy-coded scan.
			if b1 == 0x00 || (b1 >= 0xd0 && b1 <= 0xd7) {
				continue
			}
			if b1 == 0xff {
				// Multiple fill bytes; unread the second 0xff so we inspect the next byte.
				out.Truncate(out.Len() - 1)
				_ = r.UnreadByte()
				continue
			}
			if b1 == 0xd9 {
				return out.Bytes(), nil
			}
			inScan = false
			continue
		}

		if b0 != 0xff {
			return nil, fmt.Errorf("unexpected non-marker byte %#x in jpeg header", b0)
		}
		marker := byte(0xff)
		for marker == 0xff {
			marker, err = r.ReadByte()
			if err != nil {
				return nil, err
			}
		}
		out.WriteByte(0xff)
		out.WriteByte(marker)
		if marker == 0xd9 {
			return out.Bytes(), nil
		}
		if marker == 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker == 0xd8 {
			continue
		}
		// Read 2-byte big-endian segment length (includes the 2 length bytes).
		var lenBuf [2]byte
		if _, err := io.ReadFull(r, lenBuf[:]); err != nil {
			return nil, err
		}
		out.Write(lenBuf[:])
		segLen := int(lenBuf[0])<<8 | int(lenBuf[1])
		if segLen < 2 {
			return nil, fmt.Errorf("invalid jpeg segment length %d", segLen)
		}
		if segLen > 2 {
			if _, err := io.CopyN(&out, r, int64(segLen-2)); err != nil {
				return nil, err
			}
		}
		if marker == 0xda {
			inScan = true
		}
	}
}

func imageToRGBA(src image.Image) *image.RGBA {
	if rgba, ok := src.(*image.RGBA); ok {
		return rgba
	}
	b := src.Bounds()
	dst := image.NewRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	draw.Draw(dst, dst.Bounds(), src, b.Min, draw.Src)
	return dst
}

func (b *WaylandPortalBackend) waitPipeWireFrame(ctx context.Context, minWait time.Duration) (*image.RGBA, bool) {
	b.capMu.Lock()
	defer b.capMu.Unlock()
	if !b.capRunning && b.lastFrame == nil {
		return nil, false
	}
	if b.lastFrame != nil && minWait == 0 {
		return b.lastFrame, true
	}
	startSeq := b.lastSeq
	deadline := time.Now().Add(2 * time.Second)
	if minWait > 0 && time.Now().Add(minWait).Before(deadline) {
		deadline = time.Now().Add(minWait)
	}
	done := make(chan struct{})
	defer close(done)
	go func() {
		timer := time.NewTimer(time.Until(deadline))
		defer timer.Stop()
		select {
		case <-timer.C:
			b.frameCond.Broadcast()
		case <-ctx.Done():
			b.frameCond.Broadcast()
		case <-done:
		}
	}()
	for b.lastSeq == startSeq && b.capRunning && time.Now().Before(deadline) && ctx.Err() == nil {
		b.frameCond.Wait()
	}
	if b.lastFrame != nil {
		return b.lastFrame, true
	}
	return nil, false
}

func (b *WaylandPortalBackend) captureViaPortalScreenshotLocked(ctx context.Context) (*image.RGBA, error) {
	sctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	code, res, err := b.callPortalRequestLocked(sctx, portalScreenshot, "Screenshot", "", map[string]dbus.Variant{
		"interactive": dbus.MakeVariant(false),
	})
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("portal Screenshot failed (code=%d)", code)
	}
	uriStr, _ := res["uri"].Value().(string)
	u, err := url.Parse(uriStr)
	if err != nil || u.Scheme != "file" {
		return nil, fmt.Errorf("portal Screenshot returned invalid uri %q", uriStr)
	}
	raw, err := os.ReadFile(u.Path)
	if err != nil {
		return nil, err
	}
	_ = os.Remove(u.Path)
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	return imageToRGBA(img), nil
}

func (b *WaylandPortalBackend) Capture(ctx context.Context) (CaptureData, error) {
	b.mu.Lock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		b.mu.Unlock()
		return CaptureData{}, err
	}
	sw, sh := b.streamW, b.streamH
	b.mu.Unlock()

	var rgba *image.RGBA
	if frame, ok := b.waitPipeWireFrame(ctx, 300*time.Millisecond); ok {
		rgba = frame
	} else {
		b.mu.Lock()
		img, err := b.captureViaPortalScreenshotLocked(ctx)
		b.mu.Unlock()
		if err != nil {
			if specPath, lerr := exec.LookPath("spectacle"); lerr == nil {
				out, rerr := exec.CommandContext(ctx, specPath, "-b", "-n", "-o", "/dev/stdout").Output()
				if rerr == nil {
					if dec, _, derr := image.Decode(bytes.NewReader(out)); derr == nil {
						rgba = imageToRGBA(dec)
					}
				}
			}
			if rgba == nil {
				return CaptureData{}, fmt.Errorf("wayland portal capture: %w", err)
			}
		} else {
			rgba = img
		}
	}

	bounds := rgba.Bounds()
	if sw > 0 && sh > 0 {
		bounds = image.Rect(0, 0, sw, sh)
	}
	var appName, title string
	if win, werr := b.ActiveWindow(ctx); werr == nil {
		appName = win.AppName
		title = win.Title
	}
	return CaptureData{
		Image:       rgba,
		Bounds:      bounds,
		ActiveApp:   appName,
		ActiveTitle: title,
	}, nil
}

func (b *WaylandPortalBackend) ActiveWindow(ctx context.Context) (WindowInfo, error) {
	return queryCompositorActiveWindow(ctx)
}

func (b *WaylandPortalBackend) WindowAt(_ context.Context, _, _ int) (WindowInfo, error) {
	return WindowInfo{}, ErrWindowInfoUnavailable
}

func (b *WaylandPortalBackend) CheckScreenLocked(ctx context.Context) (bool, error) {
	return checkDBusScreenLocked(ctx)
}

func (b *WaylandPortalBackend) logicalBoundsLocked() image.Rectangle {
	if b.streamW > 0 && b.streamH > 0 {
		return image.Rect(0, 0, b.streamW, b.streamH)
	}
	b.capMu.Lock()
	defer b.capMu.Unlock()
	if b.lastFrame != nil {
		return b.lastFrame.Bounds()
	}
	return image.Rect(0, 0, 1920, 1080)
}

func (b *WaylandPortalBackend) ScreenBounds(ctx context.Context) (image.Rectangle, error) {
	b.mu.Lock()
	if b.closed {
		b.mu.Unlock()
		return image.Rectangle{}, errors.New("wayland portal backend closed")
	}
	if b.streamW > 0 && b.streamH > 0 {
		w, h := b.streamW, b.streamH
		b.mu.Unlock()
		return image.Rect(0, 0, w, h), nil
	}
	b.capMu.Lock()
	var frameBounds image.Rectangle
	if b.lastFrame != nil {
		frameBounds = b.lastFrame.Bounds()
	}
	b.capMu.Unlock()
	if frameBounds.Dx() > 0 && frameBounds.Dy() > 0 {
		b.mu.Unlock()
		return frameBounds, nil
	}
	if err := b.ensureSessionLocked(ctx); err != nil {
		b.mu.Unlock()
		return image.Rectangle{}, err
	}
	bounds := b.logicalBoundsLocked()
	b.mu.Unlock()
	return bounds, nil
}

func (b *WaylandPortalBackend) moveLocked(normX, normY int) error {
	if b.streamNode == 0 {
		return &PolicyError{
			Code:    ErrCodeExecutionFailed,
			Message: "Wayland portal ScreenCast stream is unavailable; absolute pointer control requires an active monitor ScreenCast stream",
		}
	}
	bounds := b.logicalBoundsLocked()
	px, py := Denormalize(normX, normY, bounds)
	return b.conn.Object(portalBusName, portalObjPath).Call(
		portalRemoteDesktop+".NotifyPointerMotionAbsolute",
		0,
		b.sessionPath,
		map[string]dbus.Variant{},
		b.streamNode,
		float64(px),
		float64(py),
	).Err
}

func (b *WaylandPortalBackend) Move(ctx context.Context, normX, normY int) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	return b.moveLocked(normX, normY)
}

func evdevMouseButton(btn MouseButton) int32 {
	switch btn {
	case ButtonRight:
		return evdevButtonRight
	case ButtonMiddle:
		return evdevButtonMiddle
	default:
		return evdevButtonLeft
	}
}

func (b *WaylandPortalBackend) Click(ctx context.Context, normX, normY int, btn MouseButton, repeats int) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	if err := b.moveLocked(normX, normY); err != nil {
		return err
	}
	code := evdevMouseButton(btn)
	if repeats < 1 {
		repeats = 1
	}
	obj := b.conn.Object(portalBusName, portalObjPath)
	for i := range repeats {
		if err := ctxError(ctx); err != nil {
			return err
		}
		if err := obj.Call(portalRemoteDesktop+".NotifyPointerButton", 0, b.sessionPath, map[string]dbus.Variant{}, code, uint32(1)).Err; err != nil {
			return err
		}
		sleepErr := sleepContext(ctx, x11ClickHoldDelay)
		relErr := obj.Call(portalRemoteDesktop+".NotifyPointerButton", 0, b.sessionPath, map[string]dbus.Variant{}, code, uint32(0)).Err
		if sleepErr != nil {
			return sleepErr
		}
		if relErr != nil {
			return relErr
		}
		if i+1 < repeats {
			if err := sleepContext(ctx, x11ClickHoldDelay); err != nil {
				return err
			}
		}
	}
	return nil
}

func (b *WaylandPortalBackend) Drag(ctx context.Context, startX, startY, endX, endY int) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	if err := b.moveLocked(startX, startY); err != nil {
		return err
	}
	obj := b.conn.Object(portalBusName, portalObjPath)
	if err := obj.Call(portalRemoteDesktop+".NotifyPointerButton", 0, b.sessionPath, map[string]dbus.Variant{}, evdevButtonLeft, uint32(1)).Err; err != nil {
		return err
	}
	defer func() {
		_ = obj.Call(portalRemoteDesktop+".NotifyPointerButton", 0, b.sessionPath, map[string]dbus.Variant{}, evdevButtonLeft, uint32(0)).Err
	}()
	bounds := b.logicalBoundsLocked()
	sx, sy := Denormalize(startX, startY, bounds)
	ex, ey := Denormalize(endX, endY, bounds)
	for i := 1; i <= x11DragSteps; i++ {
		if err := ctxError(ctx); err != nil {
			return err
		}
		nx := sx + (ex-sx)*i/x11DragSteps
		ny := sy + (ey-sy)*i/x11DragSteps
		if err := obj.Call(portalRemoteDesktop+".NotifyPointerMotionAbsolute", 0, b.sessionPath, map[string]dbus.Variant{}, b.streamNode, float64(nx), float64(ny)).Err; err != nil {
			return err
		}
		if err := sleepContext(ctx, x11DragStepDelay); err != nil {
			return err
		}
	}
	return nil
}

func (b *WaylandPortalBackend) Scroll(ctx context.Context, normX, normY int, dir ScrollDirection, clicks int) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	if err := b.moveLocked(normX, normY); err != nil {
		return err
	}
	axis := portalAxisVertical
	step := int32(1)
	switch dir {
	case ScrollUp:
		axis, step = portalAxisVertical, -1
	case ScrollDown:
		axis, step = portalAxisVertical, 1
	case ScrollLeft:
		axis, step = portalAxisHorizontal, -1
	case ScrollRight:
		axis, step = portalAxisHorizontal, 1
	default:
		return &PolicyError{Code: ErrCodeInvalidParams, Message: fmt.Sprintf("invalid scroll direction %q", dir)}
	}
	obj := b.conn.Object(portalBusName, portalObjPath)
	for range clicks {
		if err := ctxError(ctx); err != nil {
			return err
		}
		if err := obj.Call(portalRemoteDesktop+".NotifyPointerAxisDiscrete", 0, b.sessionPath, map[string]dbus.Variant{}, axis, step).Err; err != nil {
			return err
		}
		if err := sleepContext(ctx, 10*time.Millisecond); err != nil {
			return err
		}
	}
	return nil
}

func (b *WaylandPortalBackend) TypeText(ctx context.Context, text string) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	obj := b.conn.Object(portalBusName, portalObjPath)
	for _, r := range text {
		if err := ctxError(ctx); err != nil {
			return err
		}
		sym := RuneToXKBKeysym(r)
		if sym == 0 {
			continue
		}
		if err := obj.Call(portalRemoteDesktop+".NotifyKeyboardKeysym", 0, b.sessionPath, map[string]dbus.Variant{}, int32(sym), uint32(1)).Err; err != nil {
			return err
		}
		if err := obj.Call(portalRemoteDesktop+".NotifyKeyboardKeysym", 0, b.sessionPath, map[string]dbus.Variant{}, int32(sym), uint32(0)).Err; err != nil {
			return err
		}
		if err := sleepContext(ctx, 4*time.Millisecond); err != nil {
			return err
		}
	}
	return nil
}

func (b *WaylandPortalBackend) emitKeyLocked(k KeySpec, state uint32) error {
	obj := b.conn.Object(portalBusName, portalObjPath)
	if k.EvdevCode > 0 {
		return obj.Call(portalRemoteDesktop+".NotifyKeyboardKeycode", 0, b.sessionPath, map[string]dbus.Variant{}, int32(k.EvdevCode), state).Err
	}
	return obj.Call(portalRemoteDesktop+".NotifyKeyboardKeysym", 0, b.sessionPath, map[string]dbus.Variant{}, int32(k.XKBKeysym), state).Err
}

func (b *WaylandPortalBackend) KeyEvent(ctx context.Context, key KeySpec, down bool, up bool) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	wrapShift := key.NeedsShift && !key.IsModifier && down && up
	if wrapShift {
		shiftSpec := keyTable["shift"]
		if err := b.emitKeyLocked(shiftSpec, 1); err != nil {
			return err
		}
		defer func() { _ = b.emitKeyLocked(shiftSpec, 0) }()
	}
	if down {
		if err := b.emitKeyLocked(key, 1); err != nil {
			return err
		}
	}
	if up {
		if err := b.emitKeyLocked(key, 0); err != nil {
			return err
		}
	}
	return nil
}

func (b *WaylandPortalBackend) Hotkey(ctx context.Context, keys []KeySpec) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if err := b.ensureSessionLocked(ctx); err != nil {
		return err
	}
	hasShiftKey := false
	needAutoShift := false
	for _, k := range keys {
		if k.Canonical == "shift" || k.Canonical == "shift_r" {
			hasShiftKey = true
		}
		if !k.IsModifier && k.NeedsShift {
			needAutoShift = true
		}
	}
	pressed := make([]KeySpec, 0, len(keys)+1)
	defer func() {
		for i := len(pressed) - 1; i >= 0; i-- {
			_ = b.emitKeyLocked(pressed[i], 0)
		}
	}()
	if needAutoShift && !hasShiftKey {
		shiftSpec := keyTable["shift"]
		if err := b.emitKeyLocked(shiftSpec, 1); err != nil {
			return err
		}
		pressed = append(pressed, shiftSpec)
	}
	for _, k := range keys {
		if err := ctxError(ctx); err != nil {
			return err
		}
		if err := b.emitKeyLocked(k, 1); err != nil {
			return err
		}
		pressed = append(pressed, k)
	}
	return sleepContext(ctx, x11ClickHoldDelay)
}

func (b *WaylandPortalBackend) ListWindows(ctx context.Context) ([]WindowInfo, error) {
	return listCompositorWindows(ctx)
}

func (b *WaylandPortalBackend) ActivateWindow(ctx context.Context, win WindowInfo) error {
	return activateCompositorWindow(ctx, win)
}

func (b *WaylandPortalBackend) LaunchApp(ctx context.Context, appName string) (WindowInfo, error) {
	return launchLinuxApp(ctx, appName, b.ActiveWindow, b)
}

func (b *WaylandPortalBackend) UserIdle(_ context.Context) (time.Duration, error) {
	return 0, errors.New("wayland portal idle probe unavailable")
}

func listCompositorWindows(ctx context.Context) ([]WindowInfo, error) {
	cctx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()

	if os.Getenv("HYPRLAND_INSTANCE_SIGNATURE") != "" {
		if out, err := exec.CommandContext(cctx, "hyprctl", "clients", "-j").Output(); err == nil {
			var clients []struct {
				Address string `json:"address"`
				Class   string `json:"class"`
				Title   string `json:"title"`
				PID     int    `json:"pid"`
				At      []int  `json:"at"`
				Size    []int  `json:"size"`
			}
			if json.Unmarshal(out, &clients) == nil {
				wins := make([]WindowInfo, 0, len(clients))
				for _, c := range clients {
					if c.Address == "" && c.Class == "" && c.Title == "" {
						continue
					}
					w := WindowInfo{
						NativeRef: c.Address,
						AppName:   c.Class,
						Class:     c.Class,
						Title:     c.Title,
						PID:       c.PID,
						ExePath:   readProcExe(c.PID),
					}
					if len(c.At) == 2 && len(c.Size) == 2 {
						w.Rect = image.Rect(c.At[0], c.At[1], c.At[0]+c.Size[0], c.At[1]+c.Size[1])
					}
					wins = append(wins, w)
				}
				return wins, nil
			}
		}
	}

	if os.Getenv("SWAYSOCK") != "" {
		if out, err := exec.CommandContext(cctx, "swaymsg", "-t", "get_tree").Output(); err == nil {
			var root swayNode
			if json.Unmarshal(out, &root) == nil {
				var wins []WindowInfo
				collectSwayWindows(&root, &wins)
				return wins, nil
			}
		}
	}

	return nil, ErrWindowInfoUnavailable
}

func activateCompositorWindow(ctx context.Context, win WindowInfo) error {
	cctx, cancel := context.WithTimeout(ctx, 1000*time.Millisecond)
	defer cancel()

	if os.Getenv("HYPRLAND_INSTANCE_SIGNATURE") != "" && win.NativeRef != "" {
		if err := exec.CommandContext(cctx, "hyprctl", "dispatch", "focuswindow", "address:"+win.NativeRef).Run(); err != nil {
			return fmt.Errorf("hyprctl focuswindow: %w", err)
		}
		return nil
	}
	if os.Getenv("SWAYSOCK") != "" && win.ID != 0 {
		if err := exec.CommandContext(cctx, "swaymsg", fmt.Sprintf("[con_id=%d]", win.ID), "focus").Run(); err != nil {
			return fmt.Errorf("swaymsg focus: %w", err)
		}
		return nil
	}
	return ErrWindowInfoUnavailable
}

func collectSwayWindows(n *swayNode, out *[]WindowInfo) {
	if n == nil {
		return
	}
	if len(n.Nodes) == 0 && len(n.FloatingNodes) == 0 && n.ID != 0 && (n.AppID != "" || n.WindowProperties.Class != "" || n.Name != "") {
		app := n.AppID
		if app == "" {
			app = n.WindowProperties.Class
		}
		w := WindowInfo{
			ID:      uint64(n.ID),
			AppName: app,
			Class:   app,
			Title:   n.Name,
			PID:     n.PID,
			ExePath: readProcExe(n.PID),
			Rect:    image.Rect(n.Rect.X, n.Rect.Y, n.Rect.X+n.Rect.Width, n.Rect.Y+n.Rect.Height),
		}
		if n.Focused {
			*out = append([]WindowInfo{w}, *out...)
		} else {
			*out = append(*out, w)
		}
		return
	}
	for i := range n.Nodes {
		collectSwayWindows(&n.Nodes[i], out)
	}
	for i := range n.FloatingNodes {
		collectSwayWindows(&n.FloatingNodes[i], out)
	}
}

// queryCompositorActiveWindow provides best-effort active window metadata on Sway / Hyprland.
func queryCompositorActiveWindow(ctx context.Context) (WindowInfo, error) {
	cctx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()

	if os.Getenv("HYPRLAND_INSTANCE_SIGNATURE") != "" {
		if out, err := exec.CommandContext(cctx, "hyprctl", "activewindow", "-j").Output(); err == nil {
			var hypr struct {
				Address string `json:"address"`
				Class   string `json:"class"`
				Title   string `json:"title"`
				PID     int    `json:"pid"`
				At      []int  `json:"at"`
				Size    []int  `json:"size"`
			}
			if json.Unmarshal(out, &hypr) == nil && (hypr.Class != "" || hypr.Title != "") {
				win := WindowInfo{
					NativeRef: hypr.Address,
					AppName:   hypr.Class,
					Class:     hypr.Class,
					Title:     hypr.Title,
					PID:       hypr.PID,
					ExePath:   readProcExe(hypr.PID),
				}
				if len(hypr.At) == 2 && len(hypr.Size) == 2 {
					win.Rect = image.Rect(hypr.At[0], hypr.At[1], hypr.At[0]+hypr.Size[0], hypr.At[1]+hypr.Size[1])
				}
				return win, nil
			}
		}
	}

	if os.Getenv("SWAYSOCK") != "" {
		if out, err := exec.CommandContext(cctx, "swaymsg", "-t", "get_tree").Output(); err == nil {
			var root swayNode
			if json.Unmarshal(out, &root) == nil {
				if found, ok := findFocusedSwayNode(&root); ok {
					win := WindowInfo{
						ID:      uint64(found.ID),
						AppName: found.AppID,
						Class:   found.AppID,
						Title:   found.Name,
						PID:     found.PID,
						Rect:    image.Rect(found.Rect.X, found.Rect.Y, found.Rect.X+found.Rect.Width, found.Rect.Y+found.Rect.Height),
					}
					if win.AppName == "" && found.WindowProperties.Class != "" {
						win.AppName = found.WindowProperties.Class
						win.Class = found.WindowProperties.Class
					}
					win.ExePath = readProcExe(found.PID)
					return win, nil
				}
			}
		}
	}

	return WindowInfo{}, ErrWindowInfoUnavailable
}

type swayNode struct {
	ID               int64      `json:"id"`
	Focused          bool       `json:"focused"`
	Name             string     `json:"name"`
	AppID            string     `json:"app_id"`
	PID              int        `json:"pid"`
	Nodes            []swayNode `json:"nodes"`
	FloatingNodes    []swayNode `json:"floating_nodes"`
	Rect             struct {
		X      int `json:"x"`
		Y      int `json:"y"`
		Width  int `json:"width"`
		Height int `json:"height"`
	} `json:"rect"`
	WindowProperties struct {
		Class string `json:"class"`
	} `json:"window_properties"`
}

func findFocusedSwayNode(n *swayNode) (*swayNode, bool) {
	if n == nil {
		return nil, false
	}
	if n.Focused && len(n.Nodes) == 0 {
		return n, true
	}
	for i := range n.Nodes {
		if f, ok := findFocusedSwayNode(&n.Nodes[i]); ok {
			return f, true
		}
	}
	for i := range n.FloatingNodes {
		if f, ok := findFocusedSwayNode(&n.FloatingNodes[i]); ok {
			return f, true
		}
	}
	return nil, false
}

// ParseWindowEnvHint helper used in tests for confirming active window format.
func parseWindowTitleFromJSON(raw []byte) string {
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil {
		return ""
	}
	if s, ok := m["title"].(string); ok {
		return strings.TrimSpace(s)
	}
	return strconv.Itoa(0)
}
