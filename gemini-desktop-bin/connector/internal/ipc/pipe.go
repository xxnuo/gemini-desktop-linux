// Package ipc implements the Unix Domain Socket NDJSON protocol and parent watchdog
// between the Electron/Rust Shell and the Gemini Connector.
package ipc

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

// ErrPipeInUse indicates the session socket path is already bound by another process.
var ErrPipeInUse = errors.New("ipc: session pipe already in use")

const (
	DefaultWindowsPipe = `\\.\pipe\Google.Gemini.Connector`
	DefaultSocketName  = "google-gemini-connector.sock"
	maxNDJSONLineBytes = 4 << 20
)

// Message represents an incoming NDJSON command from the desktop shell.
type Message struct {
	ID                   string   `json:"id,omitempty"`
	Cmd                  string   `json:"cmd"`
	Keys                 []string `json:"keys"`
	DeviceID             string   `json:"device_id"`
	AccessToken          string   `json:"access_token"`
	ExpiresAtMs          int64    `json:"expires_at_ms"`
	AccountKey           string   `json:"account_key"`
	Chat                 string   `json:"chat"`
	Path                 string   `json:"path"`
	ConfirmedPath        string   `json:"confirmed_path,omitempty"`
	AllowFolderSearch    *bool    `json:"allow_folder_search,omitempty"`
	AlertOnBackupFailure *bool    `json:"alert_on_backup_failure,omitempty"`
	CommandSandbox       *bool    `json:"command_sandbox,omitempty"`
	RestrictFileTools    *bool    `json:"restrict_file_tools,omitempty"`
	BrowserTools         *bool    `json:"browser_tools,omitempty"`
	BrowserScriptTools   *bool    `json:"browser_script_tools,omitempty"`
	UseAntigravityMcp    *bool    `json:"use_antigravity_mcp,omitempty"`
	FileBackups          *bool    `json:"file_backups,omitempty"`
	ComputerUseEnabled   *bool    `json:"computer_use_enabled,omitempty"`
	ComputerUseFlag      *bool    `json:"computer_use_flag,omitempty"`
	LocalFileSystemFlag  *bool    `json:"local_file_system_flag,omitempty"`
}

// FolderEntry represents a mounted folder item in REPLY.
type FolderEntry struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

// Reply represents an outgoing REPLY message for a shell request.
type Reply struct {
	Cmd                  string        `json:"cmd"`
	ID                   string        `json:"id"`
	OK                   bool          `json:"ok"`
	Status               string        `json:"status,omitempty"`
	Error                string        `json:"error,omitempty"`
	Path                 string        `json:"path,omitempty"`
	Mounted              []FolderEntry `json:"mounted,omitempty"`
	Attached             []string      `json:"attached,omitempty"`
	AllowFolderSearch    *bool         `json:"allow_folder_search,omitempty"`
	AlertOnBackupFailure *bool         `json:"alert_on_backup_failure,omitempty"`
	SandboxAvailable     *bool         `json:"sandbox_available,omitempty"`
	AccountKey           string        `json:"account_key,omitempty"`
	HasBackups           *bool         `json:"has_backups,omitempty"`
	RetentionHours       int           `json:"retention_hours,omitempty"`
	BackupDir            string        `json:"backup_dir,omitempty"`
	CommandSandbox       *bool         `json:"command_sandbox,omitempty"`
	RestrictFileTools    *bool         `json:"restrict_file_tools,omitempty"`
	BrowserTools         *bool         `json:"browser_tools,omitempty"`
	BrowserScriptTools   *bool         `json:"browser_script_tools,omitempty"`
	UseAntigravityMcp    *bool         `json:"use_antigravity_mcp,omitempty"`
	FileBackups          *bool         `json:"file_backups,omitempty"`
	ComputerUseEnabled   *bool         `json:"computer_use_enabled,omitempty"`
	ComputerUseFlag      *bool         `json:"computer_use_flag,omitempty"`
	LocalFileSystemFlag  *bool         `json:"local_file_system_flag,omitempty"`
	Active               *bool         `json:"active,omitempty"`
}

// Event represents FOLDERS_CHANGED or TOKEN_REQUEST push events.
type Event struct {
	Cmd  string `json:"cmd"`
	Chat string `json:"chat"`
}

// BackupOutcomeEvent represents a BACKUP_OUTCOME push event.
type BackupOutcomeEvent struct {
	Cmd     string `json:"cmd"`
	Tool    string `json:"tool"`
	Outcome string `json:"outcome"`
	Size    int64  `json:"size"`
}

// CuaStatusEvent represents a CUA_STATUS push event matching 1.28.7 GeminiConnector.exe.
type CuaStatusEvent struct {
	Cmd          string `json:"cmd"`
	Active       bool   `json:"active"`
	Conversation string `json:"conversation,omitempty"`
}

// FolderHandler handles folder management and backup metadata IPC commands.
type FolderHandler interface {
	ListFolders(chat string) (mounted []FolderEntry, attached []string, allowSearch bool, sandboxAvail bool, err error)
	MountFolder(path string) (status string, mounted []FolderEntry, err error)
	MountFolderWithOptions(chat, path, confirmedPath string) (status string, resolvedPath string, mounted []FolderEntry, err error)
	AttachFolder(chat, path string) (status string, attached []string, err error)
	DetachFolder(chat, path string) (status string, attached []string, err error)
	UnmountFolder(path string) (status string, mounted []FolderEntry, err error)
	SetAllowFolderSearch(allow bool) error
	ActiveAccountKey() string
	AlertOnBackupFailure(accountKey string) bool
	SetAlertOnBackupFailure(accountKey string, alert bool) (status string, err error)
	BackupInfo(chat string) (hasBackups bool, retentionHours int, backupDir string)
}

// Hooks connects incoming shell IPC messages to connector subsystems.
type Hooks struct {
	OnHello            func(deviceID string)
	OnBye              func()
	OnToken            func(accessToken string, expiresAtMs int64, accountKey string)
	OnClearAccount     func(accountKey string) bool
	OnSetSessions      func(keys []string)
	Folders            FolderHandler
	SandboxAvail       func() bool
	SandboxPolicy      func() (commandSandbox bool, restrictFileTools bool)
	OnSetSandboxPolicy func(commandSandbox, restrictFileTools *bool) (cmdSandbox bool, restrictFiles bool, sandboxAvail bool, err error)
	BrowserPolicy      func() (browserTools bool, browserScriptTools bool)
	OnSetBrowserPolicy func(browserTools, browserScriptTools *bool) (browserOn bool, scriptsOn bool, err error)
	McpPolicy          func() bool
	OnSetMcpPolicy     func(useAntigravityMcp *bool) (useAntigravity bool, err error)
	BackupPolicy             func() bool
	OnSetBackupPolicy        func(fileBackups *bool) (fileBackupsOn bool, err error)
	LocalFileSystemEnabled   func() bool
	OnSetLocalFileSystemFlag func(enabled bool)
	OnSetComputerUseFlag     func(enabled bool)
	ComputerUseEnabled       func() bool
	OnSetComputerUseEnabled  func(accountKey string, enabled bool) (effective bool, status string, err error)
	CuaStatus                func() (active bool, enabled bool)
	OnCuaStop                func() (status string, err error)
	Logger                   *log.Logger
}

// ResolveSessionPipePath maps --session_pipe to a Linux Unix Domain Socket path.
// Empty values or Windows named pipe paths (e.g. \\.\pipe\Google.Gemini.Connector)
// map to $XDG_RUNTIME_DIR/google-gemini-connector.sock, falling back to
// $XDG_STATE_HOME/gemini-desktop/google-gemini-connector.sock or
// ~/.local/state/gemini-desktop/google-gemini-connector.sock.
func ResolveSessionPipePath(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed != "" && !isWindowsNamedPipe(trimmed) {
		return trimmed, nil
	}
	if rt := strings.TrimSpace(os.Getenv("XDG_RUNTIME_DIR")); rt != "" {
		return filepath.Join(rt, DefaultSocketName), nil
	}
	if st := strings.TrimSpace(os.Getenv("XDG_STATE_HOME")); st != "" {
		return filepath.Join(st, "gemini-desktop", DefaultSocketName), nil
	}
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return "", errors.New("ipc: cannot determine socket path (XDG_RUNTIME_DIR and HOME unset)")
	}
	return filepath.Join(home, ".local", "state", "gemini-desktop", DefaultSocketName), nil
}

func isWindowsNamedPipe(s string) bool {
	lower := strings.ToLower(s)
	return strings.EqualFold(s, DefaultWindowsPipe) ||
		strings.HasPrefix(lower, `\\.\pipe\`) ||
		strings.HasPrefix(lower, `//./pipe/`)
}

// Server serves NDJSON commands and push events over a Unix domain socket.
type Server struct {
	sockPath string
	sockInfo os.FileInfo
	hooks    Hooks
	ln       net.Listener
	log      *log.Logger

	wmu  sync.Mutex
	conn net.Conn

	pushCh chan any
	done   chan struct{}
	once   sync.Once
}

// Listen creates a Server bound to the resolved UDS path with 0600 permissions.
func Listen(rawPipe string, hooks Hooks) (*Server, error) {
	sockPath, err := ResolveSessionPipePath(rawPipe)
	if err != nil {
		return nil, err
	}
	dir := filepath.Dir(sockPath)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("ipc: create socket dir %q: %w", dir, err)
	}
	// Refuse to steal a live socket; remove stale files/sockets left by a crash.
	if info, err := os.Lstat(sockPath); err == nil {
		if info.IsDir() {
			return nil, fmt.Errorf("ipc: socket path %q is a directory", sockPath)
		}
		if info.Mode()&os.ModeSocket != 0 {
			if probeConn, dialErr := net.DialTimeout("unix", sockPath, 200*time.Millisecond); dialErr == nil {
				_ = probeConn.Close()
				return nil, fmt.Errorf("%w: socket %q is actively listening", ErrPipeInUse, sockPath)
			} else if errors.Is(dialErr, syscall.EAGAIN) || errors.Is(dialErr, syscall.ETIMEDOUT) || os.IsTimeout(dialErr) {
				return nil, fmt.Errorf("%w: socket %q is busy: %w", ErrPipeInUse, sockPath, dialErr)
			} else if !errors.Is(dialErr, syscall.ECONNREFUSED) && !errors.Is(dialErr, syscall.ENOENT) && !errors.Is(dialErr, os.ErrNotExist) {
				return nil, fmt.Errorf("ipc: probe existing socket %q: %w", sockPath, dialErr)
			}
		}
		if err := os.Remove(sockPath); err != nil {
			return nil, fmt.Errorf("ipc: remove stale socket %q: %w", sockPath, err)
		}
	}
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		if errors.Is(err, syscall.EADDRINUSE) {
			return nil, fmt.Errorf("%w: listen unix %q: %w", ErrPipeInUse, sockPath, err)
		}
		return nil, fmt.Errorf("ipc: listen unix %q: %w", sockPath, err)
	}
	if ul, ok := ln.(*net.UnixListener); ok {
		ul.SetUnlinkOnClose(false)
	}
	if err := os.Chmod(sockPath, 0o600); err != nil {
		_ = ln.Close()
		_ = os.Remove(sockPath)
		return nil, fmt.Errorf("ipc: chmod 0600 %q: %w", sockPath, err)
	}
	sockInfo, _ := os.Lstat(sockPath)
	logger := hooks.Logger
	if logger == nil {
		logger = log.Default()
	}
	return &Server{
		sockPath: sockPath,
		sockInfo: sockInfo,
		hooks:    hooks,
		ln:       ln,
		log:      logger,
		pushCh:   make(chan any, 64),
		done:     make(chan struct{}),
	}, nil
}

// SocketPath returns the active Unix domain socket path.
func (s *Server) SocketPath() string {
	return s.sockPath
}

// Serve accepts shell connections and processes NDJSON until ctx is canceled or BYE arrives.
func (s *Server) Serve(ctx context.Context) error {
	defer s.Close()

	go func() {
		<-ctx.Done()
		_ = s.Close()
	}()
	go s.pushLoop(ctx)

	for {
		conn, err := s.ln.Accept()
		if err != nil {
			select {
			case <-ctx.Done():
				return nil
			case <-s.done:
				return nil
			default:
				if errors.Is(err, net.ErrClosed) {
					return nil
				}
				return fmt.Errorf("ipc: accept: %w", err)
			}
		}
		s.handleConn(ctx, conn)
	}
}

// Close shuts down the UDS listener, active connection, and removes the socket file if still owned.
func (s *Server) Close() error {
	var err error
	s.once.Do(func() {
		close(s.done)
		err = s.ln.Close()
		s.wmu.Lock()
		if s.conn != nil {
			_ = s.conn.Close()
			s.conn = nil
		}
		s.wmu.Unlock()
		if s.sockInfo == nil {
			_ = os.Remove(s.sockPath)
		} else if curInfo, serr := os.Lstat(s.sockPath); serr == nil && os.SameFile(s.sockInfo, curInfo) {
			_ = os.Remove(s.sockPath)
		}
	})
	return err
}

// NotifyFoldersChanged enqueues a FOLDERS_CHANGED event to the shell.
func (s *Server) NotifyFoldersChanged(chat string) {
	s.enqueueEvent(Event{Cmd: "FOLDERS_CHANGED", Chat: chat})
}

// NotifyTokenRequest enqueues a TOKEN_REQUEST event to the shell.
func (s *Server) NotifyTokenRequest() {
	s.enqueueEvent(Event{Cmd: "TOKEN_REQUEST", Chat: ""})
}

// NotifyCuaStatus enqueues a CUA_STATUS event to the shell.
func (s *Server) NotifyCuaStatus(active bool, conversation string) {
	s.enqueueEvent(CuaStatusEvent{
		Cmd:          "CUA_STATUS",
		Active:       active,
		Conversation: conversation,
	})
}

// NotifyBackupOutcome enqueues a BACKUP_OUTCOME event (drops if queue is full, matching 1.24.6).
func (s *Server) NotifyBackupOutcome(tool, outcome string, size int64) {
	ev := BackupOutcomeEvent{
		Cmd:     "BACKUP_OUTCOME",
		Tool:    tool,
		Outcome: outcome,
		Size:    size,
	}
	select {
	case s.pushCh <- ev:
	default:
		s.log.Printf("[connector] Session pipe: dropped a BACKUP_OUTCOME push: the queue for the shell is full.")
	}
}

func (s *Server) enqueueEvent(ev any) {
	select {
	case <-s.done:
		return
	default:
	}
	select {
	case s.pushCh <- ev:
	default:
		s.log.Printf("[connector] Session pipe: dropped push event: queue full.")
	}
}

func (s *Server) pushLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.done:
			return
		case ev := <-s.pushCh:
			_ = s.writeJSON(ev)
		}
	}
}

func (s *Server) handleConn(ctx context.Context, conn net.Conn) {
	reader := bufio.NewReaderSize(conn, 64*1024)
	s.wmu.Lock()
	select {
	case <-s.done:
		s.wmu.Unlock()
		_ = conn.Close()
		return
	default:
	}
	hasActive := s.conn != nil
	if !hasActive {
		s.conn = conn
	}
	s.wmu.Unlock()

	if hasActive {
		// Ignore zero-byte liveness probes (e.g. a duplicate connector checking ErrPipeInUse)
		// without disconnecting the active shell session.
		_ = conn.SetReadDeadline(time.Now().Add(250 * time.Millisecond))
		_, peekErr := reader.Peek(1)
		_ = conn.SetReadDeadline(time.Time{})
		if peekErr != nil && !os.IsTimeout(peekErr) {
			_ = conn.Close()
			return
		}
		s.wmu.Lock()
		select {
		case <-s.done:
			s.wmu.Unlock()
			_ = conn.Close()
			return
		default:
		}
		if s.conn != nil {
			_ = s.conn.Close()
		}
		s.conn = conn
		s.wmu.Unlock()
	}

	defer func() {
		s.wmu.Lock()
		if s.conn == conn {
			s.conn = nil
		}
		s.wmu.Unlock()
		_ = conn.Close()
	}()

	for {
		select {
		case <-ctx.Done():
			return
		case <-s.done:
			return
		default:
		}
		line, err := readLineLimited(reader, maxNDJSONLineBytes)
		if err != nil {
			if !errors.Is(err, io.EOF) && !errors.Is(err, net.ErrClosed) {
				s.log.Printf("[connector] Session pipe read error: %v", err)
			}
			return
		}
		trimmed := strings.TrimSpace(string(line))
		if trimmed == "" {
			continue
		}
		var msg Message
		if err := json.Unmarshal([]byte(trimmed), &msg); err != nil {
			s.log.Printf("[connector] Session pipe: invalid JSON message: %v", err)
			continue
		}
		if s.handleMessage(&msg) {
			_ = s.Close()
			return
		}
	}
}

func readLineLimited(r *bufio.Reader, limit int) ([]byte, error) {
	var out []byte
	for {
		frag, isPrefix, err := r.ReadLine()
		if len(frag) > 0 {
			if len(out)+len(frag) > limit {
				return nil, fmt.Errorf("line exceeds %d bytes", limit)
			}
			out = append(out, frag...)
		}
		if err != nil {
			return out, err
		}
		if !isPrefix {
			return out, nil
		}
	}
}

func (s *Server) writeJSON(v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	s.wmu.Lock()
	defer s.wmu.Unlock()
	if s.conn == nil {
		return nil
	}
	_, err = s.conn.Write(data)
	return err
}

func (s *Server) sendReply(rep Reply) {
	rep.Cmd = "REPLY"
	if err := s.writeJSON(rep); err != nil {
		s.log.Printf("[connector] Session pipe write error: %v", err)
	}
}

// handleMessage returns true if BYE was received and the server should shut down.
func (s *Server) handleMessage(msg *Message) bool {
	cmd := strings.ToUpper(strings.TrimSpace(msg.Cmd))
	switch cmd {
	case "HELLO":
		if msg.DeviceID != "" {
			s.log.Printf("[connector] Session pipe: updated shell device id from HELLO.")
		}
		if s.hooks.OnHello != nil {
			s.hooks.OnHello(msg.DeviceID)
		}
		if msg.LocalFileSystemFlag != nil && s.hooks.OnSetLocalFileSystemFlag != nil {
			s.hooks.OnSetLocalFileSystemFlag(*msg.LocalFileSystemFlag)
		}
		if msg.ComputerUseFlag != nil && s.hooks.OnSetComputerUseFlag != nil {
			s.hooks.OnSetComputerUseFlag(*msg.ComputerUseFlag)
		}
		if msg.ID != "" {
			var avail *bool
			if s.hooks.SandboxAvail != nil {
				v := s.hooks.SandboxAvail()
				avail = &v
			}
			s.sendReply(Reply{ID: msg.ID, OK: true, SandboxAvailable: avail})
		}
	case "BYE":
		s.log.Printf("[connector] Session pipe: shell sent BYE; shutting down with the app.")
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: true})
		}
		if s.hooks.OnBye != nil {
			s.hooks.OnBye()
		}
		return true
	case "TOKEN":
		if s.hooks.OnToken == nil {
			s.log.Printf("[connector] Session pipe: TOKEN received but no token sink is attached; ignoring.")
		} else {
			s.hooks.OnToken(msg.AccessToken, msg.ExpiresAtMs, msg.AccountKey)
		}
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: true})
		}
	case "CLEAR_ACCOUNT":
		ok := false
		if s.hooks.OnClearAccount != nil {
			ok = s.hooks.OnClearAccount(msg.AccountKey)
		}
		if !ok {
			s.log.Printf("[connector] Session pipe: ignoring CLEAR_ACCOUNT with missing or invalid account_key.")
		}
		if msg.ID != "" {
			rep := Reply{ID: msg.ID, OK: ok}
			if !ok {
				rep.Error = "missing or invalid account_key"
			}
			s.sendReply(rep)
		}
	case "SET_SESSIONS":
		if s.hooks.OnSetSessions != nil {
			s.hooks.OnSetSessions(msg.Keys)
		}
		s.log.Printf("[connector] Session pipe: desired set updated (%d conversation(s)).", len(msg.Keys))
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: true})
		}
	case "SET_LOCAL_FILE_SYSTEM_FLAG":
		if msg.LocalFileSystemFlag == nil {
			s.log.Printf("[connector] Session pipe: ignoring SET_LOCAL_FILE_SYSTEM_FLAG without local_file_system_flag.")
			if msg.ID != "" {
				s.sendReply(Reply{ID: msg.ID, OK: false, Error: "local_file_system_flag is required"})
			}
			return false
		}
		val := *msg.LocalFileSystemFlag
		if s.hooks.OnSetLocalFileSystemFlag != nil {
			s.hooks.OnSetLocalFileSystemFlag(val)
		}
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: true, Status: "UPDATED", LocalFileSystemFlag: &val})
		}
	case "SET_COMPUTER_USE_FLAG":
		if msg.ComputerUseFlag == nil {
			s.log.Printf("[connector] Session pipe: ignoring SET_COMPUTER_USE_FLAG without computer_use_flag.")
			if msg.ID != "" {
				s.sendReply(Reply{ID: msg.ID, OK: false, Error: "computer_use_flag is required"})
			}
			return false
		}
		val := *msg.ComputerUseFlag
		if s.hooks.OnSetComputerUseFlag != nil {
			s.hooks.OnSetComputerUseFlag(val)
		}
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: true, Status: "UPDATED", ComputerUseFlag: &val})
		}
	case "SET_COMPUTER_USE_ENABLED":
		if msg.ComputerUseEnabled == nil || strings.TrimSpace(msg.AccountKey) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "computer_use_enabled and account_key are required"})
			return false
		}
		if s.hooks.OnSetComputerUseEnabled == nil {
			disabled := false
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: "FAILED_UNSUPPORTED", Error: "computer use is not supported on Linux", ComputerUseEnabled: &disabled})
			return false
		}
		effective, status, err := s.hooks.OnSetComputerUseEnabled(strings.TrimSpace(msg.AccountKey), *msg.ComputerUseEnabled)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v status=%s enabled=%v", cmd, err == nil, status, effective)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error(), ComputerUseEnabled: &effective})
			return false
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, ComputerUseEnabled: &effective})
	case "CUA_STATUS":
		active, enabled := false, false
		if s.hooks.CuaStatus != nil {
			active, enabled = s.hooks.CuaStatus()
		}
		status := "DISABLED"
		if active {
			status = "ACTIVE"
		} else if enabled {
			status = "IDLE"
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, Active: &active, ComputerUseEnabled: &enabled})
	case "CUA_STOP":
		status := "STOPPED"
		if s.hooks.OnCuaStop != nil {
			var err error
			status, err = s.hooks.OnCuaStop()
			if err != nil {
				if msg.ID != "" {
					s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error()})
				}
				return false
			}
		}
		if status == "" {
			status = "STOPPED"
		}
		if msg.ID != "" {
			active, enabled := false, false
			if s.hooks.CuaStatus != nil {
				active, enabled = s.hooks.CuaStatus()
			}
			s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, Active: &active, ComputerUseEnabled: &enabled})
		}
	case "LIVE_CUA_START", "LIVE_CUA_STOP", "LIVE_CUA_AUDIO", "LIVE_CUA_MUTE", "LIVE_CUA_BARGE_IN", "LIVE_CUA_CONFIRM", "LIVE_CUA_POINTER_READY":
		// Upstream 1.31.1 recognizes Live CUA commands and replies unavailable until wired to a live backend.
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "live CUA is not available"})
		}
	case "LIST_FOLDERS", "MOUNT_FOLDER", "ATTACH_FOLDER", "DETACH_FOLDER", "UNMOUNT_FOLDER", "SET_ALLOW_FOLDER_SEARCH", "SET_ALERT_ON_BACKUP_FAILURE", "GET_BACKUP_INFO":
		s.handleFolderRequest(cmd, msg)
	case "SET_SANDBOX_POLICY":
		if s.hooks.OnSetSandboxPolicy == nil && s.hooks.OnSetBrowserPolicy == nil && s.hooks.OnSetMcpPolicy == nil && s.hooks.OnSetBackupPolicy == nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "sandbox policy updates are not available"})
			return false
		}
		rep := Reply{ID: msg.ID, OK: true}
		if s.hooks.OnSetSandboxPolicy != nil {
			cmdSandbox, restrictFiles, sandboxAvail, err := s.hooks.OnSetSandboxPolicy(msg.CommandSandbox, msg.RestrictFileTools)
			if err != nil {
				s.sendReply(Reply{ID: msg.ID, OK: false, Error: err.Error()})
				return false
			}
			rep.SandboxAvailable = &sandboxAvail
			rep.CommandSandbox = &cmdSandbox
			rep.RestrictFileTools = &restrictFiles
		}
		if s.hooks.OnSetBrowserPolicy != nil {
			browserOn, scriptsOn, err := s.hooks.OnSetBrowserPolicy(msg.BrowserTools, msg.BrowserScriptTools)
			if err != nil {
				s.sendReply(Reply{ID: msg.ID, OK: false, Error: err.Error()})
				return false
			}
			rep.BrowserTools = &browserOn
			rep.BrowserScriptTools = &scriptsOn
		}
		if s.hooks.OnSetMcpPolicy != nil {
			useAntigravity, err := s.hooks.OnSetMcpPolicy(msg.UseAntigravityMcp)
			if err != nil {
				s.sendReply(Reply{ID: msg.ID, OK: false, Error: err.Error()})
				return false
			}
			rep.UseAntigravityMcp = &useAntigravity
		}
		if s.hooks.OnSetBackupPolicy != nil {
			fileBackupsOn, err := s.hooks.OnSetBackupPolicy(msg.FileBackups)
			if err != nil {
				s.sendReply(Reply{ID: msg.ID, OK: false, Error: err.Error()})
				return false
			}
			rep.FileBackups = &fileBackupsOn
		}
		s.log.Printf("[connector] Session pipe: SET_SANDBOX_POLICY -> cmd=%v files=%v browser=%v scripts=%v use_antigravity_mcp=%v file_backups=%v",
			derefBool(rep.CommandSandbox), derefBool(rep.RestrictFileTools), derefBool(rep.BrowserTools), derefBool(rep.BrowserScriptTools), derefBool(rep.UseAntigravityMcp), derefBool(rep.FileBackups))
		s.sendReply(rep)
	default:
		s.log.Printf("[connector] Session pipe: ignoring unknown cmd %q.", msg.Cmd)
		if msg.ID != "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: fmt.Sprintf("unknown cmd %q", msg.Cmd)})
		}
	}
	return false
}

func (s *Server) handleFolderRequest(cmd string, msg *Message) {
	if s.hooks.Folders == nil {
		s.sendReply(Reply{ID: msg.ID, OK: false, Error: "folder requests are not available"})
		return
	}
	switch cmd {
	case "LIST_FOLDERS":
		mounted, attached, allowSearch, sandboxAvail, err := s.hooks.Folders.ListFolders(msg.Chat)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: err.Error()})
			return
		}
		accountKey := s.hooks.Folders.ActiveAccountKey()
		alertOnBackup := s.hooks.Folders.AlertOnBackupFailure(accountKey)
		rep := Reply{
			ID:                   msg.ID,
			OK:                   true,
			Mounted:              mounted,
			Attached:             attached,
			AllowFolderSearch:    &allowSearch,
			AlertOnBackupFailure: &alertOnBackup,
			SandboxAvailable:     &sandboxAvail,
			AccountKey:           accountKey,
		}
		if s.hooks.SandboxPolicy != nil {
			cs, rf := s.hooks.SandboxPolicy()
			rep.CommandSandbox = &cs
			rep.RestrictFileTools = &rf
		}
		if s.hooks.BrowserPolicy != nil {
			bt, bs := s.hooks.BrowserPolicy()
			rep.BrowserTools = &bt
			rep.BrowserScriptTools = &bs
		}
		if s.hooks.McpPolicy != nil {
			uam := s.hooks.McpPolicy()
			rep.UseAntigravityMcp = &uam
		}
		if s.hooks.BackupPolicy != nil {
			fb := s.hooks.BackupPolicy()
			rep.FileBackups = &fb
		}
		if s.hooks.ComputerUseEnabled != nil {
			cua := s.hooks.ComputerUseEnabled()
			rep.ComputerUseEnabled = &cua
		}
		s.sendReply(rep)
	case "MOUNT_FOLDER":
		if s.hooks.LocalFileSystemEnabled != nil && !s.hooks.LocalFileSystemEnabled() {
			s.log.Printf("[connector] Folders: refused: local file system is disabled.")
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: "FAILED_ACCESS_DENIED", Error: "local file system is disabled"})
			return
		}
		if strings.TrimSpace(msg.Path) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "path is required"})
			return
		}
		status, resolvedPath, mounted, err := s.hooks.Folders.MountFolderWithOptions(msg.Chat, msg.Path, msg.ConfirmedPath)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v status=%s", cmd, err == nil, status)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error()})
			return
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, Path: resolvedPath, Mounted: mounted})
	case "ATTACH_FOLDER":
		if s.hooks.LocalFileSystemEnabled != nil && !s.hooks.LocalFileSystemEnabled() {
			s.log.Printf("[connector] Folders: refused: local file system is disabled.")
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: "FAILED_ACCESS_DENIED", Error: "local file system is disabled"})
			return
		}
		if strings.TrimSpace(msg.Chat) == "" || strings.TrimSpace(msg.Path) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "chat and path are required"})
			return
		}
		status, attached, err := s.hooks.Folders.AttachFolder(msg.Chat, msg.Path)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v status=%s", cmd, err == nil, status)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error()})
			return
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, Attached: attached})
	case "DETACH_FOLDER":
		if strings.TrimSpace(msg.Chat) == "" || strings.TrimSpace(msg.Path) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "chat and path are required"})
			return
		}
		status, attached, err := s.hooks.Folders.DetachFolder(msg.Chat, msg.Path)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v status=%s", cmd, err == nil, status)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error()})
			return
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, Attached: attached})
	case "UNMOUNT_FOLDER":
		if strings.TrimSpace(msg.Path) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "path is required"})
			return
		}
		status, mounted, err := s.hooks.Folders.UnmountFolder(msg.Path)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v status=%s", cmd, err == nil, status)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error()})
			return
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, Mounted: mounted})
	case "SET_ALLOW_FOLDER_SEARCH":
		if msg.AllowFolderSearch == nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "allow_folder_search is required"})
			return
		}
		err := s.hooks.Folders.SetAllowFolderSearch(*msg.AllowFolderSearch)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v", cmd, err == nil)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: err.Error()})
			return
		}
		allow := *msg.AllowFolderSearch
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: "UPDATED", AllowFolderSearch: &allow})
	case "SET_ALERT_ON_BACKUP_FAILURE":
		if msg.AlertOnBackupFailure == nil || strings.TrimSpace(msg.AccountKey) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "alert_on_backup_failure and account_key are required"})
			return
		}
		alert := *msg.AlertOnBackupFailure
		status, err := s.hooks.Folders.SetAlertOnBackupFailure(msg.AccountKey, alert)
		s.log.Printf("[connector] Session pipe: %s -> ok=%v status=%s", cmd, err == nil, status)
		if err != nil {
			s.sendReply(Reply{ID: msg.ID, OK: false, Status: status, Error: err.Error()})
			return
		}
		s.sendReply(Reply{ID: msg.ID, OK: true, Status: status, AlertOnBackupFailure: &alert})
	case "GET_BACKUP_INFO":
		if strings.TrimSpace(msg.Chat) == "" {
			s.sendReply(Reply{ID: msg.ID, OK: false, Error: "chat is required"})
			return
		}
		hasBackups, retentionHours, backupDir := s.hooks.Folders.BackupInfo(msg.Chat)
		s.log.Printf("[connector] Session pipe: %s -> ok=true has_backups=%v retention_hours=%d", cmd, hasBackups, retentionHours)
		s.sendReply(Reply{
			ID:             msg.ID,
			OK:             true,
			HasBackups:     &hasBackups,
			RetentionHours: retentionHours,
			BackupDir:      backupDir,
		})
	}
}

func derefBool(b *bool) any {
	if b == nil {
		return nil
	}
	return *b
}
