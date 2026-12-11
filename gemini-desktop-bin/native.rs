// SPDX-License-Identifier: MIT
use arboard::{Clipboard, GetExtLinux, LinuxClipboardKind};
use napi::bindgen_prelude::{Either, JsObjectValue, Object};
use napi::{Env, Error, Result};
use napi_derive::napi;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::io::{AsRawFd, IntoRawFd};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

#[path = "native-a11y.rs"]
mod a11y;
#[path = "native-x11.rs"]
mod x11;

#[napi(object)]
#[derive(Default, Clone)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[napi(object)]
#[derive(Default)]
pub struct AppInfo {
    pub app_name: String,
    pub process_name: String,
    pub window_title: String,
    pub hwnd: String,
    pub process_id: u32,
    pub bounds: Bounds,
}

#[napi(object)]
#[derive(Default)]
pub struct CaretPosition {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub hwnd: String,
    pub process_name: String,
    pub has_caret: bool,
}

#[napi(object)]
pub struct A11yElement {
    pub role: String,
    pub name: String,
    pub automation_id: String,
    pub value: String,
    pub bounds: Bounds,
}

#[napi(object)]
#[derive(Default)]
pub struct LogTailResult {
    pub text: String,
    pub truncated: bool,
}

#[napi(object)]
#[derive(Default, Clone)]
pub struct ClipboardSnapshotEntry {
    pub kind: String,
    pub text: String,
}

#[napi(object)]
#[derive(Default)]
pub struct ClipboardSnapshot {
    pub status: String,
    pub sequence: u32,
    pub entries: Vec<ClipboardSnapshotEntry>,
}

#[napi(object)]
#[derive(Default)]
pub struct ClipboardWriteResult {
    pub status: String,
    pub sequence: u32,
}

fn wayland() -> bool {
    std::env::var("XDG_SESSION_TYPE").is_ok_and(|s| s == "wayland")
        || std::env::var_os("WAYLAND_DISPLAY").is_some_and(|s| !s.is_empty())
}

fn xdg_state_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("XDG_STATE_HOME").filter(|s| !s.is_empty()) {
        return PathBuf::from(dir).join("gemini-desktop");
    }
    if let Some(home) = std::env::var_os("HOME").filter(|s| !s.is_empty()) {
        return PathBuf::from(home)
            .join(".local")
            .join("state")
            .join("gemini-desktop");
    }
    std::env::temp_dir().join("gemini-desktop")
}

fn connector_socket_path(pipe_name: &str) -> PathBuf {
    let trimmed = pipe_name.trim();
    if trimmed.is_empty()
        || trimmed
            .to_ascii_lowercase()
            .starts_with(r"\\.\pipe\")
    {
        if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR").filter(|s| !s.is_empty()) {
            return PathBuf::from(runtime).join("google-gemini-connector.sock");
        }
        return xdg_state_dir().join("google-gemini-connector.sock");
    }
    PathBuf::from(trimmed)
}

fn clipboard<T>(
    operation: impl FnOnce(&mut Clipboard) -> std::result::Result<T, arboard::Error>,
) -> Result<T> {
    clipboard_raw(operation).map_err(|e| Error::from_reason(e.to_string()))
}

fn clipboard_raw<T>(
    operation: impl FnOnce(&mut Clipboard) -> std::result::Result<T, arboard::Error>,
) -> std::result::Result<T, arboard::Error> {
    // Keep ownership after injectUnicodeText returns. X11 clients request the text later.
    static CLIPBOARD: OnceLock<Mutex<Option<Clipboard>>> = OnceLock::new();
    let mut owner = CLIPBOARD
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| arboard::Error::Unknown {
            description: "Clipboard lock failed".to_string(),
        })?;
    if owner.is_none() {
        *owner = Some(Clipboard::new()?);
    }
    operation(owner.as_mut().unwrap())
}

struct ClipboardTracker {
    sequence: u32,
    last_written: Option<String>,
}

impl Default for ClipboardTracker {
    fn default() -> Self {
        Self {
            sequence: 1,
            last_written: None,
        }
    }
}

impl ClipboardTracker {
    fn bump_sequence(&mut self) -> u32 {
        self.sequence = self.sequence.wrapping_add(1).max(1);
        self.sequence
    }
}

fn clipboard_tracker() -> &'static Mutex<ClipboardTracker> {
    static TRACKER: OnceLock<Mutex<ClipboardTracker>> = OnceLock::new();
    TRACKER.get_or_init(|| Mutex::new(ClipboardTracker::default()))
}

#[derive(Default)]
struct LogFileState {
    dir: Option<PathBuf>,
    file_path: Option<PathBuf>,
    file: Option<File>,
    size: i64,
    rotation_pending: bool,
}

impl LogFileState {
    fn open_current(&mut self) -> bool {
        let Some(path) = &self.file_path else {
            return false;
        };
        match OpenOptions::new().create(true).append(true).open(path) {
            Ok(file) => {
                self.size = file.metadata().map(|m| m.len() as i64).unwrap_or(0);
                self.file = Some(file);
                true
            }
            Err(_) => {
                self.file = None;
                self.size = -1;
                false
            }
        }
    }

    fn init(&mut self, dir: Option<String>) -> bool {
        let target_dir = match dir.map(|d| d.trim().to_string()).filter(|d| !d.is_empty()) {
            Some(d) => PathBuf::from(d),
            None => xdg_state_dir().join("logs"),
        };
        if std::fs::create_dir_all(&target_dir).is_err() {
            return false;
        }
        self.dir = Some(target_dir.clone());
        self.file_path = Some(target_dir.join("gemini.log"));
        self.rotation_pending = false;
        self.open_current()
    }

    fn append(&mut self, line: &str) -> i64 {
        if self.file.is_none() && self.file_path.is_some() {
            self.open_current();
        }
        let Some(file) = self.file.as_mut() else {
            return -1;
        };
        if file.write_all(line.as_bytes()).is_err() {
            return -1;
        }
        let _ = file.flush();
        self.size = file
            .metadata()
            .map(|m| m.len() as i64)
            .unwrap_or(self.size + line.len() as i64);
        self.size
    }

    fn flush(&mut self) {
        if let Some(file) = self.file.as_mut() {
            let _ = file.flush();
        }
        if self.rotation_pending {
            self.rotation_pending = false;
            if let Some(path) = self.file_path.clone() {
                self.file.take();
                let mut rotated = path.as_os_str().to_os_string();
                rotated.push(".1");
                let _ = std::fs::rename(&path, PathBuf::from(rotated));
                self.open_current();
            }
        }
    }

    fn read_tail(&self, max_bytes: usize) -> LogTailResult {
        let Some(path) = &self.file_path else {
            return LogTailResult::default();
        };
        let Ok(mut file) = File::open(path) else {
            return LogTailResult::default();
        };
        let Ok(meta) = file.metadata() else {
            return LogTailResult::default();
        };
        let len = meta.len();
        if len == 0 || max_bytes == 0 {
            return LogTailResult::default();
        }
        let max_u64 = max_bytes as u64;
        let truncated = len > max_u64;
        let start = if truncated { len - max_u64 } else { 0 };
        if file.seek(SeekFrom::Start(start)).is_err() {
            return LogTailResult::default();
        }
        let mut buf = Vec::with_capacity((len - start) as usize);
        if file.read_to_end(&mut buf).is_err() {
            return LogTailResult::default();
        }
        let mut text = String::from_utf8_lossy(&buf).into_owned();
        if truncated {
            if let Some(pos) = text.find('\n') {
                text = text[pos + 1..].to_string();
            } else {
                text.clear();
            }
        }
        LogTailResult { text, truncated }
    }
}

fn log_state() -> &'static Mutex<LogFileState> {
    static STATE: OnceLock<Mutex<LogFileState>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(LogFileState::default()))
}

#[napi(module_exports)]
fn register_exports(mut exports: Object, env: Env) -> Result<()> {
    let mut log_obj = Object::new(&env)?;

    let init_fn = env.create_function_from_closure::<Option<String>, bool, _>("init", |ctx| {
        let dir = match ctx.try_get::<String>(0) {
            Ok(Either::A(s)) => Some(s),
            _ => None,
        };
        let mut guard = log_state()
            .lock()
            .map_err(|_| Error::from_reason("Log lock failed"))?;
        Ok(guard.init(dir))
    })?;
    log_obj.set_named_property("init", init_fn)?;

    let append_fn = env.create_function_from_closure::<String, i64, _>("append", |ctx| {
        let line: String = ctx.get(0)?;
        let mut guard = log_state()
            .lock()
            .map_err(|_| Error::from_reason("Log lock failed"))?;
        Ok(guard.append(&line))
    })?;
    log_obj.set_named_property("append", append_fn)?;

    let flush_fn = env.create_function_from_closure::<(), (), _>("flush", |_ctx| {
        let mut guard = log_state()
            .lock()
            .map_err(|_| Error::from_reason("Log lock failed"))?;
        guard.flush();
        Ok(())
    })?;
    log_obj.set_named_property("flush", flush_fn)?;

    let get_file_path_fn =
        env.create_function_from_closure::<(), String, _>("getFilePath", |_ctx| {
            let guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            Ok(guard
                .file_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default())
        })?;
    log_obj.set_named_property("getFilePath", get_file_path_fn)?;

    let get_directory_fn =
        env.create_function_from_closure::<(), String, _>("getDirectory", |_ctx| {
            let guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            Ok(guard
                .dir
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default())
        })?;
    log_obj.set_named_property("getDirectory", get_directory_fn)?;

    let get_file_size_fn =
        env.create_function_from_closure::<(), i64, _>("getFileSize", |_ctx| {
            let guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            if guard.file_path.is_none() {
                return Ok(-1);
            }
            Ok(guard.size)
        })?;
    log_obj.set_named_property("getFileSize", get_file_size_fn)?;

    let start_rotation_fn =
        env.create_function_from_closure::<(), (), _>("startRotation", |_ctx| {
            let mut guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            guard.rotation_pending = true;
            Ok(())
        })?;
    log_obj.set_named_property("startRotation", start_rotation_fn)?;

    let is_rotation_pending_fn =
        env.create_function_from_closure::<(), bool, _>("isRotationPending", |_ctx| {
            let guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            Ok(guard.rotation_pending)
        })?;
    log_obj.set_named_property("isRotationPending", is_rotation_pending_fn)?;

    let read_pending_tail_fn =
        env.create_function_from_closure::<i64, LogTailResult, _>("readPendingTail", |ctx| {
            let max_bytes: i64 = ctx.get(0).unwrap_or(0);
            let guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            if guard.rotation_pending && max_bytes > 0 {
                Ok(guard.read_tail(max_bytes as usize))
            } else {
                Ok(LogTailResult::default())
            }
        })?;
    log_obj.set_named_property("readPendingTail", read_pending_tail_fn)?;

    let read_file_tail_fn =
        env.create_function_from_closure::<i64, LogTailResult, _>("readFileTail", |ctx| {
            let max_bytes: i64 = ctx.get(0).unwrap_or(0);
            if max_bytes <= 0 {
                return Ok(LogTailResult::default());
            }
            let guard = log_state()
                .lock()
                .map_err(|_| Error::from_reason("Log lock failed"))?;
            Ok(guard.read_tail(max_bytes as usize))
        })?;
    log_obj.set_named_property("readFileTail", read_file_tail_fn)?;

    exports.set_named_property("logFile", log_obj)?;
    Ok(())
}

#[napi]
pub fn ping() -> &'static str {
    "gemini-native-linux"
}

#[napi]
pub fn open_current_user_named_pipe_fd(pipe_name: String, expected_pid: Option<u32>) -> i32 {
    let sock_path = connector_socket_path(&pipe_name);
    let Ok(stream) = UnixStream::connect(&sock_path) else {
        return -1;
    };
    let fd = stream.as_raw_fd();
    let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
    let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
    let rc = unsafe {
        libc::getsockopt(
            fd,
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast(),
            &mut len,
        )
    };
    if rc != 0
        || len as usize != std::mem::size_of::<libc::ucred>()
        || cred.uid != unsafe { libc::geteuid() }
    {
        return -1;
    }
    if let Some(pid) = expected_pid {
        if pid == 0 || cred.pid <= 0 || cred.pid as u32 != pid {
            return -1;
        }
    }
    if stream.set_nonblocking(true).is_err() {
        return -1;
    }
    let raw = stream.into_raw_fd();
    if raw <= 2 {
        unsafe {
            libc::close(raw);
        }
        return -1;
    }
    raw
}

#[napi]
pub fn get_machine_device_identifier() -> String {
    for path in ["/etc/machine-id", "/var/lib/dbus/machine-id"] {
        if let Ok(content) = std::fs::read_to_string(path) {
            let trimmed = content.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    String::new()
}

#[napi]
pub fn remove_tree_best_effort(path: String) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return false;
    }
    let target = PathBuf::from(trimmed);
    let meta = match std::fs::symlink_metadata(&target) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return true,
        Err(_) => return false,
    };
    let res = if meta.file_type().is_symlink() || !meta.is_dir() {
        std::fs::remove_file(&target)
    } else {
        std::fs::remove_dir_all(&target)
    };
    match res {
        Ok(()) => true,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(_) => false,
    }
}

#[napi]
pub fn get_gemini_local_app_data_directory() -> String {
    xdg_state_dir().to_string_lossy().into_owned()
}

#[napi]
pub fn get_foreground_window_hwnd() -> String {
    get_foreground_app_info().hwnd
}

#[napi]
pub fn get_foreground_app_info() -> AppInfo {
    if !wayland() {
        if let Some(info) = x11::foreground() {
            return info;
        }
    }
    a11y::foreground().unwrap_or_default()
}

#[napi]
pub fn get_caret_position() -> CaretPosition {
    let info = get_foreground_app_info();
    let rect = a11y::caret();
    CaretPosition {
        x: rect.as_ref().map_or(0, |r| r.x),
        y: rect.as_ref().map_or(0, |r| r.y),
        width: rect.as_ref().map_or(2, |r| r.width.max(2)),
        height: rect.as_ref().map_or(20, |r| r.height.max(1)),
        has_caret: rect.is_some(),
        hwnd: info.hwnd,
        process_name: info.process_name,
    }
}

#[napi(js_name = "getActiveWindowA11yTree")]
pub fn get_active_window_a11y_tree() -> Vec<A11yElement> {
    a11y::elements()
}

#[napi]
pub fn get_selected_text() -> String {
    a11y::selection()
        .or_else(|| clipboard(|c| c.get().clipboard(LinuxClipboardKind::Primary).text()).ok())
        .unwrap_or_default()
}

#[napi]
pub fn set_foreground_window(hwnd: String) -> bool {
    if hwnd.starts_with("atspi:") {
        a11y::focus(&hwnd)
    } else if !wayland() {
        x11::focus(&hwnd)
    } else {
        false
    }
}

#[napi]
pub fn inject_unicode_text(text: String) -> Result<u32> {
    let text = text.replace('\r', "");
    if text.is_empty() {
        return Ok(0);
    }
    if !a11y::insert(&text) {
        if wayland() {
            return Err(Error::from_reason(
                "The target does not provide an AT-SPI editable text interface",
            ));
        }
        // Validate the active target and XTEST before changing the clipboard.
        let paste = x11::Paste::new().map_err(Error::from_reason)?;
        clipboard(|c| c.set_text(text.clone()))?;
        paste.send().map_err(Error::from_reason)?;
    }
    Ok(text.encode_utf16().count() as u32)
}

#[napi]
pub fn paste_ctrl_v() -> Result<bool> {
    if wayland() {
        return Err(Error::from_reason(
            "Keyboard injection requires an X11 session",
        ));
    }
    x11::Paste::new()
        .and_then(|p| p.send())
        .map_err(Error::from_reason)?;
    Ok(true)
}

#[napi]
pub fn get_double_click_time_ms() -> u32 {
    500
}

#[napi]
pub fn is_foreground_window_elevated() -> bool {
    false
}

#[napi]
pub fn read_clipboard_snapshot() -> ClipboardSnapshot {
    if wayland() {
        return ClipboardSnapshot {
            status: "not_restorable".to_string(),
            sequence: 0,
            entries: Vec::new(),
        };
    }
    match clipboard_raw(|c| c.get_text()) {
        Ok(text) => {
            let Ok(mut tracker) = clipboard_tracker().lock() else {
                return ClipboardSnapshot {
                    status: "not_restorable".to_string(),
                    sequence: 0,
                    entries: Vec::new(),
                };
            };
            let seq = if tracker.last_written.as_deref() == Some(text.as_str()) {
                tracker.sequence
            } else {
                tracker.last_written = None;
                tracker.bump_sequence()
            };
            ClipboardSnapshot {
                status: "ok".to_string(),
                sequence: seq,
                entries: vec![ClipboardSnapshotEntry {
                    kind: "text".to_string(),
                    text,
                }],
            }
        }
        Err(arboard::Error::ContentNotAvailable) => {
            let Ok(mut tracker) = clipboard_tracker().lock() else {
                return ClipboardSnapshot {
                    status: "not_restorable".to_string(),
                    sequence: 0,
                    entries: Vec::new(),
                };
            };
            let seq = if tracker.last_written.is_some() {
                tracker.last_written = None;
                tracker.bump_sequence()
            } else {
                tracker.sequence
            };
            ClipboardSnapshot {
                status: "ok".to_string(),
                sequence: seq,
                entries: Vec::new(),
            }
        }
        Err(_) => ClipboardSnapshot {
            status: "not_restorable".to_string(),
            sequence: 0,
            entries: Vec::new(),
        },
    }
}

#[napi]
pub fn write_clipboard_text_excluded(text: String) -> ClipboardWriteResult {
    let clean = text.replace('\r', "");
    if clipboard_raw(|c| c.set_text(clean.clone())).is_err() {
        return ClipboardWriteResult {
            status: "failed".to_string(),
            sequence: 0,
        };
    }
    let Ok(mut tracker) = clipboard_tracker().lock() else {
        return ClipboardWriteResult {
            status: "failed".to_string(),
            sequence: 0,
        };
    };
    let seq = tracker.bump_sequence();
    tracker.last_written = Some(clean);
    ClipboardWriteResult {
        status: "ok".to_string(),
        sequence: seq,
    }
}

#[napi]
pub fn restore_clipboard_snapshot(
    entries: Vec<ClipboardSnapshotEntry>,
    expected_sequence: u32,
) -> String {
    let (expected_written, valid) = {
        let Ok(tracker) = clipboard_tracker().lock() else {
            return "failed".to_string();
        };
        if expected_sequence == 0 || tracker.sequence != expected_sequence {
            (None, false)
        } else {
            (tracker.last_written.clone(), true)
        }
    };
    if !valid {
        return "sequence_mismatch".to_string();
    }
    let current = clipboard_raw(|c| c.get_text()).ok();
    if current.as_deref() != expected_written.as_deref() {
        return "sequence_mismatch".to_string();
    }
    let text_entry = entries.into_iter().find(|e| e.kind == "text");
    let restore_res = match text_entry {
        Some(entry) => clipboard_raw(|c| c.set_text(entry.text)),
        None => clipboard_raw(|c| c.clear()),
    };
    if restore_res.is_err() {
        return "failed".to_string();
    }
    if let Ok(mut tracker) = clipboard_tracker().lock() {
        tracker.last_written = None;
        tracker.bump_sequence();
    }
    "restored".to_string()
}
