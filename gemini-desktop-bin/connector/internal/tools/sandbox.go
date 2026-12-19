package tools

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// SandboxConfig describes isolation parameters for PrepareCommand.
type SandboxConfig struct {
	CommandLine  string
	WorkingDir   string
	WritableDirs []string
	ReadOnlyDirs []string
	AllowNetwork bool
	ScratchTmp   string
	Env          []string
}

// Sandbox probes and invokes bubblewrap (`bwrap`) when functional, falling back to
// controlled directory/environment isolation on systems without user namespaces.
type Sandbox struct {
	mu      sync.Mutex
	probed  bool
	bwrapOK bool
	bwrap   string
	policy  *SandboxPolicyStore
}

// NewSandbox constructs a Sandbox runner.
func NewSandbox() *Sandbox {
	return &Sandbox{}
}

// SetPolicy attaches an optional SandboxPolicyStore controlling whether bwrap is active.
func (s *Sandbox) SetPolicy(p *SandboxPolicyStore) {
	s.mu.Lock()
	s.policy = p
	s.mu.Unlock()
}

// CommandSandboxEnabled reports whether command sandboxing is currently enabled.
func (s *Sandbox) CommandSandboxEnabled() bool {
	s.mu.Lock()
	p := s.policy
	s.mu.Unlock()
	if p == nil {
		return !isTruthyEnv("GEMINI_DISABLE_SANDBOX")
	}
	return p.CommandSandboxEnabled()
}

// EffectiveAvailable reports sandbox availability to the desktop shell and cloud.
// When the user disables command sandboxing, it still returns true so Gemini keeps
// local task mode enabled while running commands directly on the host.
func (s *Sandbox) EffectiveAvailable() bool {
	if !s.CommandSandboxEnabled() {
		return true
	}
	return s.Available()
}

// Available reports whether bwrap is installed and functional on this host.
func (s *Sandbox) Available() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.probed {
		return s.bwrapOK
	}
	s.probed = true
	path, err := exec.LookPath("bwrap")
	if err != nil {
		s.bwrapOK = false
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	probe := exec.CommandContext(ctx, path, "--ro-bind", "/", "/", "--unshare-user", "--unshare-pid", "true")
	if err := probe.Run(); err != nil {
		// Retry without --unshare-user (some setuid bwrap setups don't allow/need --unshare-user).
		probe2 := exec.CommandContext(ctx, path, "--ro-bind", "/", "/", "--unshare-pid", "true")
		if err2 := probe2.Run(); err2 != nil {
			s.bwrapOK = false
			return false
		}
	}
	s.bwrap = path
	s.bwrapOK = true
	return true
}

// SetForceFallbackForTest disables bwrap usage to test the controlled fallback path.
func (s *Sandbox) SetForceFallbackForTest(disable bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.probed = true
	s.bwrapOK = !disable
	if !disable {
		if p, err := exec.LookPath("bwrap"); err == nil {
			s.bwrap = p
		} else {
			s.bwrapOK = false
		}
	}
}

// PrepareCommand constructs an exec.Cmd running `sh -c <CommandLine>` either inside bwrap
// or via controlled working-directory & sanitized-environment isolation.
func (s *Sandbox) PrepareCommand(ctx context.Context, cfg SandboxConfig) (cmd *exec.Cmd, sandboxed bool, err error) {
	return s.PrepareExec(ctx, cfg, []string{"/bin/sh", "-c", cfg.CommandLine})
}

// PrepareExec constructs an exec.Cmd running argv either inside bwrap or via controlled
// working-directory & sanitized-environment isolation.
func (s *Sandbox) PrepareExec(ctx context.Context, cfg SandboxConfig, argv []string) (cmd *exec.Cmd, sandboxed bool, err error) {
	if len(argv) == 0 {
		return nil, false, errors.New("empty exec argv")
	}
	wd := cfg.WorkingDir
	if wd == "" {
		if len(cfg.WritableDirs) > 0 {
			wd = cfg.WritableDirs[0]
		} else {
			wd = "/"
		}
	}

	if !s.CommandSandboxEnabled() {
		cmd = exec.CommandContext(ctx, argv[0], argv[1:]...)
		cmd.Dir = wd
		cmd.Env = hostEnv(cfg.Env)
		return cmd, false, nil
	}

	if s.Available() {
		args := BuildBwrapArgs(cfg, wd)
		args = append(args, "--")
		args = append(args, argv...)
		cmd = exec.CommandContext(ctx, s.bwrap, args...)
		cmd.Env = sanitizedEnv(cfg.Env, "/tmp")
		return cmd, true, nil
	}

	// Controlled fallback without bwrap: enforce working dir, sanitized env, private TMPDIR.
	cmd = exec.CommandContext(ctx, argv[0], argv[1:]...)
	cmd.Dir = wd
	tmpDir := cfg.ScratchTmp
	if tmpDir != "" {
		_ = os.MkdirAll(tmpDir, 0o700)
	}
	cmd.Env = sanitizedEnv(cfg.Env, tmpDir)
	return cmd, false, nil
}

// BuildBwrapArgs constructs bubblewrap CLI arguments for SandboxConfig.
func BuildBwrapArgs(cfg SandboxConfig, wd string) []string {
	args := []string{
		"--die-with-parent",
		"--new-session",
		"--unshare-pid",
		"--unshare-ipc",
		"--unshare-uts",
		"--proc", "/proc",
		"--dev", "/dev",
		"--tmpfs", "/tmp",
	}
	if !cfg.AllowNetwork {
		args = append(args, "--unshare-net")
	}

	roCandidates := []string{
		"/usr", "/bin", "/sbin", "/lib", "/lib64",
		"/nix/store", "/nix/var/nix/profiles",
		"/run/current-system",
		"/etc/static", "/etc/profiles",
		"/etc/ssl", "/etc/ca-certificates", "/etc/alternatives",
		"/etc/ld.so.cache", "/etc/ld.so.conf", "/etc/ld.so.conf.d",
	}
	if cfg.AllowNetwork {
		roCandidates = append(roCandidates, "/etc/resolv.conf", "/etc/hosts", "/etc/nsswitch.conf")
	}
	roSeen := make(map[string]bool)
	for _, p := range roCandidates {
		if roSeen[p] {
			continue
		}
		if _, err := os.Stat(p); err == nil {
			roSeen[p] = true
			args = append(args, "--ro-bind", p, p)
		}
	}
	var customRODirs []string
	for _, p := range cfg.ReadOnlyDirs {
		if p == "" {
			continue
		}
		cleanP := filepath.Clean(p)
		if roSeen[cleanP] {
			continue
		}
		if _, err := os.Stat(cleanP); err == nil {
			roSeen[cleanP] = true
			customRODirs = append(customRODirs, cleanP)
		}
	}

	rwSeen := make(map[string]bool)
	var rwDirs []string
	for _, p := range cfg.WritableDirs {
		if p == "" {
			continue
		}
		cleanP := filepath.Clean(p)
		if rwSeen[cleanP] {
			continue
		}
		if _, err := os.Stat(cleanP); err == nil {
			rwSeen[cleanP] = true
			if canonP, cerr := filepath.EvalSymlinks(cleanP); cerr == nil {
				rwSeen[filepath.Clean(canonP)] = true
			}
			rwDirs = append(rwDirs, cleanP)
		}
	}

	var maskedDirs []string
	maskedSeen := make(map[string]bool)
	for _, rawSens := range sensitiveDirsForHost() {
		if rwSeen[filepath.Clean(rawSens)] {
			continue
		}
		resolved, ok := resolveExistingMaskTarget(rawSens, true)
		if !ok || rwSeen[resolved] || maskedSeen[resolved] {
			continue
		}
		maskedSeen[resolved] = true
		maskedDirs = append(maskedDirs, resolved)
	}

	isInsideMasked := func(p string) bool {
		checkPath := p
		if canonP, err := filepath.EvalSymlinks(p); err == nil {
			checkPath = filepath.Clean(canonP)
		}
		for _, m := range maskedDirs {
			if IsWithin(m, checkPath) && checkPath != m {
				return true
			}
		}
		return false
	}

	var primaryRO, nestedRO []string
	for _, p := range customRODirs {
		if isInsideMasked(p) {
			nestedRO = append(nestedRO, p)
		} else {
			primaryRO = append(primaryRO, p)
		}
	}

	var primaryRW, nestedRW []string
	for _, p := range rwDirs {
		if isInsideMasked(p) {
			nestedRW = append(nestedRW, p)
		} else {
			primaryRW = append(primaryRW, p)
		}
	}

	for _, p := range primaryRO {
		args = append(args, "--ro-bind", p, p)
	}
	for _, p := range primaryRW {
		args = append(args, "--bind", p, p)
	}
	if wd != "" && !rwSeen[filepath.Clean(wd)] && !roSeen[filepath.Clean(wd)] && !isInsideMasked(wd) {
		args = append(args, "--ro-bind", wd, wd)
	}
	for _, m := range maskedDirs {
		args = append(args, "--tmpfs", m)
	}
	for _, p := range nestedRO {
		args = append(args, "--ro-bind", p, p)
	}
	for _, p := range nestedRW {
		args = append(args, "--bind", p, p)
	}
	if wd != "" && !rwSeen[filepath.Clean(wd)] && !roSeen[filepath.Clean(wd)] && isInsideMasked(wd) {
		args = append(args, "--ro-bind", wd, wd)
	}

	maskedFileSeen := make(map[string]bool)
	for _, rawFile := range sensitiveFilesForHost() {
		if rwSeen[filepath.Clean(rawFile)] {
			continue
		}
		resolved, ok := resolveExistingMaskTarget(rawFile, false)
		if !ok || rwSeen[resolved] || maskedFileSeen[resolved] {
			continue
		}
		maskedFileSeen[resolved] = true
		args = append(args, "--ro-bind", "/dev/null", resolved)
	}

	if wd != "" {
		args = append(args, "--chdir", wd)
	}
	return args
}

func resolveExistingMaskTarget(p string, expectDir bool) (string, bool) {
	if p == "" {
		return "", false
	}
	parent := filepath.Dir(p)
	if pInfo, err := os.Stat(parent); err != nil || !pInfo.IsDir() {
		return "", false
	}
	info, err := os.Stat(p)
	if err != nil || info.IsDir() != expectDir {
		return "", false
	}
	resolved, err := filepath.EvalSymlinks(p)
	if err != nil {
		return "", false
	}
	resolved = filepath.Clean(resolved)
	if rpInfo, err := os.Stat(filepath.Dir(resolved)); err != nil || !rpInfo.IsDir() {
		return "", false
	}
	return resolved, true
}

func defaultSandboxPath() string {
	const base = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
	if _, err := os.Stat("/nix/store"); err != nil {
		return base
	}
	seen := make(map[string]bool)
	var parts []string
	addIfDir := func(p string) {
		clean := filepath.Clean(p)
		if seen[clean] {
			return
		}
		if info, err := os.Stat(clean); err == nil && info.IsDir() {
			seen[clean] = true
			parts = append(parts, clean)
		}
	}
	if user := strings.TrimSpace(os.Getenv("USER")); user != "" && !strings.ContainsAny(user, "/\\") {
		addIfDir(filepath.Join("/etc/profiles/per-user", user, "bin"))
	}
	addIfDir("/nix/var/nix/profiles/default/bin")
	addIfDir("/run/current-system/sw/bin")
	for _, entry := range filepath.SplitList(os.Getenv("PATH")) {
		if entry == "" {
			continue
		}
		clean := filepath.Clean(entry)
		if strings.HasPrefix(clean, "/nix/store/") && !strings.Contains(clean, "..") {
			addIfDir(clean)
		}
	}
	for _, entry := range strings.Split(base, ":") {
		if !seen[entry] {
			seen[entry] = true
			parts = append(parts, entry)
		}
	}
	return strings.Join(parts, ":")
}

func sanitizedEnv(extra []string, tmpDir string) []string {
	envMap := map[string]string{
		"PATH": defaultSandboxPath(),
		"LANG": "C.UTF-8",
	}
	for _, pass := range []string{"HOME", "USER", "TERM"} {
		if v := os.Getenv(pass); v != "" {
			envMap[pass] = v
		}
	}
	if _, err := os.Stat("/nix/store"); err == nil {
		for _, k := range []string{"SSL_CERT_FILE", "NIX_SSL_CERT_FILE"} {
			v := strings.TrimSpace(os.Getenv(k))
			if v == "" {
				continue
			}
			clean := filepath.Clean(v)
			if strings.HasPrefix(clean, "/etc/ssl/") || strings.HasPrefix(clean, "/nix/store/") {
				if _, err := os.Stat(clean); err == nil {
					envMap[k] = clean
				}
			}
		}
	}
	if tmpDir != "" {
		envMap["TMPDIR"] = filepath.Clean(tmpDir)
	}
	for _, kv := range extra {
		if idx := strings.IndexByte(kv, '='); idx > 0 {
			k := kv[:idx]
			if k == "LD_PRELOAD" || k == "LD_LIBRARY_PATH" {
				continue
			}
			envMap[k] = kv[idx+1:]
		}
	}
	out := make([]string, 0, len(envMap))
	for k, v := range envMap {
		out = append(out, k+"="+v)
	}
	sort.Strings(out)
	return out
}

func hostEnv(extra []string) []string {
	base := os.Environ()
	if len(extra) == 0 {
		return base
	}
	out := make([]string, len(base), len(base)+len(extra))
	copy(out, base)
	return append(out, extra...)
}
