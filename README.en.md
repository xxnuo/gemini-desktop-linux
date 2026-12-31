# Gemini Desktop for Linux

[中文](README.md) | English

Unofficial Linux port of the official Google Gemini desktop app for `x86_64` and `aarch64`. Built on top of Windows Teamfood `1.31.1`, it runs the official application resources via Electron while using a Rust native module and a Go connector for Linux desktop integration, local Tasks, and Computer Control.

## Screenshots

**Main Window (Tasks Mode)**

![Gemini Desktop main window in Tasks mode](assets/screenshots/main-tasks.png)

**Settings → Tasks**

![Settings - Tasks](assets/screenshots/settings-tasks.png)

**Settings → Scripts**

![Settings - Scripts](assets/screenshots/settings-scripts.png)

## Installation

Arch Linux users can install from the AUR (the prebuilt `-bin` package from CI is recommended, as it does not require fetching the upstream bundle or compiling locally):

```bash
yay -S gemini-desktop-linux-bin   # Prebuilt binary (recommended; pulls GitHub Release artifacts)
yay -S gemini-desktop-linux       # Built from source (tracks release tags)
yay -S gemini-desktop-linux-git   # Development build (tracks latest main branch)
```

You can also download builds for your distribution from [GitHub Releases](https://github.com/xxnuo/gemini-desktop-linux/releases). The Arch package uses the system `electron44`, while all other package formats bundle Electron.

| Platform | Package Format | Install or Run |
| --- | --- | --- |
| Arch Linux | `.pkg.tar.zst` | `sudo pacman -U ./gemini-desktop-linux-*.pkg.tar.zst` |
| Debian / Ubuntu | `.deb` | `sudo apt install ./gemini-desktop-linux_*.deb` |
| Fedora | `.rpm` | `sudo dnf install ./gemini-desktop-linux-*.rpm` |
| AppImage-capable distros | `.AppImage` | `chmod +x ./Gemini-Desktop-*.AppImage` then run directly |

After installation, launch **Gemini** from your application menu or run `gemini-desktop`. The upstream built-in updater is disabled; please update through your original installation channel.

## Features & Where to Find Them

| Feature | Location | Default |
| --- | --- | --- |
| Desktop Settings | Bottom-left Settings → Desktop settings / Tray menu / `--open-settings` | Always available |
| What's New & Feature Guide | Auto-opens once after upgrade / Settings → About / Tray menu | Once per version |
| Local Tasks & Connected Folders | Settings → Tasks | After sign-in |
| Linux Computer Control (X11 / Wayland) | Settings → Tasks → Control computer (`Ctrl+Shift+Esc` or tray to stop) | Off by default |
| Built-in Scripts (8) | Settings → Scripts → Built-in scripts (`wide-chat`, `export-chat`, `auto-allow-actions`, `default-tasks-mode`, `task-thinking-level`, `continue-in-new-task`, `focus-input-after-voice`, `wrap-code-blocks`) | All off by default |
| Custom Userscripts | Settings → Scripts → Custom scripts (`~/.config/gemini-desktop/userscripts/*.js`) | Off by default |
| Mini Chat, Global Shortcuts & Tray Close | Settings → General (main toggle defaults to `Alt+G`; Minimize to tray on close) | `Alt+G` & tray on close enabled |
| Window Capture Permission | Settings → Privacy → Window capture | Ask on use |
| DevTools Menu & Local CDP | Settings → Scripts → Developer tools | Off by default |

## Desktop Features

- The tray menu supports showing/hiding the window, reloading Gemini, What's New & Feature Guide, opening settings, switching accounts, and quitting (plus emergency stop when Computer Use is active). The default toggle shortcut is `Alt+G`, **Minimize to tray on close** can be toggled under **Settings → General** (enabled by default; disable to quit directly when closing the window), and shortcuts and desktop preferences are managed in a full-window Settings view.
- Supports Mini Chat, launch on startup (falling back to `gemini-desktop` on non-FHS systems, or overriding via `GEMINI_DESKTOP_EXEC`), and silent startup with `--hide`. You can open Settings directly with `gemini-desktop --open-settings`, or toggle the main window and Mini Chat with `--toggle` / `--toggle-minichat`. Downloads synchronously call `setSavePath` into `~/Downloads` in `will-download` with desktop notifications on failure.
- Global shortcuts on Wayland rely on your desktop environment's `xdg-desktop-portal` backend providing `GlobalShortcuts`. Wayland screen/window sharing reuses a persistent ScreenCast Portal capture session for fresh screenshots on each send when optional dependencies `python-gobject`, `gst-plugin-pipewire`, `gst-plugins-base`, and `gst-plugins-good` are installed (falling back automatically to Electron `desktopCapturer` if absent). Window context and text insertion rely on AT-SPI support in the target application. X11 can fall back to the clipboard and XTEST; fallback text insertion overwrites the current clipboard contents.
- Experimental **Speak to Window** honors `speakToWindowEnabled` from `settings.json` (overridable via `GEMINI_ENABLE_SPEAK_TO_WINDOW=true/false`; default shortcut: `Alt+Shift+D`). AT-SPI skips non-editable focused nodes to locate `EditableText`, and Wayland clipboard fallback prefers `wayland-data-control`.
- **What's New & Feature Guide** opens automatically once after upgrading to a new release (including `pkgrel`), and can be reopened anytime from the tray menu or **Settings → About** (disable via `GEMINI_DISABLE_WHATS_NEW` or `--no-whats-new`).

## Built-in & Custom Scripts

**Settings → Scripts** manages bundled built-in scripts and custom userscripts independently (injected only on `https://gemini.google.com/`, all off by default, with `@run-at document-start` support):

| Built-in Script | File | Surface | Description |
| --- | --- | --- | --- |
| Full-Width Chat | [`userscripts/wide-chat.js`](userscripts/wide-chat.js) | Main window | Expands chat messages, code blocks, and input area to full width |
| Export Conversation | [`userscripts/export-chat.js`](userscripts/export-chat.js) | Main window | Exports or copies conversations as Markdown, JSON, or plain text from the top-right menu (⋮) |
| Auto Allow Actions | [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js) | Main / Mini Chat | Auto-approves action prompts with safety guards (skipping remote computer / cloud sandbox cards); quick toggle sits in the input toolbar |
| Default to Tasks Mode | [`userscripts/default-tasks-mode.js`](userscripts/default-tasks-mode.js) | Main / Mini Chat | Switches new conversations to Tasks mode automatically (still toggleable back to Chat anytime) |
| Task Thinking Level | [`userscripts/task-thinking-level.js`](userscripts/task-thinking-level.js) | Main / Mini Chat | Unlocks the native thinking level selector (Low / Medium / High) in Tasks mode; reloads pages when toggled |
| Continue in New Task | [`userscripts/continue-in-new-task.js`](userscripts/continue-in-new-task.js) | Main window | Starts a fresh Tasks session with the full conversation attached as Markdown and connected folders restored |
| Focus Input After Voice | [`userscripts/focus-input-after-voice.js`](userscripts/focus-input-after-voice.js) | Main / Mini Chat | Automatically focuses the prompt input after voice dictation stops so you can press Enter right away |
| Wrap Markdown & Text Code Blocks | [`userscripts/wrap-code-blocks.js`](userscripts/wrap-code-blocks.js) | Main / Mini Chat | Automatically word-wraps Markdown and plain-text code blocks with a per-block toolbar toggle button |

- **Custom userscripts**: stored under `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/userscripts/*.js`, gated by a separate master toggle with `fs.watch` hot reload and a modal source viewer featuring line numbers and a word-wrap toggle.
- **Developer Tools & local CDP**: provides a master toggle for Developer Tools entries in the tray and main/Mini Chat context menus, plus random-port local CDP debugging bound to `127.0.0.1`.
- **Safe recovery**: recover from faulty scripts via Safe Mode (`--safe-mode` / `--disable-userscripts` / `GEMINI_DISABLE_USERSCRIPTS=1`), one-click "Disable all scripts" in Settings or the tray menu, and automatic renderer crash protection.

## Local Tasks

Native OAuth sign-in via the system browser is supported (including the `drive` scope; auth and cookie refresh route through `electron.net.fetch` to honor system/Chromium proxies and support regional Google ccTLD domains), and the connector automatically reuses the account's credentials; existing accounts upgrading from `1.24.6` will be prompted to re-authorize once to grant Google Drive access. Only when running in fallback mode without native sign-in do you need to go to **Settings → Tasks → Authorize Tasks** to authorize separately in the browser, then connect the folders you want Tasks to access. The connector refreshes authorization tokens automatically, and connected folders, search settings, and backup alert settings are stored per account; signing out aborts active sessions and waits for them to finish before purging the account's task directory and backup ownership markers (persisting a `pendingPurge` marker offline for automatic retry on subsequent connector startup or periodic sweeps).

- **Files & commands** support directory listing, search, reading, writing, content replacement, running commands, and checking command status; adjacent conversation turns preserve active connector sessions (10-minute detached idle keep-alive across premature web `turn-complete` events, and immediate reconnect when established streams reset after >= 5s), and read-only tool batches execute in parallel. `view_file` / `read_file` support multimodal attachments for images, PDFs, Office documents, and audio/video (automatically uploaded to Scotty, with automatic downsampling for oversized images), while `write_to_file` supports saving chat attachments to disk via `DownloadUri`. Pre-edit file backups are off by default and can be enabled via **Back up files before editing** in **Settings → Tasks** (when enabled, task backups are kept for 24 hours after the latest backup, can be opened from the conversation, and can be configured with **Alert when a backup fails**). Connecting folders rejects the root directory `/` and prompts for confirmation before connecting your home folder or an ancestor folder. Command sandboxing and file access scope can be configured independently in Settings; by default, file tools are restricted to connected folders.
- **Computer Control (Computer Use)** is disabled by default (capability `492`). Implemented in pure Go, it supports X11 and Wayland (`wlr` / `xdg-desktop-portal` / `PipeWire`) screenshots, mouse/keyboard control, window focusing, and AT-SPI2 / Set-of-Marks `read_screen` / `read_som` / `click_element`. Stop immediately via the tray menu or `Ctrl+Shift+Esc`.
- **Google Drive** supports `download_from_drive`, `export_from_drive` (`csv`/`docx`/`html`/`pdf`/`pptx`/`txt`/`xlsx`), and `upload_to_drive` (28 upload MIME mappings and 12 Workspace-convertible formats, 100 MiB transfer cap, with confirmation before uploading into shared folders or Shared Drives).
- **Python** runs `run_python` using `python3` from `PATH`, inheriting the local command sandbox settings.
- **Local MCP** is built on the official MCP Go SDK (`v1.9.0`), launching or connecting to configured servers via stdio, Streamable HTTP, or Legacy SSE to discover and invoke their tools in Tasks (parallelizing server initialization/listing and keeping MCP clients warm across turns), and passing returned images, audio, and resources to the model as multimodal attachments. Configure `mcpServers` in `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/mcp_config.json` (or enable **Use Antigravity MCP configuration** in **Settings → Tasks** to read `~/.gemini/config/mcp_config.json`). Each server entry specifies `command` (or remote `url`/`serverUrl`, optionally with `type: "sse"`), along with optional `args`, `env`, `cwd`, `headers`, and similar fields.
- **Browser tools** are disabled by default. After enabling **Built-in browser tools (CDP)** in **Settings → Tasks**, Tasks can manage tabs, navigate, click, type, and capture page snapshots or screenshots via a local Chrome or Cromite instance. Script execution requires separately enabling **Allow Gemini to run scripts on pages**. The connector probes local ports `9222` and `9223`, or uses the endpoint configured via `GEMINI_BROWSER_CDP_URL` or `cdpUrl` in `browser.json`. Only expose local CDP to trusted browser sessions.

Command isolation uses `bubblewrap` (compatible with Fedora/RHEL `/etc/pki` and `/etc/crypto-policies`, plus NixOS `/nix/store` binds, `PATH` filtering, and certificate allowlisting); installing it and ensuring your system supports the required namespaces is recommended. When `bubblewrap` is unavailable, the connector falls back to a controlled working directory and a stripped environment without namespace isolation.

## Configuration & Logs

| Path or Variable | Purpose |
| --- | --- |
| `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/` | Tasks authorization, sandbox, MCP, browser, and userscripts config (`userscripts.json` and `userscripts/`), plus app settings and session data under `electron/` |
| `${XDG_DATA_HOME:-~/.local/share}/gemini-desktop/` | Connected folders and Tasks data |
| `${XDG_STATE_HOME:-~/.local/state}/gemini-desktop/` | Application log `logs/gemini.log` and connector log `connector.log` |
| `${XDG_CACHE_HOME:-~/.cache}/gemini-desktop/` | Cloud skills cache |
| `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop-flags.conf` | Extra Electron flags, one per line (`#` for comments) |
| `GEMINI_ACCESS_TOKEN` | Provides a static OAuth access token for the local connector |
| `HTTPS_PROXY` / `HTTP_PROXY` / `NO_PROXY` | Configures the gRPC proxy for the connector (also resolved synchronously from CLI, GNOME `gsettings`, and KDE `kioslaverc` when unset) |
| `GEMINI_CONNECTOR_TOOL_LOG` | Overrides connector tool log verbosity (explicit `--tool_log_detail` takes precedence) |
| `GEMINI_CUA_STOP_SHORTCUT` | Emergency-stop shortcut while Computer Use is active (default `Control+Shift+Escape`; `none` to disable) |
| `GEMINI_DESKTOP_EXEC` | Overrides the `Exec=` command written into the autostart `.desktop` entry |
| `GEMINI_SCREEN_CAPTURE_PYTHON` / `GEMINI_SCREEN_CAPTURE_MAX_FPS` | Overrides the Python binary and max FPS for persistent Wayland screen capture (defaults to `/usr/bin/python3` when present and 5 FPS; `0` = uncapped) |
| `GEMINI_DISABLE_WHATS_NEW` / `--no-whats-new` | Disables the automatic What's New & Feature Guide dialog on upgrades |

## Development & Packaging

```bash
make help
make dev DEV_ISOLATED=1
make test
```

`make dev` prepares a development build and launches Electron, using CDP port `9224` by default. `DEV_ISOLATED=1` isolates development config, data, and logs under `.tmp/dev/home/`. `make test` checks JavaScript syntax and `release-notes.json`, runs all 5 Node test suites (`linux-userscripts`, `linux-capture`, `linux-core`, `linux-render-throttle`, `linux-whats-new`), Python tests (`scripts/test_*.py`), Go connector tests, and `cargo check` (run `cargo test --locked --manifest-path gemini-desktop-bin/Cargo.toml` for Rust `a11y` unit tests).

- `make build-arch`, `make build-deb`, `make build-rpm`, and `make build-appimage` build their respective formats; `make build` builds all formats, outputting artifacts to `dist/`.
- `make check-upstream` checks the latest Windows and macOS upstream channels; `make bump` and `make publish` handle version bumps and tag releases.
- Packaging extracts `app.asar` from Google's Windows CRX3 distribution package, verifies the download, applies Linux patches (currently 107 `ast-grep` rules), and compiles the Rust native module and Go connector. See [`PKGBUILD`](gemini-desktop-bin/PKGBUILD) for Arch build dependencies and the [release workflow](.github/workflows/release.yml) for the CI build environment for other formats.
- The core implementation lives in [`gemini-desktop-bin/`](gemini-desktop-bin/): `prepare.cjs` and `linux-patches.json` handle build-time patching, `linux.cjs` handles Electron main-process integration, `linux-capture.{cjs,py}` handles persistent Wayland screen sharing capture, `linux-auth.cjs` handles native browser OAuth sign-in and credential management, `linux-userscripts.cjs` and `linux-settings-userscripts.js` handle built-in/custom userscript injection, Developer Tools menu toggles, and local CDP debugging (with bundled scripts in [`userscripts/`](userscripts/)), `linux-whats-new.cjs`, `release-notes.json`, and `whats_new/` handle the in-app guide and trilingual release notes, `native*.rs` provides native desktop bindings, and `connector/` implements local Tasks and Computer Control.

## Change History & Upstream Regression Checklist

The notes below summarize the Linux porting work and feature changes since `75953f2`, serving as a reference to verify interface changes and prevent functional or security regressions when updating to newer upstream Windows / macOS releases.

<details>
<summary>Expand upstream update verification workflow and regression check matrix</summary>

> Commit range covered: `75953f2..fba5fbb` (177 commits; current baseline `v1.31.1-1`)

### Upstream Update Verification Workflow

1. **Build & Patch Anchor Verification**
   - Run `make check-upstream` to query Google Omaha for Windows (`prod` / `teamfood` / `dogfood` / `dev` on `x64` and `arm64`) and macOS (`prod` / `teamfood` / `dogfood` on `arm64`) versions and compare them against `pkgver` in `PKGBUILD` and local macOS snapshots. If a newer version is available, obtain its CRX3 separately.
   - After replacing the upstream bundle, verify that the expected `src/main.js` SHA256 in [`gemini-desktop-bin/prepare.cjs`](gemini-desktop-bin/prepare.cjs) and the `expectedMatches` counts for every `ast-grep` rule in [`gemini-desktop-bin/linux-patches.json`](gemini-desktop-bin/linux-patches.json) (currently 107 rules) still match exactly, and audit any minified identifiers inside `fix` strings for drift.
   - Run `make test` to verify JS syntax (`prepare.cjs`, `linux.cjs`, `linux-capture.cjs`, `linux-auth.cjs`, `linux-userscripts.cjs`, `linux-settings-userscripts.js`, `linux-whats-new.cjs`, `whats_new/*.js`, `userscripts/*.js`), `release-notes.json`, all 5 Node test suites (`linux-userscripts.test.cjs`, `linux-capture.test.cjs`, `linux-core.test.cjs`, `linux-render-throttle.test.cjs`, `linux-whats-new.test.cjs`), Python tests (`scripts/test_*.py`), Go connector unit tests (`go test ./...`), and the Rust native module (`cargo check --locked`); also run `cargo test --locked --manifest-path gemini-desktop-bin/Cargo.toml` for Rust `a11y` unit tests.
   - Run `DEV_PREPARE_ONLY=1 make dev` to complete CRX3 extraction, patch application, and N-API module compilation/load verification (confirming `gemini_native.node` `ping()` returns `gemini-native-linux`).
2. **Protocol & Upstream Diff Inspection**
   - Compare against the new Windows / macOS artifacts to verify `ClientCapability` IDs (currently emitted: core `379/451/467/453/491/506/524`, toggleable `471/492/497/503/559/567/569/570`; `1.25.1` added enum value `618` `CAPABILITY_JANUS_NETWORK_ACCESS_ALWAYS_ALLOW`, and `1.28.7` added `633/634/635/636`, not yet emitted by connector), `GeminiNotifyService` gRPC paths, and protobuf message fields.
   - Verify upstream OAuth Client ID, Scopes (including `https://www.googleapis.com/auth/drive`; `REQUIRED_UPSTREAM_SCOPES` checks only the 7 granted scopes and excludes the `flexible-api` FST meta-scope, which is sent on `/o/oauth2/auth` only and not echoed in `tokenResp.scope`), `scopedCredentialExchange` logic, and `argoLib` export contracts, as well as DOM selectors for the main window, top bar, and Settings page, plus `src/_locales/*/messages.json` localization keys.
3. **Isolated Runtime & Multi-Format Packaging Regression**
   - Run `DEV_ISOLATED=1 make dev` (config and state isolated under `.tmp/dev/home/`, default CDP port `9224`) and verify every item in the checklist below.
   - Separately verify that `make build-arch`, `make build-deb`, `make build-rpm`, and `make build-appimage` build, install, and launch cleanly.

### Feature Changes & Regression Check Matrix

#### 1. Upstream `1.24.6` – `1.28.7` Port & Repository Restructuring

- **Commits**: `a654d12`, `718ce7d`, `8b13a1b`, `57615b8`, `f4dd74d`, `8299672`, `849e0e4`, `a9196df`, `4aff1c3`, `a1bbb35`, `e477cfd`, `222ee45`, `8be80af`, `e4bcea6`, `f81c128`, `333e5cc`, `e0a609d`, `c1e27dd`, `4b21d06`, `1f83647`, `3f7aae6`
- **Key changes**:
  - Migrated from the legacy `1.21.1` directory layout (`linux-desktop/`, `agy-gemini/`, `packaging/`) to the unified [`gemini-desktop-bin/`](gemini-desktop-bin/) architecture based on Windows Teamfood (`prepare.cjs` + `linux-patches.json` + `linux.cjs` + `native*.rs` + Go `connector/`), and upgraded through `1.24.6`, `1.25.1`, `1.25.4`, `1.25.5`, `1.25.6` (`c1e27dd` teamfood baseline alignment), `1.26.0`, `1.27.2`, and `1.27.8` to `1.28.7` (`3f7aae6`: updated `src/main.js` SHA256, audited and synced all `ast-grep` rules to 104 rules, and updated `PKGBUILD`/`.SRCINFO`).
  - `1.28.7` adds the dedicated Window Capture permission toggle, Mini Chat loading splash and idle eviction, Punctual remote tool wakeup support, reconciled silent cookie refresh without reloading active chats, and disables Windows RLZ tracking on Linux.
  - Removed connector source symlinks, switched `PKGBUILD` source to the GitHub `gemini-desktop-linux` repository, trimmed tracked directories, and updated documentation.
  - Both the Arch package and bundled Linux packages continue using `electron44` (`44.11.2`).
- **Regression checks**:
  - `prepare.cjs` strictly matches and applies all 107 `ast-grep` patches without match drift, missed replacements, or stale minified identifiers.
  - `gemini_native.node` loads cleanly under both system `electron44` and bundled Electron, and running `1.28.7` assets produces no compatibility errors.
  - Upstream built-in auto-updates (check, install, timer, notifications, and staged updates via `linux-check-updates` and related rules) remain disabled without error dialogs.

#### 2. Window Frame, Top Bar Layout, Shortcuts, Window Persistence & Localization

- **Commits**: `a654d12`, `718ce7d`, `20eace9`, `66e7419`, `8bf691e`, `97cd068`, `32124b2`, `561e9f3`, `0718db6`, `e4bcea6`, `c4c126e`, `039f6ee`, `9245581`, `b4ebc50`, `2d1678b`, `f81c128`
- **Key changes**:
  - Enabled native Linux window frames (`linux-native-window-frame`), disabled Windows titlebar overlay updates (`linux-disable-titlebar-overlay-update`), and raised the `BaseWindow` max listeners limit (`linux-basewindow-max-listeners`).
  - Fixed coordinate overlap between the top bar and the main view / back bar / sign-in page, trimming top bar height and layout under native frames (`linux-topbar-*`, `linux-mainview-bounds-layout`, `linux-backbar-bounds-layout`, `linux-signin-bounds-layout`, `97cd068`); subsequently removed the custom top bar, enabled auto-hiding the native menu bar, and injected a `Desktop settings` item into the Preferences menu (`32124b2`).
  - Wayland global shortcuts, full-screen sharing & Mini Chat fixes (`561e9f3`, `0718db6`, `c4c126e`, `039f6ee`): enabled `GlobalShortcutsPortalPreferredTrigger` in `linux.cjs` for GNOME Wayland registration; skipped `bounds`-based full-screen shortcut suppression under Wayland sessions to prevent tiling WMs from swallowing shortcuts and avoid synchronous AT-SPI stalls; added `--toggle` (`linux-second-instance-toggle` + `toggleMainWindow`) and `--toggle-minichat` (`linux-second-instance-toggle` + `linux-minichat-toggle-on-launch`); added Wayland full-screen sharing and window capture fallbacks; fixed Mini Chat UI freeze upon reopening; and made Mini Chat wait for non-proactive cookie exchange while refreshing an idle initial-state Mini Chat pill after background auth sync (`linux-minichat-wait-cookie-exchange`).
  - Persisted and restored main window and Mini Chat bounds across move, resize, hide-to-tray, show, and multi-monitor work-area clamping (`8bf691e`).
  - Added `en`/`zh_CN`/`zh_TW`/`ja`/`ko` localized strings for Linux custom Tasks, command sandbox, full filesystem access, CDP browser tools, script execution, and Antigravity MCP settings, patched into `src/_locales/*/messages.json` (`20eace9`, `66e7419`); `9245581` added localization and Settings toggle UI for **Back up files before editing** (`fileBackups`, off by default).
  - Upstream `1.25.1` adaptation (`e4bcea6`): emitted `PIPE_CONNECTED` from `linux.cjs` `start()`; updated `linux-settings-tasks-ui` to coexist with `#backup-alert-setting-item` / `FAILED_DRIVE_ROOT` errors and sync the frontend cache on sandbox policy toggles; upstream Speak to Window migrated to `S3_GRPC` (bundling `@grpc/grpc-js`) and removed `context_collector` (`native.rs` retains `getForegroundAppInfo` for X11 full-screen shortcut suppression); upstream added 13 backup and folder-prompt keys to `src/_locales/*/messages.json` (currently English fallback in upstream `zh_CN`/`zh_TW`).
  - Expanded desktop Settings into a full-window page layout (`linux-narrow-settings-layout`, retaining a 960px comfortable content max-width and horizontally scrollable navigation on narrow widths, `b4ebc50`); added a **Reload Gemini** action to the system tray menu (`reloadMainWindow`, preferring cache-bypassing reload on the main web contents and falling back to `RELOAD` on offline or unready views, `2d1678b`).
  - Upstream `1.25.4` adaptation (`f81c128`): Speak to Window added `stc_pcm_worklet.js`, error toast/retry UI, clipboard fallback on injection failure, 8 STC locale keys, and `ms-settings:sound` (mapped via `linux.cjs` `openSettings('sound')` to KDE/GNOME sound settings); Settings added `role="tab"`/`tabpanel`/`switch` ARIA attributes, arrow-key tab navigation, and dynamic Tasks tab removal (synced to `linux-settings-userscripts.js` and `linux-settings-tasks-ui`); adapted Mini Chat `minichat:anchor-changed`/`anchor-subscribe`, state-parameterized helper patches, and `preload.js` `gemini:account-switcher-available`.
  - Subsequent desktop and UX fixes (`acb218b`, `98ca85d`, `37b1442`, `363227c`, `e8235e1`, `c04ce2a`, `08a73b9`, `17a3a4f`, `4e286fb`, `349981e`, `db73f65`, `10403b6`):
    - Disabled the 4-hour automatic full-page reload on focus and show (`acb218b`); blur render throttling (`98ca85d`) was later removed (`08a73b9`) because hijacking `rAF` broke Angular `NgZone` and globally paused CSS animations froze foreground thinking dots and post-background responses (leaving Chromium native `backgroundThrottling` and preserving CUA emergency-stop shortcuts).
    - Added the in-app What's New & Linux Features guide overlay (`linux-whats-new.cjs`, `release-notes.json`, `whats_new/*`) with three tabs (What's New, Linux Features, Update History), jump-to-setting buttons, full release-tag tracking (including `pkgrel`), and kept Desktop settings in the bottom-left Settings menu (`37b1442`, `363227c`, `e8235e1`).
    - Added **Minimize to tray on close** (**Settings → General**, `#close-to-tray-setting-item`, enabled by default; emits `QUIT` when disabled so hidden Mini Chat and connector exit cleanly, `4e286fb`), and added `GEMINI_DESKTOP_EXEC` / non-FHS `gemini-desktop` autostart fallback (`c04ce2a`).
    - Updated `will-download` to ensure `~/Downloads` exists, sanitize and deduplicate filenames, and call `item.setSavePath()` synchronously after upstream unsafe-URL validation, showing desktop notifications on failure (`17a3a4f`).
    - Updated Speak to Window shortcuts to respect `speakToWindowEnabled` (`db73f65`), updated `native-a11y.rs` to skip non-editable focused nodes for non-password `EditableText` with a 2048-node / 500ms BFS cap (11 pure-Rust unit tests, `349981e`), and routed unfocused Wayland clipboard fallback through `arboard`'s `wayland-data-control` (`db73f65`).
    - Replaced per-poll `desktopCapturer` calls on Wayland with persistent ScreenCast Portal PipeWire stream reuse (`linux-capture.cjs` / `linux-capture.py`, `10403b6`), resolving Python via `GEMINI_SCREEN_CAPTURE_PYTHON` -> `/usr/bin/python3` -> `python3` and falling back to `desktopCapturer` when optional deps (`python-gobject`, `gst-plugin-pipewire`, etc.) are absent (without falling back on user cancellation).
- **Regression checks**:
  - Main window and Mini Chat accurately restore size and position within current display work areas after move/resize, hide-to-tray + restore, and full restart; reopening Mini Chat repeatedly does not freeze.
  - No leftover Windows pseudo window-control buttons in the top bar; top web controls, back bar, and sign-in view are unobstructed.
  - Global shortcuts, screen/window sharing, and `gemini-desktop --toggle` / `--toggle-minichat` work properly across Wayland desktops (KDE / GNOME / tiling WMs).
  - Full-window Settings layout does not clip or overlap in wide or narrow windows (`linux-narrow-settings-layout`), Tasks settings toggles (including the backup-failure alert toggle) render and stay in sync, switching between `en`, `zh_CN`, `zh_TW`, `ja`, and `ko` shows no missing keys or unintended English fallbacks for Linux custom settings, and tray **Reload Gemini** refreshes the main conversation page cleanly.

#### 3. XDG Directory Compliance & Unified Electron `userData`

- **Commits**: `fa0b0b4`, `e4bcea6`, `f81c128`
- **Key changes**:
  - Consolidated configuration and Electron `userData` into `${XDG_CONFIG_HOME:-~/.config}/gemini-desktop/` (with Electron data under `electron/` and automatic migration from legacy `~/.config/Gemini`).
  - Placed connected folders and task data (including task backups) under `XDG_DATA_HOME/gemini-desktop`, application and connector logs under `XDG_STATE_HOME/gemini-desktop`, and cloud skill caches under `XDG_CACHE_HOME/gemini-desktop`.
  - Aligned [`gemini-desktop-bin/gemini-desktop`](gemini-desktop-bin/gemini-desktop) wrapper script and `DEV_ISOLATED=1` environment variables in `scripts/build.sh`.
  - Adapted upstream `1.25.1`'s new `gemini:open-backup-folder` (`e4bcea6`): added `linux-backup-folder-root` and `linux.cjs` `dataDir()`/`tasksDir()` so backup directory validation checks `${XDG_DATA_HOME:-~/.local/share}/gemini-desktop/tasks` instead of upstream's hardcoded `~/.gemini/tasks`.
  - Adapted upstream `1.25.4` offline sign-out purge (`f81c128`): `linux-connector-state-dir` routes `pending_clear_accounts.json` and offline `connected_folders.json` purge to `${XDG_DATA_HOME:-~/.local/share}/gemini-desktop`, and `linux-connector-offline-purge` (`offlinePurgeAccount`) deletes only the cleared account's subdirectory under `tasks/` without touching other signed-in accounts.
- **Regression checks**:
  - `DEV_ISOLATED=1 make dev` stays strictly isolated under `.tmp/dev/home/` without reading or writing the host's real `~/.config/gemini-desktop` or other XDG directories.
  - Production runs write `logs/gemini.log`, `connector.log`, `mcp_config.json`, and `electron/` session/config files under standard XDG paths, migrate login state and connected folders cleanly from legacy directories, and allow `gemini:open-backup-folder` to open task backups under both standard XDG and `DEV_ISOLATED=1` while rejecting out-of-bounds paths.

#### 4. Native Browser OAuth Sign-In (`argoLib`) & Connector Auth Integration

- **Commits**: `7cb0da7`, `0186538`, `a7fc8f1`, `1dbed7a`, `4d8242e`, `e4bcea6`, `039f6ee`, `d34f88a`, `dc4857b`, `5044405`, `1c764af`
- **Key changes**:
  - Added [`gemini-desktop-bin/linux-auth.cjs`](gemini-desktop-bin/linux-auth.cjs) to emulate upstream's `argoLib` native auth module, implementing system browser OAuth callbacks and `scopedCredentialExchange` (paired with `linux-native-addon-argolib` and `linux-enable-native-signin-*` patches).
  - When native sign-in is active, the connector automatically reuses the signed-in account's OAuth credentials (`linux-connector-auth-init`/`signout`/`pick-auto-auth`) and hides the redundant standalone Tasks authorization row in Settings (`1dbed7a`).
  - Preserved the manual Tasks authorization entry in fallback mode and automatic migration of folders connected prior to authorization (`7cb0da7`).
  - Implemented proactive OAuth token refresh before expiration and on-demand refresh upon unauthorized responses, along with synchronized sign-out cleanup (`0186538`).
  - Separated background cookie refresh for signed-in sessions from interactive sign-in. Background refresh preserves the current Gemini page and leaves focus where it was, including when the main window is closed or hidden (`4d8242e`, `linux-silent-cookie-refresh-no-reload` and related patches); subsequently added `isProactiveCookieRefreshActive` tracking so Mini Chat waits for cookie exchange only during non-proactive auth and refreshes its idle pill after silent background cookie refresh (`039f6ee`, `linux-minichat-wait-cookie-exchange`); and added exponential-backoff retry for failed cookie exchanges (`notifyCookieExchangeFailed`) plus Electron `powerMonitor` `resume` wall-clock timer resync (`handlePowerResume`) across system sleep/wake (`dc4857b`).
  - Upstream `1.25.1` adaptation (`e4bcea6`): added `https://www.googleapis.com/auth/drive` scope to `linux-auth.cjs` and `linux.cjs`, and implemented missing-scope detection (`REQUIRED_UPSTREAM_SCOPES`) in `linux-auth.cjs` matching upstream so accounts upgraded from `1.24.6` without `drive` automatically transition to `SIGNIN_STATUS_NEEDS_BROWSER_OAUTH` on startup, account switch, or token refresh (skipped for custom `clientId` overrides); `d34f88a` removed `https://www.googleapis.com/auth/flexible-api` from `REQUIRED_UPSTREAM_SCOPES` (keeping it in `OAUTH_SCOPES_ARRAY`) because Google's token endpoint does not echo it back in `tokenResp.scope`, preventing forced re-login on every restart and token refresh. Upstream `gemini_native.node` also added internal C++ `ProxyResolverImpl` without adding JS-visible `argoLib` methods.
  - Allowed regional Google ccTLD domains during cookie exchange (`5044405`), and routed OAuth token, userinfo, and cookie refresh requests through a shared `fetchWithTimeout()` helper in `linux-auth.cjs` using `electron.net.fetch` (`credentials: 'omit'`) after `app.whenReady()` so desktop/Chromium proxies are honored (`1c764af`).
- **Regression checks**:
  - Initial sign-in opens the system browser for OAuth, establishes the application session, and persists across restarts.
  - Upgrading an existing `1.24.6` account (lacking `drive` scope) triggers browser re-authorization on startup or token refresh, while a `1.25.1` account with the 7 granted scopes (including `drive`, without `flexible-api`) stays signed in across restarts and token refreshes.
  - When native sign-in is active, the redundant standalone Tasks authorization row is hidden in Settings, and local Tasks start the connector using the same account token.
  - Switching or signing out clears both the session and connector credentials with no account crossover or leftover permissions; expired tokens or 401 responses refresh automatically without breaking device registration or the Notify stream.
  - Leave a conversation open, switch to another app, and trigger a background cookie refresh. Verify that the conversation page stays loaded and focus stays with the other app. Repeat with Gemini in the tray and confirm it stays there. Verify that initial sign-in, account switching, and signing in again after credential invalidation still complete.
  - Re-verify `argoLib` exported status enums/method signatures and OAuth scopes on every upstream update.

#### 5. Local Tasks Connector Core, gRPC Transport & P0 Security Hardening

- **Commits**: `718ce7d`, `7cb0da7`, `3d7c7e4`, `57615b8`, `cdd2db0`, `97de29e`, `782cbaa`, `561e9f3`, `8b50245`, `ffe8ba5`, `455cd27`, `e4bcea6`, `9245581`, `2180c38`, `1262d90`, `bce9c6b`, `f81c128`, `3cafd35`, `7269fe5`, `3f7aae6`, `c1c206e`, `b49400f`, `17cd33a`
- **Key changes**:
  - Implemented on-demand launching of the Go connector ([`gemini-desktop-bin/connector/`](gemini-desktop-bin/connector/)), Unix Socket IPC, and platform adaptation patches (`linux-connector-*`); hardened UDS shutdown and proactively notified the folder UI on initial connect (`8b50245`).
  - Fixed the `GeminiNotifyService` gRPC service path and added `HTTPS_PROXY`/`HTTP_PROXY`/`NO_PROXY` proxy support and standalone `connector.log` output (`3d7c7e4`).
  - Implemented P0 security hardening (`cdd2db0`, `782cbaa`): `bubblewrap` command sandbox namespace isolation with controlled fallback when `bwrap` is unavailable, symlink-escape-safe file reads/writes (`safeopen.go` / `view_file`), automatic pre-edit backups with retention pruning, `connector.log` rotation (`logrotate.go`), runtime health monitoring and environment recovery (`monitor.go`), and zombie child-process reaping.
  - Added Settings toggles for command sandboxing and full filesystem access (switching between restricted connected folders and reporting `CapabilityFullFSAccess = 497`, `97de29e`, `85f9308`), plus hot-reloading of sandbox policies and real-time capability sync (`SET_SANDBOX_POLICY` forwarding `browser_tools`/`browser_script_tools`, `561e9f3`).
  - Network monitoring ignores common virtual interfaces from containers and VMs, as well as link-local addresses. Network changes preserve healthy task streams and retry failed sessions. Waking from sleep still reconnects streams. Token refresh preserves established streams, a successful `ConnectAck` resets retry backoff, and HTTP/2 PING detects dead connections (`ffe8ba5`).
  - A new tool turn in the same conversation republishes `SET_SESSIONS` even when the session keys are unchanged. The connector clears session failure flags and immediately reconciles the required task streams (`455cd27`, `linux-turn-lifecycle-republish-on-start`).
  - Bounded the exit wait for commands whose descendants hold stdout or stderr pipes open. Command and Python tool waits respond to request cancellation, and command output truncation and protobuf string encoding handle invalid UTF-8. `GEMINI_CONNECTOR_TOOL_LOG` sets tool log detail, with an explicit `--tool_log_detail` taking precedence (`455cd27`).
  - Upstream `1.25.1` adaptation (`e4bcea6`): updated `native.rs` `open_current_user_named_pipe_fd` to accept an optional `expected_pid` and enforce `SO_PEERCRED` `cred.pid` pinning; implemented 24-hour backup retention and 14-day unused task cleanup, per-account persisted `alertOnBackupFailure` (default `true`; when `false`, backup failure logs `skipped` and lets edits proceed), `.owner` backup ownership tracking with `DropBackupOwners` on sign-out, `GET_BACKUP_INFO` (requiring real backup files before reporting `has_backups: true`), `SET_ALERT_ON_BACKUP_FAILURE`, `LIST_FOLDERS` `alert_on_backup_failure`/`account_key` fields, `MOUNT_FOLDER` `confirmed_path` and `/` root rejection (`FAILED_DRIVE_ROOT`), and snake_case tool names in `BACKUP_OUTCOME`; fixed a `Stream.stopCancel` data race in `grpc.go` and consolidated `linux-tasks-auth-fields` to a single match.
  - Added an opt-in pre-edit file backup master toggle (`9245581`): introduced `fileBackups` (default `false`, env override `GEMINI_ENABLE_FILE_BACKUPS`, forwarded to the connector via `SET_SANDBOX_POLICY` `file_backups`); when off, file edits skip backups and backup failure alerts do not trigger; when on, 24-hour backup retention and `alertOnBackupFailure` apply.
  - Adjacent-turn session preservation (`2180c38`, `1262d90`): added per-key removal grace, follow-up turn handoff, and `ConnectAck` retry for failed sessions so multi-turn tool calls avoid unnecessary stream teardowns.
  - Read-only tool batch parallelization (`bce9c6b`): concurrent dispatch for read-only tool batches in the connector to reduce multi-step latency.
  - Upstream `1.25.4` sign-out purge hardening (`f81c128`): updated `native.rs` `remove_tree_best_effort` to return `bool` using `symlink_metadata`; added `main.js` offline purge patches (`linux-connector-state-dir`, `linux-connector-ipc-ic`, `linux-connector-ipc-sg`, `linux-connector-pending-clears-read/write`, `linux-connector-offline-purge`); implemented Go connector `SessionManager.AbortAccountAndWait`, `FolderStore` `PendingPurge` / `RetryPendingPurges`, and per-account task directory cleanup on `ClearAccount` (clearing tokens and awaiting session abort before removing dirs, retaining `pendingPurge` for startup/periodic retry if removal fails).
  - Session lifecycle & cross-distro sandbox hardening (`3cafd35`, `7269fe5`, `3f7aae6`, `c1c206e`, `b49400f`, `17cd33a`): isolated per-key session generations to prevent phantom reconnects (`3cafd35`); kept connected tool sessions alive for 10 minutes across premature web `turn-complete` events with `inFlightTools` guards and `reopenFresh` (`7269fe5`); probed existing Unix sockets on startup and exited with code 64 on conflict (`3f7aae6`); skipped the 2s backoff and reconnected immediately when an established stream (>= 5s uptime) resets (`c1c206e`); added Fedora/RHEL `/etc/pki` and `/etc/crypto-policies` binds (`b49400f`) plus NixOS `/nix/store` read-only binds, `PATH` filtering, and `SSL_CERT_FILE`/`NIX_SSL_CERT_FILE` allowlisting (`17cd33a`).
- **Regression checks**:
  - Enabling local Tasks launches the connector on demand, and `openCurrentUserNamedPipeFd` accepts only same-UID, expected-PID connector sockets; `RegisterDevice`, heartbeats, and bidirectional streams work behind proxies, and `connector.log` rotates at expected size thresholds.
  - While a task runs, add or remove a container interface or trigger a background token refresh. Verify that healthy streams avoid spurious `Client stream disconnected` errors. Check that streams reconnect after network recovery or waking from sleep and can reopen for the next tool turn in the same conversation.
  - With restricted file access enabled, `list_dir`, `view_file`, `write_to_file`, `replace_file_content`, `multi_replace_file_content`, `find_by_name`, `grep_search`, `find_folders`, and `connect_folders` all reject out-of-bounds paths and symlink escapes; attempting to connect `/` returns `FAILED_DRIVE_ROOT` with a warning dialog, and connecting the home directory or an ancestor prompts for confirmation; enabling full filesystem access reports capability `497`.
  - With file backups left off by default, file edits create no backups; after enabling **Back up files before editing** (`fileBackups: true`), pre-edit backups are created with 24-hour retention and `.owner` tracking before overwriting/replacing files; `GET_BACKUP_INFO` returns `has_backups: false` for `.owner`-only directories; sign-out drops backup ownership markers; toggling **Alert when a backup fails** blocks or allows writes on backup failure as configured; command tools (`run_command`, `command_status`, `send_command_input`) obey sandbox policy and leave no zombie processes after completion or timeout.
  - Run a command that leaves a background child holding its output pipes open and verify that the tool returns promptly after the parent exits. Cancel a tool request and verify that its wait ends. With multibyte characters and invalid bytes in the output, verify that truncation and protobuf responses produce valid UTF-8 and the task stream continues.
  - On sign-out, verify active sessions for that account are aborted and awaited before purging only that account's `tasks/` directory and `.owner` markers (preserving other accounts), and that offline `pendingPurge` tombstones retry on the next connector startup or periodic sweep.

#### 6. Connector Extended Tools: Local MCP, `run_python`, CDP Browser Tools, Cloud Skills, Multimodal Attachments & Google Drive

- **Commits**: `57615b8`, `85f9308`, `1a53316`, `d1d44f5`, `9a8c430`, `def81f0`, `b3084fc`, `ddb9216`, `e4bcea6`, `bce9c6b`
- **Key changes**:
  - **Local MCP** (`57615b8`, `85f9308`, `def81f0`, `ddb9216`, `bce9c6b`): supports `list_mcp` / `list_mcp_servers` aliases and `execute_mcp`; migrated to the official `github.com/modelcontextprotocol/go-sdk v1.9.0` (supporting stdio, Streamable HTTP, and automatic Legacy SSE fallback, parallelizing server initialization/listing and keeping MCP clients warm across turns, uploading returned images/audio/resources via Scotty as `FunctionResponse.Attachments`); added a Settings toggle to read Antigravity's `~/.gemini/config/mcp_config.json`.
  - **Chat & tool multimodal attachments** (`ddb9216`): completed `UserQueryAttachment` / `AttachmentBlob` / `FileRawContents` protos; `view_file` / `read_file` support uploading images, PDFs, Office documents, and audio/video via Scotty (images > 4 MiB or > 4096px are automatically downsampled to JPEG); `write_to_file` supports downloading chat attachments to disk via `DownloadUri` (`https://contribution*.usercontent.google.com`).
  - **Python tool** (`1a53316`): implemented `run_python` and reported capability `471`, reusing `python3` and command sandbox settings.
  - **CDP browser tools** (`d1d44f5`, `9a8c430`): implemented 13 browser automation tools (`browser_list_pages`, `browser_new_page`, `browser_select_page`, `browser_navigate`, `browser_snapshot`, `browser_find`, `browser_scroll`, `browser_click`, `browser_fill`, `browser_fill_form`, `browser_wait_for`, `browser_handle_dialog`, `browser_evaluate_script`) corresponding to capabilities `569`/`570`; disabled by default, with Settings toggles for browser tools and script execution, probing local ports `9222`/`9223` or reading `GEMINI_BROWSER_CDP_URL` / `browser.json`.
  - **Cloud skills** (`b3084fc`): implemented `install_cloud_skill` and `package_and_upload_skill` (core capability `524`), caching skills in `${XDG_CACHE_HOME:-~/.cache}/gemini-desktop/` and mounting them read-only or on demand into the command/Python sandbox.
  - **Google Drive tools** (`e4bcea6`, new in upstream `1.25.1`): implemented `download_from_drive`, `export_from_drive` (7 formats: `csv`/`docx`/`html`/`pdf`/`pptx`/`txt`/`xlsx`), and `upload_to_drive` (28 upload MIME mappings and 12 Workspace-convertible extensions with `ConvertToWorkspaceFormat` fallback); enforces 100 MiB transfer caps, 240s timeout, strict same-origin redirect and upload session URL validation, account-scoped bearer tokens with single 401 refresh retry, `O_NOFOLLOW` + `/proc/self/fd` TOCTOU symlink guards (verifying destination before truncating), pre-overwrite backups on download, and `IgnoreSharedFolderWarning` confirmation for shared folders and Shared Drives.
- **Regression checks**:
  - stdio, Streamable HTTP, and Legacy SSE MCP servers enumerate and execute tools when configured or when the Antigravity toggle is on, and multimodal tool outputs reach the model as attachments.
  - `view_file` / `read_file` upload and attach images (including oversized image downsampling), PDFs, and Office documents without regressing plain text or non-multimodal binaries; `write_to_file` downloads chat attachments from valid `DownloadUri` URLs and rejects invalid domains/schemes.
  - `run_python` executes properly and respects the active command sandbox setting.
  - Browser tools remain disabled by default without reporting `569`/`570`; enabling the main toggle reports `569` while blocking `browser_evaluate_script`; enabling the script sub-toggle reports `570` and supports full page actions via Chrome (`9222`) or Cromite (`9223`).
  - Cloud skill installation and packaging/upload work end-to-end, and installed skill directories are readable inside the command/Python sandbox.
  - Google Drive download, export, and upload work end-to-end: reject invalid file IDs, cross-origin redirects, out-of-bounds destinations, and symlink escapes without truncating unauthorized files; require confirmation before uploading to shared folders; and retry once after an account-scoped 401 token refresh.

#### 7. Development Debugging, Multi-Distro Packaging & CI/CD Releases

- **Commits**: `2f1b6a7`, `1239243`, `0d0f429`, `782cbaa`, `b3f959f`, `6c85a07`, `979d808`, `859a47c`, `fa6e7ef`, `afe83a5`, `fb0b83b`, `7db17b3`, `f2777ea`, `d0d6d5a`, `ddb9216`, `042f694`, `c5a3044`, `aa819cf`, `21fb820`, `c09e68d`, `88d35e4`, `a5f8444`, `f4f675d`, `672fa8c`, `e4bcea6`, `966b3d7`, `45b6873`, `e8b13b5`, `70f1c34`, `b4e5402`, `f393f09`, `e49b4b5`, `abecbdc`, `1df0fde`, `3f4c243`, `f81c128`, `76ab17b`, `d68db96`, `37b1442`, `e8235e1`, `10403b6`, `53c8e4a`
- **Key changes**:
  - Added [`Makefile`](Makefile), [`scripts/build.sh`](scripts/build.sh), [`scripts/release.sh`](scripts/release.sh), and [`.github/workflows/release.yml`](.github/workflows/release.yml) to unify testing, local dev debugging, multi-distro packaging (`.pkg.tar.zst`, `.deb`, `.rpm`, `.AppImage`), and AUR / GitHub Release publishing (`1.25.1` released through `v1.25.1-7`, baseline upgraded to `1.25.4`); `PKGBUILD`, `scripts/aur.sh`, and `scripts/build.sh` support pre-fetching Go modules into `GOMODCACHE` for offline packaging tests (`ddb9216`, `70f1c34`).
  - Automated CI publishing for all three AUR packages (`gemini-desktop-linux`, `-bin`, `-git`) with unofficial notices in package descriptions (`fb0b83b`, `7db17b3`), ignored `makepkg` build artifacts under `gemini-desktop-bin` in `.gitignore` (`f2777ea`), warmed Go and Rust release caches on `main` (`45b6873`), and built handwritten test tags directly from checked-out sources (`e8b13b5`).
  - Updated `make dev` to invoke the real `/usr/lib/electron44/electron` binary directly, bypassing the Arch wrapper that strips debug flags (`1239243`), and cached the patched `app` bundle across incremental dev launches (`70f1c34`); batched `ast-grep scan` execution in `prepare.cjs` and lowered `.deb` compression in `build.sh` to speed up builds (`b4e5402`).
  - Installed Arch `PKGBUILD` build dependencies and disabled debug split packages in the CI workflow (`0d0f429`), and enabled container `--init` reaping to prevent test hangs from orphaned/zombie grandchild processes (`782cbaa`).
  - Updated package metadata, the desktop entry, and both READMEs to describe the project as an unofficial Linux port of the official Google Gemini desktop app (`aa819cf`, `21fb820`, `c09e68d`).
  - Added [`scripts/check_upstream.py`](scripts/check_upstream.py) and `make check-upstream` to report Windows (`prod`/`teamfood`/`dogfood`/`dev` on `x64`/`arm64`) and macOS (`prod`/`teamfood`/`dogfood` on `arm64`) upstream version comparisons, with a nonzero exit status if any query fails (`88d35e4`, `a5f8444`, `f4f675d`, `672fa8c`).
  - Added `DEV_TOOL_LOG` and live log tailing in `make dev` (`76ab17b`) and deferred `will-quit` re-entry while awaiting exit (`d68db96`); added `scripts/render_release_notes.py` to render bilingual GitHub Release notes from `release-notes.json` (`37b1442`, `e8235e1`); fixed local `cmd_arch` `tar` omitting `userscripts` and wired `linux-capture.*` and `linux-core.test.cjs` into packaging and `make test` (`10403b6`, `53c8e4a`).
- **Regression checks**:
  - `make test` passes completely in both local and containerized environments.
  - Incremental cached `make dev` launches cleanly with `--remote-debugging-port=9224` ready for CDP debugging connections, and batched `ast-grep` scanning matches per-file rule outputs.
  - Run `uv run python -m unittest discover -s scripts -p test_check_upstream.py` to verify output and exit status for newer, equal, and older upstream versions and failed queries.
  - Verify that `PKGBUILD`, `.SRCINFO`, and both English and Chinese desktop entry descriptions identify the app as an unofficial Linux port.
  - For an upstream upgrade, verify that `make bump PKGVER=... CRX_URL=...` updates `PKGBUILD` and `.SRCINFO` and creates a version tag. Then run `make build` to verify that all four package formats build.

#### 8. Built-in & Custom Userscripts, Developer Tools Menus & Local CDP Debugging

- **Commits**: `f87eb77`, `5676e02`, `e5d8101`, `9f9a63c`, `ca67a15`, `8f1e6a8`, `f371e85`, `a93b7cd`, `cbd7cc0`, `998e6d9`, `2263afb`, `afa3bdc`, `e2f5bc5`, `0763c4c`, `64af075`, `b4ebc50`, `f81c128`, `98ca85d`, `4591539`, `6c7c389`, `bd7c5d0`, `fe8a818`, `f853483`, `32f6bae`
- **Key changes**:
  - **Script injection & decoupled controls**: Added [`gemini-desktop-bin/linux-userscripts.cjs`](gemini-desktop-bin/linux-userscripts.cjs) and [`gemini-desktop-bin/linux-settings-userscripts.js`](gemini-desktop-bin/linux-settings-userscripts.js) to inject enabled scripts strictly into `https://gemini.google.com/` (`main` and `minichat` surfaces); placed **Built-in scripts** at the top of **Settings → Scripts** with independent toggles (shipping [`userscripts/wide-chat.js`](userscripts/wide-chat.js), [`userscripts/export-chat.js`](userscripts/export-chat.js), and [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js), all disabled by default, with `@name:<lang>`/`@description:<lang>` localization headers and runtime `geminiUserscript.locale`/`t()`, synced with `1.25.4` `role="tab"`/`tabpanel`/`switch` ARIA attributes), while scoping the master toggle and `fs.watch` (300ms debounce) auto-reload below it strictly to custom scripts in `~/.config/gemini-desktop/userscripts/*.js` (`f87eb77`, `9f9a63c`, `ca67a15`, `f371e85`, `f81c128`).
  - **Additional built-in scripts**: Added [`userscripts/export-chat.js`](userscripts/export-chat.js) (mounted in the conversation menu with a redesigned export modal supporting Markdown/JSON/plain-text export, `spark-thinking-steps` extraction, and JSON `includeMeta` handling; `a93b7cd`, `998e6d9`, `e2f5bc5`) and [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js) (policy-based action auto-approval with an inline main-window toggle next to the share-screen button, Gemini `body-m` typography, and Lumi-style popover styling; `cbd7cc0`, `2263afb`, `afa3bdc`, `0763c4c`).
  - **Modal code viewer, list presentation & file management**: Clicking `View` opens a full modal code viewer with line numbers, line/size metadata, a Word Wrap toggle, `Copy code`, `Open` (custom scripts only), and `Esc`/backdrop dismiss; clarified script button placement and enabled wrapped list descriptions alongside larger list and viewer bounds matching the full-window Settings view; custom scripts support opening the scripts folder and two-step delete confirmation, while built-in scripts are read-only and syntax-checked/bundled during packaging (`9f9a63c`, `ca67a15`, `f371e85`, `64af075`, `b4ebc50`).
  - **Three-layer safety & recovery**: Added Safe Mode startup (`--safe-mode`, `--disable-userscripts`, or `GEMINI_DISABLE_USERSCRIPTS=1`) to pause all built-in and custom scripts for the session with a top Settings banner; added one-click **Disable all scripts** in the Settings header, guard banner, and system tray menu (shown when any script is enabled); and added `render-process-gone` crash protection (ignoring `clean-exit`) that pauses all session scripts and surfaces resume/disable-all actions if a page crashes after script injection (`f371e85`).
  - **Developer Tools menus & random-port local CDP**: Added `Inspect Element` and `Open DevTools` actions across the tray menu, main/child page context menus, and Mini Chat context menu (`5676e02`, `e5d8101`), all gated live by the **Show developer tools menu** (`showDevToolsMenu` / `GEMINI_SHOW_DEVTOOLS`, default off) master toggle; added **Enable local CDP debugging (random port)** (`cdpEnabled` / `GEMINI_ENABLE_CDP`, configuring `--remote-debugging-port=0` and `--remote-debugging-address=127.0.0.1` via `linux-cdp-configure` and reading `DevToolsActivePort` for the copyable endpoint), with distinct enable/disable restart warnings and a CLI `--remote-debugging-port` override notice (`ca67a15`, `8f1e6a8`).
  - **Subsequent built-in scripts & hardening** (`98ca85d`, `4591539`, `6c7c389`, `bd7c5d0`, `fe8a818`, `f853483`, `32f6bae`): reduced DOM observation/reflow overhead across userscripts (`98ca85d`); added `@run-at document-start` early injection (`6c7c389`); expanded built-in scripts to 7 by adding [`userscripts/default-tasks-mode.js`](userscripts/default-tasks-mode.js) (`4591539`), [`userscripts/task-thinking-level.js`](userscripts/task-thinking-level.js) (`6c7c389`), [`userscripts/continue-in-new-task.js`](userscripts/continue-in-new-task.js) (`fe8a818`, `f853483`), and [`userscripts/focus-input-after-voice.js`](userscripts/focus-input-after-voice.js) (`32f6bae`, with typing zero-reflow guards, SPA switch focus guard, menu exclusions, and Quill caret placement); auto-loaded full history via `chat-history`'s `infinite-scroller` in [`userscripts/export-chat.js`](userscripts/export-chat.js) (`fe8a818`, `f853483`); and guarded [`userscripts/auto-allow-actions.js`](userscripts/auto-allow-actions.js) against auto-clicking `remote computer` / cloud sandbox prompts (`bd7c5d0`).
- **Regression checks**:
  - Scripts inject only into `https://gemini.google.com/` (never internal Settings/overlay views or third-party origins); toggling off custom userscripts leaves enabled built-in scripts active; all 8 built-in scripts start disabled, mount/execute properly when enabled, and clean up completely on disable/reload.
  - Editing custom scripts with auto-reload enabled invokes prior `onCleanup` callbacks before re-injection; opening the modal code viewer displays line numbers, toggles word wrap, copies source cleanly, and closes on `Esc` without closing Settings.
  - Safe Mode flags/env (`--safe-mode`, `--disable-userscripts`, `GEMINI_DISABLE_USERSCRIPTS=1`) pause all built-in and custom scripts; non-`clean-exit` `render-process-gone` events pause execution until resumed or disabled; **Disable all scripts** disables both custom and built-in scripts across Settings and the tray.
  - **Show developer tools menu** toggles tray and main/Mini Chat context-menu DevTools items immediately without breaking Mini Chat auto-hide on menu popup; local CDP displays accurate enable/disable restart notices and CLI override warnings; all 32 unit tests in [`gemini-desktop-bin/linux-userscripts.test.cjs`](gemini-desktop-bin/linux-userscripts.test.cjs) pass.

#### 9. Linux Computer Control (Computer Use)

- **Commits**: `5979fa6`, `654a113`, `a41372d`, `f83f27f`
- **Key changes**:
  - Implemented pure-Go (`CGO_ENABLED=0`) Linux X11 and Wayland (`wlr` / `xdg-desktop-portal` / `PipeWire`) screenshots, mouse/keyboard input, hotkeys, and window focusing/listing under `gemini-desktop-bin/connector/internal/cua/` (`CapabilityComputerUse = 492`, disabled by default).
  - Added focusing existing windows, self-PID filtering, live toggle notifications, X11/Wayland bounds/policy/matching/lifecycle hardening, tray **Stop computer control** plus temporary global `Ctrl+Shift+Esc` emergency stop (`GEMINI_CUA_STOP_SHORTCUT=none` to disable), and `CUA_STOP` IPC test synchronization.
- **Regression checks**:
  - When disabled, capability `492` is not reported and `Ctrl+Shift+Esc` is not registered; when active, tray stop and the shortcut abort cleanly and unregister afterward; Go `internal/cua` and `internal/ipc` race tests pass.

#### 10. Upstream `1.28.7-4` – `1.31.1-1`, `aarch64` Builds & Connector/Wayland Hardening

- **Commits**: `69f72a6`, `c3f98af`, `41f70b7`, `133455f`, `e5e94aa`, `b098cf8`, `18bc260`, `45f3bb7`, `da1b75f`, `906f138`, `0d13e34`, `a2229db`, `fba5fbb`
- **Key changes**:
  - **Multi-arch packaging & proxy sync** (`c3f98af`, `41f70b7`, `133455f`, `da1b75f`): parameterized `scripts/build.sh` and added a native `aarch64` matrix to GitHub Actions; resolved CLI, GNOME `gsettings`, and KDE `kioslaverc` proxy settings synchronously before spawning `gemini-connector` to eliminate startup races.
  - **Wayland & What's New fixes** (`69f72a6`, `e5e94aa`, `45f3bb7`): omitted `persist_mode` and `restore_token` from `ScreenCast.SelectSources` on combined RemoteDesktop sessions; defaulted `readState()` path so What's New only auto-opens after updates; guarded main view and What's New `webContents.focus()` when unfocused to fix KDE Wayland `demandsAttention`.
  - **Upstream `1.30.5` deep adaptation & connection stability** (`b098cf8`, `18bc260`, `906f138`): implemented pure-Go AT-SPI2 / SoM (`read_screen`/`read_som`/`click_element`), `type` pixel settling, Wayland MiniChat `plain` shape, and narrow Settings fixes; tuned `RegisterDevice` heartbeat to 240s, HTTP/2 idle timeout to 5m, and ping interval to 310s to eliminate `too_many_pings` disconnects and keep connections warm.
  - **Built-in script & upstream `1.31.1` release** (`0d13e34`, `a2229db`, `fba5fbb`): added the 8th built-in script [`userscripts/wrap-code-blocks.js`](userscripts/wrap-code-blocks.js) (`@target all`); upgraded to upstream Windows Teamfood `1.31.1`, updated all 107 `ast-grep` patches, preserved compatibility with `ENABLE_LIVE_CUA`, dynamic `extraArgs`, and `LIVE_CUA_EVENT`, aligned `gemini-connector` with `LIVE_CUA_CONFIRM` / `LIVE_CUA_POINTER_READY` IPC commands, and released `v1.31.1-1`.
- **Regression checks**:
  - Under `1.31.1`, all 107 patches match accurately and `make test` plus `DEV_PREPARE_ONLY=1 make dev` pass; `wrap-code-blocks.js` wraps Markdown/plain-text code blocks by default while preserving per-block manual toggles across both main and Mini Chat windows.
  - In a signed-in desktop session, `gemini-connector` completes UDS handshake, proxy resolution, and `RegisterDevice` without `too_many_pings` disconnects, and Alt+Tab/Meta+Tab on KDE Wayland does not trigger `demandsAttention`.
  - GitHub Actions `x86_64` / `aarch64` build matrix and AUR sync succeed.

</details>

### Commit Index

<details>
<summary>Expand full commit log (chronological)</summary>

> Commit range: `75953f2..fba5fbb` (177 commits; table tracks major feature and release milestones)

| Commit | Date | Area | Summary |
| --- | --- | --- | --- |
| `a654d12` | 2026-11-28 | Desktop Layout / Protocol / AppImage | Add self-contained AppImage packaging, fix Linux top bar overlap, and align notify protos |
| `718ce7d` | 2026-12-01 | 1.24.6 Port | Port `gemini-desktop-bin` from Windows Teamfood `1.24.6` with connector integration and titlebar fixes |
| `7cb0da7` | 2026-12-02 | Connector / Tasks Auth | Launch connector on demand, add Tasks auth UI in Settings, and migrate pre-auth connected folders |
| `3d7c7e4` | 2026-12-02 | Connector / gRPC | Fix `GeminiNotifyService` gRPC path, add proxy env var support and `connector.log` |
| `a1bbb35` | 2026-12-02 | Docs | Document Windows `1.24.6` Arch Linux port and end-to-end verification results |
| `8b13a1b` | 2026-12-02 | Maintenance | Clean up code |
| `4aff1c3` | 2026-12-02 | Docs | Add root `README.md` |
| `57615b8` | 2026-12-02 | Connector / MCP | Remove connector source symlink and support `list_mcp` tool name alias |
| `f4dd74d` | 2026-12-02 | Packaging | Point `PKGBUILD` source to GitHub `gemini-desktop-linux` |
| `cdd2db0` | 2026-12-02 | Connector Security | P0 hardening: `bwrap` isolation, safe `view_file` open, log rotation, monitoring, and env recovery |
| `b3f959f` | 2026-12-02 | Release | Bump version to `1.24.6-2` (with P0 connector hardening) |
| `97de29e` | 2026-12-02 | Tasks Settings | Add user-configurable command sandbox and file tool access scope toggles |
| `6c85a07` | 2026-12-02 | Release | Bump version to `1.24.6-3` (with sandbox toggles) |
| `e477cfd` | 2026-12-02 | Docs | Add `gemini-desktop-linux` AUR publishing guide |
| `8299672` | 2026-12-02 | Maintenance | Untrack `agy-gemini` directory |
| `20eace9` | 2026-12-02 | Localization | Add multi-language localization strings for Linux custom Tasks settings |
| `979d808` | 2026-12-02 | Release | Bump version to `1.24.6-4` (with localized settings strings) |
| `849e0e4` | 2026-12-02 | Maintenance | Untrack `docs` directory |
| `a9196df` | 2026-12-02 | Maintenance | Remove redundant legacy `gemini-desktop-bin/README.md` |
| `85f9308` | 2026-12-02 | Connector / MCP / FS | Add local stdio MCP bridge and align full filesystem capability `497` |
| `2f1b6a7` | 2026-12-02 | Build / CI | Add `Makefile`, multi-distro packaging scripts, and GitHub Release workflow |
| `1a53316` | 2026-12-02 | Connector / Python | Implement `run_python` tool and capability `471` |
| `1239243` | 2026-12-02 | Dev Script | Bypass Arch `electron44` wrapper so `make dev` debug flags take effect |
| `0186538` | 2026-12-02 | Connector / Auth | Implement proactive and on-demand automatic refresh for expired OAuth tokens |
| `859a47c` | 2026-12-02 | Release | Bump release to `v1.24.6-5` |
| `d1d44f5` | 2026-12-02 | Connector / Browser | Implement 13 CDP browser tools and capabilities `569`/`570` |
| `9a8c430` | 2026-12-02 | Tasks Settings | Add default-off CDP browser tools toggle and script execution sub-toggle in Settings |
| `222ee45` | 2026-12-02 | Docs | Update Linux desktop features and multi-distro installation instructions |
| `8be80af` | 2026-12-02 | Docs | Add documentation for Tasks browser control settings |
| `def81f0` | 2026-12-02 | Connector / MCP | Add Antigravity MCP config toggle and Streamable HTTP transport support |
| `0d0f429` | 2026-12-02 | CI | Install `PKGBUILD` dependencies and disable debug split package in `build-arch` |
| `66e7419` | 2026-12-02 | Localization | Export browser tool settings message keys for multi-language localization |
| `782cbaa` | 2026-12-02 | CI / Tests | Enable container init reaper and handle zombie grandchild processes in tests |
| `8bf691e` | 2026-12-02 | Desktop Window | Persist and restore main window and Mini Chat bounds on move/resize and show |
| `fa6e7ef` | 2026-12-02 | Release | Bump release to `v1.24.6-6` |
| `b3084fc` | 2026-12-02 | Connector / Skills | Implement `install_cloud_skill` and `package_and_upload_skill` (capability `524`) |
| `fa0b0b4` | 2026-12-02 | XDG Config Unification | Consolidate config and Electron `userData` under XDG `gemini-desktop` directories |
| `a7fc8f1` | 2026-12-02 | Native Sign-In | Add `linux-auth.cjs` implementing native browser OAuth sign-in (`argoLib`) |
| `1dbed7a` | 2026-12-02 | Settings UI | Hide redundant standalone Tasks authorization row when native sign-in is active |
| `97cd068` | 2026-12-02 | Top Bar Styling | Streamline top bar styling and layout under native window frames |
| `7ff3ae8` | 2026-12-02 | Docs | Compile change history and upstream regression checklist since `75953f2` |
| `32124b2` | 2026-12-02 | Desktop Layout / Menu | Remove custom top bar, auto-hide native menu bar, and add Desktop settings item in Preferences menu |
| `afe83a5` | 2026-12-02 | Release | Bump release to `v1.24.6-7` |
| `fb0b83b` | 2026-12-02 | CI / AUR | Automate publishing of source, bin, and git AUR packages |
| `7db17b3` | 2026-12-02 | AUR | Mark package descriptions as unofficial |
| `f2777ea` | 2026-12-02 | Maintenance | Ignore `makepkg` build artifacts under `gemini-desktop-bin` in `.gitignore` |
| `561e9f3` | 2026-12-02 | Tasks / Wayland Shortcuts | Hot-reload sandbox policy and sync capabilities; fix Wayland global shortcuts (`GlobalShortcutsPortalPreferredTrigger`, skip `bounds` full-screen suppression on Wayland) and add `--toggle` |
| `d0d6d5a` | 2026-12-02 | Release | Bump release to `v1.24.6-8` |
| `b9f7e16` | 2026-12-02 | Docs | Document Wayland shortcut fixes and collapse change history section |
| `5c453ce` | 2026-12-02 | Docs | Add commit range marker inside collapsed sections |
| `8b50245` | 2026-12-02 | Connector / IPC | Harden UDS shutdown flow and notify folder UI on initial connect |
| `0718db6` | 2026-12-02 | Wayland / Mini Chat | Support Wayland full-screen sharing and fix Mini Chat UI freeze on reopen |
| `ddb9216` | 2026-12-02 | Connector / MCP / Attachments | Migrate MCP client to official Go SDK v1.9.0 and support full chat/tool attachments |
| `9ff3e2a` | 2026-12-02 | Docs | Record Wayland, Unix socket, MCP SDK, and attachment changes |
| `042f694` | 2026-12-02 | Release | Bump release to `v1.24.6-9` |
| `957067a` | 2026-12-02 | Docs | Add the English README |
| `4d8242e` | 2026-12-03 | Auth / Desktop | Preserve focus and the current page during background cookie refresh |
| `ffe8ba5` | 2026-12-03 | Connector / gRPC | Prevent spurious task stream disconnects during network changes and token refresh |
| `455cd27` | 2026-12-03 | Tasks / Commands / Protocol | Fix task streams for follow-up turns, child process pipe waits, and UTF-8 encoding |
| `c5a3044` | 2026-12-03 | Release | Bump release to `v1.24.6-10` |
| `aa819cf` | 2026-12-03 | Packaging | Identify the app as an unofficial Linux port in package metadata and the desktop entry |
| `21fb820` | 2026-12-03 | Release | Bump release to `v1.24.6-11` |
| `c09e68d` | 2026-12-03 | Docs | Clarify in both READMEs that this is a Linux port of the Gemini desktop app |
| `88d35e4` | 2026-12-03 | Upstream Version Check | Add Windows Teamfood and Dogfood version queries and tests |
| `a5f8444` | 2026-12-03 | Dev Scripts | Add `make check-upstream` |
| `7fb8402` | 2026-12-03 | Docs | Refresh upstream regression checklist and change history |
| `f4f675d` | 2026-12-03 | Upstream Version Check | Check macOS upstream alongside Windows |
| `672fa8c` | 2026-12-03 | Upstream Version Check | Include Windows Prod and Dev upstream channels |
| `e4bcea6` | 2026-12-03 | 1.25.1 Upgrade | Upgrade to upstream `1.25.1` (Google Drive tools, 24h backups & alert control, drive-root rejection, `drive` scope re-auth, 82 patches & `SO_PEERCRED` PID check) |
| `c39e322` | 2026-12-03 | Docs | Update READMEs for upstream `1.25.1` changes |
| `c4c126e` | 2026-12-03 | Desktop Window / Mini Chat | Support toggling Mini Chat from the command line via `--toggle-minichat` |
| `039f6ee` | 2026-12-03 | Mini Chat / Auth | Wait for cookie exchange on non-proactive auth and refresh the idle Mini Chat pill after auth sync |
| `6651059` | 2026-12-03 | Docs | Update READMEs for MiniChat CLI toggle and auth sync |
| `9245581` | 2026-12-03 | Tasks Settings / Connector | Add opt-in pre-edit file backup master toggle (off by default; `fileBackups` / `GEMINI_ENABLE_FILE_BACKUPS`) |
| `d34f88a` | 2026-12-03 | Auth | Exclude `flexible-api` meta-scope from `REQUIRED_UPSTREAM_SCOPES` to stop restart re-login loop |
| `ce80a12` | 2026-12-03 | Docs | Update READMEs for file backup toggle and OAuth scope fix |
| `dc4857b` | 2026-12-03 | Auth | Retry failed cookie exchange with backoff and re-sync timers on system resume |
| `fc245d7` | 2026-12-03 | Docs | Update READMEs for auth resume and cookie retry hardening |
| `966b3d7` | 2026-12-03 | Release | Bump release to `v1.25.1-2` (fix OAuth scope loop, Mini Chat auth sync, and wake/retry refresh) |
| `f87eb77` | 2026-12-03 | Userscripts | Add opt-in custom userscripts injection and initial Settings controls |
| `45b6873` | 2026-12-03 | CI | Warm Go and Rust release caches on `main` |
| `e8b13b5` | 2026-12-03 | CI | Build handwritten test tags from the checked-out sources |
| `5676e02` | 2026-12-03 | System Tray | Add Open DevTools item to Linux tray menu |
| `e5d8101` | 2026-12-03 | Context Menu | Add Inspect Element and Open DevTools items |
| `70f1c34` | 2026-12-03 | Dev / Build | Cache patched `make dev` app bundle and fix offline Go dep check |
| `9f9a63c` | 2026-12-03 | Scripts Settings | Add dedicated Scripts tab, live status, code preview, and auto-reload |
| `b4e5402` | 2026-12-03 | Build Perf | Batch `ast-grep` patches and lower `.deb` compression |
| `ca67a15` | 2026-12-03 | Scripts / DevTools / CDP | Add bundled scripts (`wide-chat.js`), script i18n, DevTools menu toggle, Mini Chat context menu, and random-port local CDP |
| `8f1e6a8` | 2026-12-03 | Scripts Settings / CDP | Clarify CDP restart and CLI override notices in Settings |
| `f371e85` | 2026-12-03 | Scripts / Safety | Move built-in scripts to top independently, add modal code viewer, safe mode, crash guard, and emergency disable-all |
| `ea67126` | 2026-12-03 | Docs | Update READMEs for userscripts, DevTools/CDP controls, and build improvements |
| `f393f09` | 2026-12-03 | Release | Bump release to `v1.25.1-3` (built-in & custom userscripts, DevTools/CDP controls, and script safety) |
| `a93b7cd` | 2026-12-03 | Built-in Scripts | Add built-in conversation export script (`export-chat.js`) |
| `cbd7cc0` | 2026-12-03 | Built-in Scripts | Add built-in auto-allow actions script (`auto-allow-actions.js`) |
| `998e6d9` | 2026-12-04 | Built-in Scripts | Extract `spark-thinking-steps` and honor `includeMeta` in JSON export |
| `2263afb` | 2026-12-04 | Built-in Scripts | Mount auto-allow toggle inline beside the main window share-screen button |
| `afa3bdc` | 2026-12-04 | Built-in Scripts | Align auto-allow toggle typography with Gemini `body-m` scale |
| `e2f5bc5` | 2026-12-04 | Built-in Scripts | Move conversation export trigger to conversation menu and redesign export modal |
| `0763c4c` | 2026-12-04 | Built-in Scripts | Polish auto-allow popover styling to match Gemini Lumi menu |
| `64af075` | 2026-12-04 | Scripts Settings | Clarify script button locations, wrap list descriptions, and add viewer word-wrap toggle |
| `e49b4b5` | 2026-12-04 | Release | Bump release to `v1.25.1-4` |
| `b4ebc50` | 2026-12-04 | Settings UI | Expand desktop settings to full-window page layout and enlarge script list and viewer bounds |
| `2d1678b` | 2026-12-04 | System Tray | Add Reload Gemini action to the system tray menu |
| `4920062` | 2026-12-04 | Docs | Update READMEs for built-in userscripts, full-window settings, and tray reload |
| `abecbdc` | 2026-12-04 | Release | Bump release to `v1.25.1-5` (full-window settings layout, tray reload, and docs) |
| `2180c38` | 2026-12-04 | Tasks / Connector | Preserve connector sessions across adjacent turns |
| `1262d90` | 2026-12-04 | Tasks / Connector | Add per-key grace, follow-up handoff, and `ConnectAck` retry for failed sessions |
| `1df0fde` | 2026-12-04 | Release | Bump release to `v1.25.1-6` (preserve connector sessions and `ConnectAck` retry) |
| `bce9c6b` | 2026-12-04 | Tasks / Perf | Parallelize MCP listing and read-only tool batches, and keep MCP clients warm across turns |
| `3f4c243` | 2026-12-04 | Release | Bump release to `v1.25.1-7` (parallel MCP listing/read-only batches and warm clients) |
| `f81c128` | 2026-12-07 | 1.25.4 Upgrade | Upgrade to upstream `1.25.4` (offline sign-out purge, Go session abort & `pendingPurge` retry, STC sound settings, Settings ARIA, and 94 patches) |
| `b553bcc` | 2026-12-07 | Docs | Update READMEs for upstream `1.25.4` and Tasks changes |
| `acb218b` | 2026-12-07 | Window | Disable 4-hour automatic full-page reload on focus and show |
| `f6998dc` | 2026-12-07 | Release | Bump release to `v1.25.4-2` (disable 4-hour automatic full-page reload) |
| `333e5cc` | 2026-12-07 | 1.25.5 Upgrade | Upgrade to upstream `1.25.5` |
| `98ca85d` | 2026-12-07 | Perf | Reduce CPU and GPU usage across userscripts and unfocused windows |
| `29e81bb` | 2026-12-07 | Release | Bump release to `v1.25.5-2` (userscripts and unfocused window perf) |
| `76ab17b` | 2026-12-07 | Dev Script | Add connector tool-log and live log tailing to `make dev` |
| `5044405` | 2026-12-08 | Auth | Allow regional Google ccTLD domains during cookie exchange |
| `e0a609d` | 2026-12-08 | 1.26.0 Upgrade | Upgrade to upstream `1.26.0` |
| `3cafd35` | 2026-12-08 | Connector | Isolate per-key session generation to prevent phantom reconnects |
| `c1e27dd` | 2026-12-08 | Packaging | Align upstream teamfood baseline to `1.25.6` |
| `4b21d06` | 2026-12-11 | 1.27.2 Upgrade | Upgrade to upstream `1.27.2` |
| `1f83647` | 2026-12-16 | 1.27.8 Upgrade | Upgrade to upstream `1.27.8` |
| `d68db96` | 2026-12-16 | Dev Script | Defer `will-quit` re-entry and wait for app exit in `make dev` |
| `4591539` | 2026-12-16 | Built-in Scripts | Add built-in `default-tasks-mode.js` script for main and Mini Chat |
| `7269fe5` | 2026-12-23 | Connector | Keep connected sessions alive after premature web `turn-complete` (10m grace & in-flight guards) |
| `3f7aae6` | 2026-12-23 | 1.28.7 Upgrade | Upgrade to upstream `1.28.7` (window capture permission, Mini Chat splash/eviction, UDS conflict exit 64) |
| `5979fa6` | 2026-12-23 | Computer Use | Implement pure-Go X11/Wayland Linux Computer Use (capability `492`) |
| `654a113` | 2026-12-23 | Computer Use | Focus existing windows, filter self PIDs, notify live toggle, and pause blur throttle during CUA |
| `a41372d` | 2026-12-23 | Computer Use | Harden X11/Wayland bounds, policies, matching, keys, and lifecycle |
| `f83f27f` | 2026-12-23 | Tests | Synchronize fire-and-forget `CUA_STOP` before checking callback count |
| `37b1442` | 2026-12-23 | In-App Guide / Release | Add What's New & Linux Features guide overlay and automated bilingual Release notes |
| `6c7c389` | 2026-12-23 | Built-in Scripts | Add `@run-at document-start` support and built-in `task-thinking-level.js` script |
| `363227c` | 2026-12-23 | UI | Restore Desktop settings menu item in bottom-left menu and refine What's New tabs |
| `bd7c5d0` | 2026-12-23 | Built-in Scripts | Skip auto-allowing remote computer / cloud sandbox prompts in `auto-allow-actions.js` |
| `fe8a818` | 2026-12-23 | Built-in Scripts | Auto-load full history on export and add `continue-in-new-task.js` |
| `f853483` | 2026-12-23 | Built-in Scripts | Target `chat-history` `infinite-scroller` when loading full history |
| `e8235e1` | 2026-12-24 | Release Prep | Prepare `v1.28.7-2` notes, docs, and full release-tag tracking |
| `e9f1e1a` | 2026-12-24 | Release | Bump release to `v1.28.7-2` |
| `c1c206e` | 2026-12-24 | Connector | Reconnect immediately on established stream reset (PR #12) |
| `b49400f` | 2026-12-24 | Sandbox | Bind Fedora/RHEL `/etc/pki` and `/etc/crypto-policies` in bubblewrap (PR #4) |
| `17cd33a` | 2026-12-24 | Sandbox | Support NixOS `bwrap` binds, `PATH` filtering, and cert allowlist (PR #10) |
| `349981e` | 2026-12-24 | Native / AT-SPI | Find focused `EditableText` node in AT-SPI insert with 2048-node cap (Issue #8) |
| `32f6bae` | 2026-12-24 | Built-in Scripts | Add built-in `focus-input-after-voice.js` with focus/reflow guards (PR #14) |
| `c04ce2a` | 2026-12-24 | Desktop | Support `GEMINI_DESKTOP_EXEC` and non-FHS autostart fallback (PR #10) |
| `1c764af` | 2026-12-24 | Auth | Use `electron.net.fetch` for OAuth and cookie requests to honor system proxy (PR #4) |
| `08a73b9` | 2026-12-24 | Rendering / Window | Remove broken blur render throttle injection breaking `NgZone` and animations (Issue #11) |
| `17a3a4f` | 2026-12-24 | Downloads | Synchronously set `savePath` in `will-download` to fix Wayland cancellations (Issue #7) |
| `4e286fb` | 2026-12-24 | Settings UI | Add close-to-tray toggle under General settings so closing can quit directly (Issue #3) |
| `db73f65` | 2026-12-24 | Speak to Window | Honor `speakToWindowEnabled` shortcut gate and use Wayland `data-control` clipboard fallback (Issue #8) |
| `10403b6` | 2026-12-24 | Wayland Capture | Reuse persistent ScreenCast Portal stream with Python resolution and `desktopCapturer` fallback (PR #9) |
| `53c8e4a` | 2026-12-24 | Integration / Docs | Sync `build.sh` test list, `.SRCINFO`, feature guide, and READMEs |
| `8c43c10` | 2026-12-24 | Release Prep | Update README change history and prepare `v1.28.7-3` notes |
| `51e77fb` | 2026-12-24 | Release | Bump release to `v1.28.7-3` |
| `a4c8658` | 2026-12-24 | Packaging | List `python` in `PKGBUILD` `optdepends` for `namcap` |
| `69f72a6` | 2026-12-28 | Wayland CUA | Omit `persist_mode` and `restore_token` from `ScreenCast.SelectSources` on combined RemoteDesktop sessions (PR #15) |
| `c3f98af` | 2026-12-28 | Build | Parameterize `scripts/build.sh` for `x86_64` and `aarch64` (PR #17) |
| `41f70b7` | 2026-12-28 | CI / Release | Add native `aarch64` build matrix to `release.yml` (PR #17) |
| `133455f` | 2026-12-28 | Connector | Propagate Chromium system proxy env to `gemini-connector` (PR #18) |
| `e5e94aa` | 2026-12-28 | In-App Guide | Default `readState()` path so What's New only auto-opens after updates |
| `ec97394` | 2026-12-28 | Release Prep | Update README change history and prepare `v1.28.7-4` notes |
| `2af18a3` | 2026-12-28 | Release | Bump release to `v1.28.7-4` |
| `b098cf8` | 2026-12-28 | Upstream | Upgrade to upstream `1.30.5` (patches, expanded CUA tools, `userAlias` cookie guard, `getForegroundWindowBounds`) |
| `18bc260` | 2026-12-28 | Deep Adaptation | Implement pure-Go AT-SPI2/SoM (`read_screen`/`read_som`/`click_element`), `type` pixel settling, Wayland MiniChat `plain` shape, and narrow Settings fixes for 1.30.5 |
| `0ea1c8f` | 2026-12-28 | Release | Update README and prepare `v1.30.5-1` release notes and release |
| `45f3bb7` | 2026-12-29 | Wayland Window | Guard main view and What's New `webContents.focus()` against unfocused windows to fix KDE Wayland `demandsAttention` on Alt+Tab/Meta+Tab (Issue #20 / PR #21) |
| `da1b75f` | 2026-12-29 | Connector | Resolve CLI, GNOME `gsettings`, and KDE `kioslaverc` desktop proxy settings synchronously before spawning `gemini-connector` (PR #19) |
| `f1fa13e` | 2026-12-29 | Release | Bump release to `v1.30.5-2` |
| `906f138` | 2026-12-29 | Connector | Shorten `RegisterDevice` heartbeat to 240s, extend HTTP/2 idle timeout to 5m, and raise ping interval to 310s to eliminate `too_many_pings` disconnects and keep device status and connections warm |
| `1fbed6b` | 2026-12-29 | Release | Bump release to `v1.30.5-3` |
| `0d13e34` | 2026-12-30 | Built-in Scripts | Add built-in `wrap-code-blocks.js` script to auto-wrap Markdown and plain-text code blocks with a per-block header toggle |
| `a2229db` | 2026-12-31 | Upstream | Upgrade to upstream `1.31.1` (re-adapt 10 main-process patches, align `LIVE_CUA_CONFIRM` / `LIVE_CUA_POINTER_READY` IPC, and prepare `v1.31.1-1` release notes) |
| `fba5fbb` | 2026-12-31 | Release | Bump release to `v1.31.1-1` (upstream `1.31.1` adaptation and built-in `wrap-code-blocks.js` script) |

</details>

## License

The Linux integration code in this repository is licensed under the [MIT License](gemini-desktop-bin/LICENSE). The Google Gemini desktop application and its assets are provided by Google; see the [Upstream Software Notice](gemini-desktop-bin/UPSTREAM-NOTICE) and the [Google Terms of Service](https://policies.google.com/terms).
