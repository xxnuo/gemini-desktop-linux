#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SRC_DIR="${REPO_ROOT}/gemini-desktop-bin"
PKGBUILD_PATH="${SRC_DIR}/PKGBUILD"
CACHE_DIR="${REPO_ROOT}/.tmp/cache"
DIST_DIR="${REPO_ROOT}/dist"

HOST_ARCH="${TARGET_ARCH:-$(uname -m)}"
case "$HOST_ARCH" in
  x86_64|amd64|x64)
    ARCH_LINUX="x86_64"
    ARCH_ELECTRON="x64"
    ARCH_DEB="amd64"
    ARCH_RPM="x86_64"
    ARCH_APPIMAGE="x86_64"
    ;;
  aarch64|arm64)
    ARCH_LINUX="aarch64"
    ARCH_ELECTRON="arm64"
    ARCH_DEB="arm64"
    ARCH_RPM="aarch64"
    ARCH_APPIMAGE="aarch64"
    ;;
  *)
    echo "Error: unsupported architecture '${HOST_ARCH}' (expected x86_64 or aarch64)." >&2
    exit 1
    ;;
esac

ELECTRON_VERSION="${ELECTRON_VERSION:-44.11.2}"
TYPE2_RUNTIME_URL="${APPIMAGE_RUNTIME_URL:-https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-${ARCH_APPIMAGE}}"

require_cmd() {
  local cmd
  for cmd in "$@"; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      echo "Error: required command '$cmd' not found in PATH." >&2
      exit 1
    fi
  done
}

load_pkgbuild_meta() {
  local meta
  meta="$(
    CARCH="${ARCH_LINUX}"
    # shellcheck disable=SC1090
    source "$PKGBUILD_PATH"
    crx_spec="${source[0]}"
    printf 'PKGNAME=%q\n' "$pkgname"
    printf 'PKGVER=%q\n' "$pkgver"
    printf 'PKGREL=%q\n' "$pkgrel"
    printf 'PKGDESC=%q\n' "$pkgdesc"
    printf 'PKGURL=%q\n' "$url"
    printf 'CRX_FILE=%q\n' "${crx_spec%%::*}"
    printf 'CRX_URL=%q\n' "${crx_spec#*::}"
    printf 'CRX_SHA256=%q\n' "${sha256sums[0]}"
  )"
  eval "$meta"
}

sha256_file() {
  sha256sum "$1" | awk '{print $1}'
}

ensure_crx() {
  local srcdest="${CACHE_DIR}/srcdest"
  local target="${srcdest}/${CRX_FILE}"
  mkdir -p "$srcdest"

  if [[ -s "$target" ]] && [[ "$(sha256_file "$target")" == "$CRX_SHA256" ]]; then
    return 0
  fi
  rm -f "$target"

  local candidate resolved
  for candidate in \
    "${REPO_ROOT}/.tmp/aur-publish/srcdest/${CRX_FILE}" \
    "${REPO_ROOT}/.tmp/pkg-dev/srcdest/${CRX_FILE}" \
    "${SRC_DIR}/${CRX_FILE}"; do
    if [[ -e "$candidate" ]]; then
      resolved="$(readlink -f "$candidate" 2>/dev/null || printf '%s' "$candidate")"
      if [[ -s "$resolved" ]] && [[ "$(sha256_file "$resolved")" == "$CRX_SHA256" ]]; then
        ln -sf "$resolved" "$target"
        echo "Reusing cached ${CRX_FILE} from ${resolved}"
        return 0
      fi
    fi
  done

  require_cmd curl
  echo "Downloading ${CRX_FILE}..."
  curl -fL --retry 3 -o "${target}.part" "$CRX_URL"
  local actual
  actual="$(sha256_file "${target}.part")"
  if [[ "$actual" != "$CRX_SHA256" ]]; then
    rm -f "${target}.part"
    echo "Error: SHA-256 mismatch for ${CRX_FILE} (expected ${CRX_SHA256}, got ${actual})." >&2
    exit 1
  fi
  mv "${target}.part" "$target"
}

ensure_unpacked_asar() {
  ensure_crx
  local unpacked="${CACHE_DIR}/unpacked-${PKGVER}"
  local stamp="${unpacked}/.sha256"
  if [[ -f "$stamp" ]] && [[ "$(cat "$stamp")" == "$CRX_SHA256" ]] && [[ -f "${unpacked}/app/src/main.js" ]]; then
    return 0
  fi

  require_cmd 7z asar
  local crx_path="${CACHE_DIR}/srcdest/${CRX_FILE}"
  local work="${CACHE_DIR}/unpack-work-${PKGVER}"
  rm -rf "$work" "$unpacked"
  mkdir -p "$work/installer" "$work/payload" "$unpacked"

  echo "Extracting upstream app.asar (${PKGVER})..."
  7z x -y "$crx_path" "-o${work}/installer" \
    "GeminiSetup-teamfood-${PKGVER}_uncompressed.exe" >/dev/null
  7z x -y "${work}/installer/GeminiSetup-teamfood-${PKGVER}_uncompressed.exe" "-o${work}/payload" \
    "app-${PKGVER}/resources/*" "app-${PKGVER}/GEMINI_BUILD_INFO.txt" >/dev/null
  asar extract "${work}/payload/app-${PKGVER}/resources/app.asar" "${unpacked}/app"
  if [[ -f "${work}/payload/app-${PKGVER}/GEMINI_BUILD_INFO.txt" ]]; then
    cp "${work}/payload/app-${PKGVER}/GEMINI_BUILD_INFO.txt" "${unpacked}/GEMINI_BUILD_INFO.txt"
  fi
  rm -rf "$work"
  printf '%s\n' "$CRX_SHA256" > "$stamp"
}

ensure_go_deps() {
  require_cmd go sha256sum awk
  local go_mod_cache="${CACHE_DIR}/go-mod"
  local go_cache="${CACHE_DIR}/go-cache"
  local stamp="${go_mod_cache}/.connector-gomod.sha256"
  local desired
  desired="$(sha256sum "${SRC_DIR}/connector/go.mod" "${SRC_DIR}/connector/go.sum" | sha256sum | awk '{print $1}')"
  mkdir -p "$go_mod_cache" "$go_cache"
  if [[ -f "$stamp" ]] && [[ "$(cat "$stamp")" == "$desired" ]]; then
    if (cd "${SRC_DIR}/connector" && GOPROXY=off GOCACHE="$go_cache" GOMODCACHE="$go_mod_cache" go list -mod=readonly -test ./... >/dev/null 2>&1); then
      return 0
    fi
  fi
  echo "Downloading Go connector module dependencies..."
  (
    cd "${SRC_DIR}/connector"
    GOMODCACHE="$go_mod_cache" go mod download
  )
  printf '%s\n' "$desired" > "$stamp"
}

ensure_patched_app() {
  ensure_unpacked_asar
  local unpacked="${CACHE_DIR}/unpacked-${PKGVER}"
  local patched="${CACHE_DIR}/patched-${PKGVER}"
  local stamp="${patched}/.patch-key"
  local ast_ver
  ast_ver="$(ast-grep --version 2>/dev/null || true)"
  local desired
  desired="$(
    {
      printf '%s\n' "$PKGVER" "$CRX_SHA256" "$ast_ver"
      sha256_file "${SRC_DIR}/prepare.cjs"
      sha256_file "${SRC_DIR}/linux-patches.json"
    } | sha256sum | awk '{print $1}'
  )"

  if [[ -f "$stamp" ]] && [[ "$(cat "$stamp")" == "$desired" ]] && \
     [[ -f "${patched}/app/src/main.js" ]] && [[ -f "${patched}/app/package.json" ]]; then
    return 0
  fi

  local work="${CACHE_DIR}/patch-work-${PKGVER}.$$"
  rm -rf "$work" "$patched"
  mkdir -p "$work" "$patched"
  cp -a "${unpacked}/app" "${work}/app"
  rm -f "${work}/app/src/gemini_native.node" "${work}/app/assets/icon.ico"

  GEMINI_PKGVER="${PKGVER}" node "${SRC_DIR}/prepare.cjs" "${work}/app" "${SRC_DIR}/linux-patches.json"
  mv "${work}/app" "${patched}/app"
  rm -rf "$work"
  printf '%s\n' "$desired" > "$stamp"
}

stage_app() {
  local dest_dir="$1"
  local profile="$2" # debug | release
  require_cmd node ast-grep cargo go

  ensure_patched_app
  ensure_go_deps
  local patched="${CACHE_DIR}/patched-${PKGVER}"
  local app_dir="${dest_dir}/app"
  rm -rf "$app_dir"
  mkdir -p "$dest_dir"
  cp -a "${patched}/app" "$app_dir"

  install -Dm644 "${SRC_DIR}/linux.cjs" "${app_dir}/src/linux.cjs"
  install -Dm644 "${SRC_DIR}/linux-capture.cjs" "${app_dir}/src/linux-capture.cjs"
  install -Dm644 "${SRC_DIR}/linux-capture.py" "${app_dir}/src/linux-capture.py"
  install -Dm644 "${SRC_DIR}/linux-auth.cjs" "${app_dir}/src/linux-auth.cjs"
  install -Dm644 "${SRC_DIR}/linux-userscripts.cjs" "${app_dir}/src/linux-userscripts.cjs"
  install -Dm644 "${SRC_DIR}/linux-settings-userscripts.js" "${app_dir}/src/settings/linux-settings-userscripts.js"
  install -Dm644 "${SRC_DIR}/linux-whats-new.cjs" "${app_dir}/src/linux-whats-new.cjs"
  install -Dm644 "${SRC_DIR}/release-notes.json" "${app_dir}/release-notes.json"
  local wn_file
  for wn_file in "${SRC_DIR}/whats_new/"*; do
    [[ -f "$wn_file" ]] || continue
    install -Dm644 "$wn_file" "${app_dir}/src/whats_new/$(basename "$wn_file")"
  done
  local builtin
  for builtin in "${REPO_ROOT}/userscripts/"*.js; do
    [[ -f "$builtin" ]] || continue
    install -Dm644 "$builtin" "${app_dir}/userscripts/$(basename "$builtin")"
  done

  local cargo_target="${CACHE_DIR}/cargo-target"
  local go_cache="${CACHE_DIR}/go-cache"
  mkdir -p "$cargo_target" "$go_cache"

  local cargo_args=(build --locked --manifest-path "${SRC_DIR}/Cargo.toml" --target-dir "$cargo_target")
  local native_profile_dir="debug"
  local go_ldflags=()
  if [[ "$profile" == "release" ]]; then
    cargo_args+=(--release)
    native_profile_dir="release"
    go_ldflags+=(-ldflags=-s\ -w)
  fi

  echo "Building Rust N-API module (${profile})..."
  cargo "${cargo_args[@]}"
  install -Dm755 "${cargo_target}/${native_profile_dir}/libgemini_native.so" "${app_dir}/src/gemini_native.node"

  echo "Building Go connector (${profile})..."
  (
    cd "${SRC_DIR}/connector"
    CGO_ENABLED=0 GOPROXY=off GOCACHE="$go_cache" GOMODCACHE="${CACHE_DIR}/go-mod" \
      go build -trimpath "${go_ldflags[@]}" -o "${app_dir}/gemini-connector" ./cmd/gemini-connector
  )

  node --check "${app_dir}/src/main.js"
  node --check "${app_dir}/src/linux.cjs"
  node --check "${app_dir}/src/linux-capture.cjs"
  node --check "${app_dir}/src/linux-auth.cjs"
  node --check "${app_dir}/src/linux-userscripts.cjs"
  node --check "${app_dir}/src/settings/linux-settings-userscripts.js"
  node --check "${app_dir}/src/linux-whats-new.cjs"
  node --check "${app_dir}/src/whats_new/whats_new.js"
  node --check "${app_dir}/src/whats_new/whats_new_preload.js"
  node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' "${app_dir}/release-notes.json"
  for builtin in "${app_dir}/userscripts/"*.js; do
    [[ -f "$builtin" ]] || continue
    node --check "$builtin"
  done
}

ensure_electron() {
  local elec_cache="${CACHE_DIR}/electron"
  local elec_zip="${elec_cache}/electron-v${ELECTRON_VERSION}-linux-${ARCH_ELECTRON}.zip"
  local sha_file="${elec_cache}/electron-v${ELECTRON_VERSION}-SHASUMS256.txt"
  local base_url="https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}"
  mkdir -p "$elec_cache"

  if [[ ! -s "$sha_file" ]]; then
    require_cmd curl
    echo "Downloading Electron v${ELECTRON_VERSION} SHASUMS256.txt..."
    curl -fsSL --retry 3 -o "${sha_file}.part" "${base_url}/SHASUMS256.txt"
    mv "${sha_file}.part" "$sha_file"
  fi

  local expected
  expected="$(awk -v f="electron-v${ELECTRON_VERSION}-linux-${ARCH_ELECTRON}.zip" '$2 == f || $2 == "*" f {print $1; exit}' "$sha_file")"
  if [[ -z "$expected" ]]; then
    echo "Error: SHA-256 for electron-v${ELECTRON_VERSION}-linux-${ARCH_ELECTRON}.zip not found in ${sha_file}." >&2
    exit 1
  fi

  if [[ -s "$elec_zip" ]] && [[ "$(sha256_file "$elec_zip")" != "$expected" ]]; then
    echo "Cached Electron zip SHA-256 mismatch; re-downloading..." >&2
    rm -f "$elec_zip"
  fi

  if [[ ! -s "$elec_zip" ]]; then
    require_cmd curl
    echo "Downloading electron-v${ELECTRON_VERSION}-linux-${ARCH_ELECTRON}.zip..."
    curl -fL --retry 3 -o "${elec_zip}.part" "${base_url}/electron-v${ELECTRON_VERSION}-linux-${ARCH_ELECTRON}.zip"
    local actual
    actual="$(sha256_file "${elec_zip}.part")"
    if [[ "$actual" != "$expected" ]]; then
      rm -f "${elec_zip}.part"
      echo "Error: Electron zip SHA-256 mismatch (expected ${expected}, got ${actual})." >&2
      exit 1
    fi
    mv "${elec_zip}.part" "$elec_zip"
  fi
}

unpack_electron_into() {
  local target_dir="$1"
  require_cmd unzip
  ensure_electron
  rm -rf "$target_dir"
  mkdir -p "$target_dir"
  unzip -q "${CACHE_DIR}/electron/electron-v${ELECTRON_VERSION}-linux-${ARCH_ELECTRON}.zip" -d "$target_dir"
  chmod 755 "${target_dir}/electron"
  if [[ -f "${target_dir}/chrome_crashpad_handler" ]]; then
    chmod 755 "${target_dir}/chrome_crashpad_handler"
  fi
  if [[ -f "${target_dir}/chrome-sandbox" ]]; then
    chmod 755 "${target_dir}/chrome-sandbox"
  fi
}

ensure_appimage_runtime() {
  local rt_cache="${CACHE_DIR}/appimage"
  local rt_bin="${rt_cache}/runtime-${ARCH_APPIMAGE}"
  mkdir -p "$rt_cache"

  if [[ ! -s "$rt_bin" ]] && [[ -s "${REPO_ROOT}/.tmp/appimage-cache/runtime-${ARCH_APPIMAGE}" ]]; then
    cp "${REPO_ROOT}/.tmp/appimage-cache/runtime-${ARCH_APPIMAGE}" "$rt_bin"
  fi

  if [[ ! -s "$rt_bin" ]]; then
    require_cmd curl
    echo "Downloading AppImage type2-runtime..."
    curl -fsSL --retry 3 -o "${rt_bin}.part" "$TYPE2_RUNTIME_URL"
    mv "${rt_bin}.part" "$rt_bin"
  fi
  chmod +x "$rt_bin"
  if ! head -c 4 "$rt_bin" | grep -q $'\x7fELF'; then
    rm -f "$rt_bin"
    echo "Error: ${rt_bin} is not a valid ELF binary." >&2
    exit 1
  fi
}

write_bundled_launcher() {
  local dest_path="$1"
  local mode="$2" # system | appdir

  if [[ "$mode" == "appdir" ]]; then
    cat > "$dest_path" <<'EOF'
#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

SELF="$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || printf '%s' "${BASH_SOURCE[0]}")"
APPDIR="${APPDIR:-$(dirname "$SELF")}"
ELECTRON_BIN="${GEMINI_ELECTRON:-${APPDIR}/usr/lib/electron/electron}"
APP_DIR="${APPDIR}/usr/lib/gemini-desktop"
EOF
  else
    cat > "$dest_path" <<'EOF'
#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

ELECTRON_BIN="${GEMINI_ELECTRON:-/opt/gemini-desktop/electron/electron}"
APP_DIR="/opt/gemini-desktop/app"
EOF
  fi

  cat >> "$dest_path" <<'EOF'

config_home="${XDG_CONFIG_HOME:-$HOME/.config}"
flags_file="${config_home}/gemini-desktop-flags.conf"
flags=()
if [[ -r "$flags_file" ]]; then
  while IFS= read -r flag || [[ -n "$flag" ]]; do
    if [[ "$flag" =~ ^[[:space:]]*$ || "$flag" =~ ^[[:space:]]*\# ]]; then
      continue
    fi
    flags+=("$flag")
  done < "$flags_file"
fi

has_user_data_dir=0
for arg in "${flags[@]}" "$@"; do
  if [[ "$arg" == "--user-data-dir" || "$arg" == --user-data-dir=* ]]; then
    has_user_data_dir=1
    break
  fi
done
user_data_args=()
if [[ "$has_user_data_dir" -eq 0 ]]; then
  user_data_args+=("--user-data-dir=${config_home}/gemini-desktop/electron")
fi

needs_no_sandbox() {
  if [[ "${GEMINI_NO_SANDBOX:-0}" == "1" ]]; then
    return 0
  fi
  if [[ "${GEMINI_ENABLE_SANDBOX:-0}" == "1" ]]; then
    return 1
  fi
  local arg
  for arg in "${flags[@]}" "$@"; do
    if [[ "$arg" == "--no-sandbox" ]]; then
      return 1
    fi
  done
  local sandbox_bin
  sandbox_bin="$(dirname "$ELECTRON_BIN")/chrome-sandbox"
  if [[ -u "$sandbox_bin" && "$(stat -c '%u' "$sandbox_bin" 2>/dev/null || echo 1)" == "0" ]]; then
    return 1
  fi
  if [[ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]] && \
     [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" == "1" ]]; then
    return 0
  fi
  if [[ -r /proc/sys/kernel/unprivileged_userns_clone ]] && \
     [[ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" == "0" ]]; then
    return 0
  fi
  if [[ -r /proc/sys/user/max_user_namespaces ]] && \
     [[ "$(cat /proc/sys/user/max_user_namespaces 2>/dev/null)" == "0" ]]; then
    return 0
  fi
  if command -v unshare >/dev/null 2>&1; then
    if ! unshare -Ur true 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

sandbox_args=()
if needs_no_sandbox "$@"; then
  sandbox_args+=(--no-sandbox)
fi

export ELECTRON_FORCE_IS_PACKAGED=true
exec "$ELECTRON_BIN" "$APP_DIR" "${user_data_args[@]}" "${sandbox_args[@]}" "${flags[@]}" "$@"
EOF
  chmod 755 "$dest_path"
}

RELEASE_STAGED=0
stage_release_once() {
  if [[ "$RELEASE_STAGED" -eq 1 ]]; then
    return 0
  fi
  local stage_dir="${REPO_ROOT}/.tmp/build/stage"
  local elec_dir="${stage_dir}/electron"

  ensure_go_deps
  echo "Running Go connector tests..."
  (
    cd "${SRC_DIR}/connector"
    CGO_ENABLED=0 GOPROXY=off GOCACHE="${CACHE_DIR}/go-cache" GOMODCACHE="${CACHE_DIR}/go-mod" go test -count=1 ./...
  )

  stage_app "$stage_dir" release
  unpack_electron_into "$elec_dir"

  echo "Verifying native addon under bundled Electron v${ELECTRON_VERSION}..."
  ELECTRON_RUN_AS_NODE=1 "${elec_dir}/electron" -e '
const addon = require(process.argv[1]);
const ping = addon.ping();
if (ping !== "gemini-native-linux") {
  throw new Error("Unexpected gemini_native.node ping: " + ping);
}
console.log("N-API check OK:", ping, "electron=" + process.versions.electron);
' "${stage_dir}/app/src/gemini_native.node"

  RELEASE_STAGED=1
}

cmd_test() {
  require_cmd node cargo go
  mkdir -p "${CACHE_DIR}/cargo-target" "${CACHE_DIR}/go-cache"
  echo "Checking JS syntax..."
  node --check "${SRC_DIR}/prepare.cjs"
  node --check "${SRC_DIR}/linux.cjs"
  node --check "${SRC_DIR}/linux-capture.cjs"
  node --check "${SRC_DIR}/linux-capture.test.cjs"
  node --check "${SRC_DIR}/linux-core.test.cjs"
  node --check "${SRC_DIR}/linux-auth.cjs"
  node --check "${SRC_DIR}/linux-userscripts.cjs"
  node --check "${SRC_DIR}/linux-settings-userscripts.js"
  node --check "${SRC_DIR}/linux-whats-new.cjs"
  node --check "${SRC_DIR}/whats_new/whats_new.js"
  node --check "${SRC_DIR}/whats_new/whats_new_preload.js"
  node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' "${SRC_DIR}/release-notes.json"
  local builtin
  for builtin in "${REPO_ROOT}/userscripts/"*.js; do
    [[ -f "$builtin" ]] || continue
    node --check "$builtin"
  done
  node --test "${SRC_DIR}/linux-userscripts.test.cjs"
  node --test "${SRC_DIR}/linux-capture.test.cjs"
  node --test "${SRC_DIR}/linux-core.test.cjs"
  node --test "${SRC_DIR}/linux-render-throttle.test.cjs"
  node --test "${SRC_DIR}/linux-whats-new.test.cjs"
  if command -v uv >/dev/null 2>&1; then
    uv run python -m unittest discover -s "${REPO_ROOT}/scripts" -p 'test_*.py'
  else
    python3 -m unittest discover -s "${REPO_ROOT}/scripts" -p 'test_*.py'
  fi
  ensure_go_deps
  echo "Running Go connector tests..."
  (
    cd "${SRC_DIR}/connector"
    CGO_ENABLED=0 GOPROXY=off GOCACHE="${CACHE_DIR}/go-cache" GOMODCACHE="${CACHE_DIR}/go-mod" go test ./...
  )
  echo "Checking Rust crate..."
  cargo check --locked --manifest-path "${SRC_DIR}/Cargo.toml" --target-dir "${CACHE_DIR}/cargo-target"
  echo "All tests passed."
}

cmd_dev() {
  # Prefer the real Electron binary over Arch's /usr/bin/electron44 wrapper,
  # which forces ELECTRON_FORCE_IS_PACKAGED=true and blocks debugging switches.
  local electron_bin="${GEMINI_ELECTRON:-}"
  if [[ -z "$electron_bin" ]]; then
    if [[ -x /usr/lib/electron44/electron ]]; then
      electron_bin="/usr/lib/electron44/electron"
    else
      electron_bin="/usr/bin/electron44"
    fi
  fi
  require_cmd "$electron_bin"

  local tool_log="${DEV_TOOL_LOG:-names}"
  case "$tool_log" in
    off|names|full) ;;
    *)
      echo "Error: invalid DEV_TOOL_LOG='${tool_log}' (expected off, names, or full)." >&2
      exit 1
      ;;
  esac
  if [[ -z "${GEMINI_CONNECTOR_TOOL_LOG:-}" ]]; then
    export GEMINI_CONNECTOR_TOOL_LOG="$tool_log"
  fi

  local dev_dir="${REPO_ROOT}/.tmp/dev"
  stage_app "$dev_dir" debug

  if [[ "${DEV_PREPARE_ONLY:-0}" == "1" ]]; then
    ELECTRON_RUN_AS_NODE=1 "$electron_bin" -e '
const addon = require(process.argv[1]);
const ping = addon.ping();
if (ping !== "gemini-native-linux") {
  throw new Error("Unexpected gemini_native.node ping: " + ping);
}
console.log("Dev N-API check OK:", ping, "electron=" + process.versions.electron);
' "${dev_dir}/app/src/gemini_native.node"
    return 0
  fi

  local flags_file="${XDG_CONFIG_HOME:-$HOME/.config}/gemini-desktop-flags.conf"
  local flags=()
  if [[ -r "$flags_file" ]]; then
    while IFS= read -r flag || [[ -n "$flag" ]]; do
      if [[ "$flag" =~ ^[[:space:]]*$ || "$flag" =~ ^[[:space:]]*\# ]]; then
        continue
      fi
      flags+=("$flag")
    done < "$flags_file"
  fi

  if [[ "${DEV_ISOLATED:-0}" == "1" ]]; then
    export XDG_CONFIG_HOME="${dev_dir}/home/config"
    export XDG_DATA_HOME="${dev_dir}/home/data"
    export XDG_STATE_HOME="${dev_dir}/home/state"
    export XDG_CACHE_HOME="${dev_dir}/home/cache"
    mkdir -p "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
    echo "Using isolated XDG directories under ${dev_dir}/home"
  fi

  local debug_port="${DEV_DEBUG_PORT:-9224}"
  local dev_flags=()
  if [[ "${DEV_CHROMIUM_LOG:-1}" != "0" ]]; then
    dev_flags+=(--enable-logging)
    export ELECTRON_ENABLE_LOGGING=1
  else
    unset ELECTRON_ENABLE_LOGGING
  fi
  if [[ -n "${DEV_LOG_LEVEL:-}" ]]; then
    dev_flags+=("--log-level=${DEV_LOG_LEVEL}")
  fi
  if [[ "$debug_port" != "0" ]]; then
    dev_flags+=("--remote-debugging-port=${debug_port}")
  fi
  if [[ -n "${DEV_INSPECT_PORT:-}" ]]; then
    dev_flags+=("--inspect=${DEV_INSPECT_PORT}")
  fi

  local extra_args=()
  if [[ -n "${DEV_ARGS:-}" ]]; then
    read -r -a extra_args <<< "$DEV_ARGS"
  fi

  local has_user_data_dir=0
  local arg
  for arg in "${flags[@]}" "${extra_args[@]}" "$@"; do
    if [[ "$arg" == "--user-data-dir" || "$arg" == --user-data-dir=* ]]; then
      has_user_data_dir=1
      break
    fi
  done
  local user_data_args=()
  if [[ "$has_user_data_dir" -eq 0 ]]; then
    user_data_args+=("--user-data-dir=${XDG_CONFIG_HOME:-$HOME/.config}/gemini-desktop/electron")
  fi

  local state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/gemini-desktop"
  local tail_logs="${DEV_TAIL_LOGS:-1}"

  unset ELECTRON_FORCE_IS_PACKAGED
  export ELECTRON_IS_DEV=1
  export ELECTRON_ENABLE_STACK_DUMPING=1

  echo "Launching Electron dev window: ${electron_bin}"
  echo "  App dir   : ${dev_dir}/app"
  if [[ "$debug_port" != "0" ]]; then
    echo "  CDP URL   : http://127.0.0.1:${debug_port}/json/list"
  fi
  if [[ -n "${DEV_INSPECT_PORT:-}" ]]; then
    echo "  Inspect   : ${DEV_INSPECT_PORT}"
  fi
  echo "  Tool log  : ${GEMINI_CONNECTOR_TOOL_LOG}"
  if [[ "${DEV_CHROMIUM_LOG:-1}" != "0" ]]; then
    echo "  Logs      : ${state_dir}/connector.log | ${state_dir}/logs/gemini.log | ${state_dir}/logs/chromium.log"
  else
    echo "  Logs      : ${state_dir}/connector.log | ${state_dir}/logs/gemini.log"
  fi
  echo "  Tail logs : $([[ "$tail_logs" == "1" ]] && echo on || echo off)"

  if [[ "$tail_logs" == "1" ]]; then
    (
      umask 077
      mkdir -p "${state_dir}/logs"
      touch "${state_dir}/connector.log" "${state_dir}/logs/gemini.log"
    )
    local tail_pid=""
    local app_pid=""
    local cleaned_up=0
    tail -n 0 -F "${state_dir}/connector.log" "${state_dir}/logs/gemini.log" 2>/dev/null &
    tail_pid=$!

    _dev_cleanup() {
      if [[ "$cleaned_up" -eq 1 ]]; then
        return 0
      fi
      cleaned_up=1
      if [[ -n "$app_pid" ]] && kill -0 "$app_pid" 2>/dev/null; then
        kill -TERM "$app_pid" 2>/dev/null || true
        local _wait_i=0
        while [[ "$_wait_i" -lt 30 ]] && kill -0 "$app_pid" 2>/dev/null; do
          sleep 0.1
          _wait_i=$((_wait_i + 1))
        done
        if kill -0 "$app_pid" 2>/dev/null; then
          kill -KILL "$app_pid" 2>/dev/null || true
        fi
        wait "$app_pid" 2>/dev/null || true
      fi
      if [[ -n "$tail_pid" ]]; then
        kill "$tail_pid" 2>/dev/null || true
        wait "$tail_pid" 2>/dev/null || true
      fi
    }
    trap '_dev_cleanup' EXIT
    trap '_dev_cleanup; exit 130' INT
    trap '_dev_cleanup; exit 143' TERM

    "$electron_bin" "${dev_dir}/app" "${user_data_args[@]}" "${dev_flags[@]}" "${flags[@]}" "${extra_args[@]}" "$@" &
    app_pid=$!
    local rc=0
    wait "$app_pid" || rc=$?
    _dev_cleanup
    trap - EXIT INT TERM
    return "$rc"
  fi

  exec "$electron_bin" "${dev_dir}/app" "${user_data_args[@]}" "${dev_flags[@]}" "${flags[@]}" "${extra_args[@]}" "$@"
}

cmd_arch() {
  require_cmd makepkg node tar
  ensure_crx
  mkdir -p "$DIST_DIR"

  local arch_dir="${REPO_ROOT}/.tmp/build/arch"
  local build_dir="${arch_dir}/build"
  rm -rf "$arch_dir"
  mkdir -p "$build_dir"

  if [[ "${FROM_TAG:-0}" == "1" ]]; then
    (
      cd "$SRC_DIR"
      SRCDEST="${CACHE_DIR}/srcdest" \
      BUILDDIR="$build_dir" \
      PKGDEST="$DIST_DIR" \
      makepkg -f --clean --noconfirm
    )
  else
    local work_dir="${arch_dir}/work"
    local local_src="${work_dir}/local-src"
    mkdir -p "$work_dir" "$local_src"

    tar -C "$REPO_ROOT" \
      --exclude='gemini-desktop-bin/pkg' \
      --exclude='gemini-desktop-bin/src' \
      --exclude='gemini-desktop-bin/target' \
      --exclude='gemini-desktop-bin/cargo-home' \
      --exclude='gemini-desktop-bin/go-cache' \
      --exclude='gemini-desktop-bin/go-mod' \
      --exclude='gemini-desktop-bin/*.crx3' \
      --exclude='gemini-desktop-bin/*.tar.gz' \
      --exclude='gemini-desktop-bin/*.pkg.tar.*' \
      -cf - README.md gemini-desktop-bin userscripts | tar -C "$local_src" -xf -

    node -e '
const fs = require("node:fs");
const [srcPkgbuild, dstPkgbuild, localSrc] = process.argv.slice(1);
let text = fs.readFileSync(srcPkgbuild, "utf8");
text = text.replace(/\n\s*"\$\{pkgname\}::git\+[^\n]+"/, "");
text = text.replace(/\n\s*'\''SKIP'\''\)/, ")");
text = text.replace(
  /prepare\(\)\s*\{/,
  `prepare() {\n  rm -rf "\${srcdir}/\${pkgname}"\n  mkdir -p "\${srcdir}/\${pkgname}"\n  cp -a ${JSON.stringify(localSrc)}/. "\${srcdir}/\${pkgname}/"`
);
fs.writeFileSync(dstPkgbuild, text, "utf8");
' "$PKGBUILD_PATH" "${work_dir}/PKGBUILD" "$local_src"

    (
      cd "$work_dir"
      SRCDEST="${CACHE_DIR}/srcdest" \
      BUILDDIR="$build_dir" \
      PKGDEST="$DIST_DIR" \
      makepkg -f --clean --noconfirm
    )
  fi

  local pkg_file="${DIST_DIR}/${PKGNAME}-${PKGVER}-${PKGREL}-${ARCH_LINUX}.pkg.tar.zst"
  if [[ ! -f "$pkg_file" ]]; then
    echo "Error: expected Arch package not found at ${pkg_file}." >&2
    exit 1
  fi

  if command -v namcap >/dev/null 2>&1; then
    echo "Running namcap on ${pkg_file}..."
    local namcap_out
    namcap_out="$(namcap "$PKGBUILD_PATH" "$pkg_file" 2>&1 || true)"
    if [[ -n "$namcap_out" ]]; then
      printf '%s\n' "$namcap_out"
    fi
    if printf '%s\n' "$namcap_out" | grep -qE '^[^ ]+( \([^)]+\))? E:'; then
      echo "Error: namcap reported errors." >&2
      exit 1
    fi
  fi

  echo "Built Arch package: ${pkg_file}"
}

cmd_deb() {
  require_cmd dpkg-deb
  stage_release_once
  mkdir -p "$DIST_DIR"

  local stage_dir="${REPO_ROOT}/.tmp/build/stage"
  local deb_dir="${REPO_ROOT}/.tmp/build/deb"
  local root_dir="${deb_dir}/root"
  rm -rf "$deb_dir"
  mkdir -p \
    "${root_dir}/DEBIAN" \
    "${root_dir}/opt/gemini-desktop" \
    "${root_dir}/usr/bin" \
    "${root_dir}/usr/share/applications" \
    "${root_dir}/usr/share/icons/hicolor/256x256/apps" \
    "${root_dir}/usr/share/doc/${PKGNAME}"

  cp -a "${stage_dir}/electron" "${root_dir}/opt/gemini-desktop/electron"
  cp -a "${stage_dir}/app" "${root_dir}/opt/gemini-desktop/app"
  if [[ -f "${root_dir}/opt/gemini-desktop/electron/chrome-sandbox" ]]; then
    chmod 4755 "${root_dir}/opt/gemini-desktop/electron/chrome-sandbox"
  fi

  write_bundled_launcher "${root_dir}/usr/bin/gemini-desktop" system
  install -Dm644 "${SRC_DIR}/com.google.Gemini.desktop" "${root_dir}/usr/share/applications/com.google.Gemini.desktop"
  install -Dm644 "${stage_dir}/app/assets/icon.png" "${root_dir}/usr/share/icons/hicolor/256x256/apps/gemini-desktop.png"
  install -Dm644 "${REPO_ROOT}/README.md" "${root_dir}/usr/share/doc/${PKGNAME}/README.md"
  install -Dm644 "${SRC_DIR}/LICENSE" "${root_dir}/usr/share/doc/${PKGNAME}/LICENSE"
  install -Dm644 "${SRC_DIR}/UPSTREAM-NOTICE" "${root_dir}/usr/share/doc/${PKGNAME}/UPSTREAM-NOTICE"

  local installed_size
  installed_size="$(du -sk "${root_dir}/opt" "${root_dir}/usr" | awk '{s+=$1} END {print s}')"

  cat > "${root_dir}/DEBIAN/control" <<EOF
Package: ${PKGNAME}
Version: ${PKGVER}-${PKGREL}
Section: net
Priority: optional
Architecture: ${ARCH_DEB}
Maintainer: xxnuo <alexcheery5@gmail.com>
Homepage: ${PKGURL}
Installed-Size: ${installed_size}
Depends: libatspi2.0-0t64 | libatspi2.0-0, libglib2.0-0t64 | libglib2.0-0, libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libxss1, libxtst6, libgbm1, libdrm2, libnotify4, libsecret-1-0, xdg-utils, hicolor-icon-theme
Recommends: bubblewrap, xdg-desktop-portal, pipewire, python3-gi, gir1.2-gst-plugins-base-1.0, gstreamer1.0-pipewire, gstreamer1.0-plugins-base, gstreamer1.0-plugins-good, gstreamer1.0-gl
Provides: gemini-desktop
Conflicts: gemini-desktop, gemini-desktop-bin
Description: ${PKGDESC}
EOF

  cat > "${root_dir}/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
if [ -f /opt/gemini-desktop/electron/chrome-sandbox ]; then
  chown root:root /opt/gemini-desktop/electron/chrome-sandbox || true
  chmod 4755 /opt/gemini-desktop/electron/chrome-sandbox || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
EOF
  chmod 755 "${root_dir}/DEBIAN/postinst"

  cat > "${root_dir}/DEBIAN/postrm" <<'EOF'
#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
EOF
  chmod 755 "${root_dir}/DEBIAN/postrm"

  local out_deb="${DIST_DIR}/${PKGNAME}_${PKGVER}-${PKGREL}_${ARCH_DEB}.deb"
  rm -f "$out_deb"
  dpkg-deb --root-owner-group -Zxz -z2 --build "$root_dir" "$out_deb"
  echo "Built Debian package: ${out_deb}"
}

cmd_rpm() {
  require_cmd rpmbuild
  stage_release_once
  mkdir -p "$DIST_DIR"

  local stage_dir="${REPO_ROOT}/.tmp/build/stage"
  local rpm_top="${REPO_ROOT}/.tmp/build/rpm"
  local payload="${rpm_top}/SOURCES/payload"
  rm -rf "$rpm_top"
  mkdir -p \
    "${rpm_top}/BUILD" \
    "${rpm_top}/BUILDROOT" \
    "${rpm_top}/RPMS" \
    "${rpm_top}/SOURCES" \
    "${rpm_top}/SPECS" \
    "${rpm_top}/SRPMS" \
    "${payload}/opt/gemini-desktop" \
    "${payload}/usr/bin" \
    "${payload}/usr/share/applications" \
    "${payload}/usr/share/icons/hicolor/256x256/apps" \
    "${payload}/usr/share/doc/${PKGNAME}" \
    "${payload}/usr/share/licenses/${PKGNAME}"

  cp -a "${stage_dir}/electron" "${payload}/opt/gemini-desktop/electron"
  cp -a "${stage_dir}/app" "${payload}/opt/gemini-desktop/app"
  write_bundled_launcher "${payload}/usr/bin/gemini-desktop" system
  install -Dm644 "${SRC_DIR}/com.google.Gemini.desktop" "${payload}/usr/share/applications/com.google.Gemini.desktop"
  install -Dm644 "${stage_dir}/app/assets/icon.png" "${payload}/usr/share/icons/hicolor/256x256/apps/gemini-desktop.png"
  install -Dm644 "${REPO_ROOT}/README.md" "${payload}/usr/share/doc/${PKGNAME}/README.md"
  install -Dm644 "${SRC_DIR}/LICENSE" "${payload}/usr/share/licenses/${PKGNAME}/LICENSE"
  install -Dm644 "${SRC_DIR}/UPSTREAM-NOTICE" "${payload}/usr/share/licenses/${PKGNAME}/UPSTREAM-NOTICE"

  local files_list="${rpm_top}/SOURCES/files.list"
  : > "$files_list"
  while IFS= read -r d; do
    case "$d" in
      /opt/gemini-desktop|/opt/gemini-desktop/*|/usr/share/doc/"${PKGNAME}"|/usr/share/licenses/"${PKGNAME}")
        printf '%%dir "%s"\n' "$d" >> "$files_list"
        ;;
    esac
  done < <(find "$payload" -type d | sed "s|^${payload}||")

  while IFS= read -r f; do
    if [[ "$f" == "/opt/gemini-desktop/electron/chrome-sandbox" ]]; then
      printf '%%attr(4755, root, root) "%s"\n' "$f" >> "$files_list"
    else
      printf '"%s"\n' "$f" >> "$files_list"
    fi
  done < <(find "$payload" \( -type f -o -type l \) | sed "s|^${payload}||")

  local spec_path="${rpm_top}/SPECS/${PKGNAME}.spec"
  cat > "$spec_path" <<EOF
%global debug_package %{nil}
%global _build_id_links none
%global __strip /bin/true
%global _binary_payload w6T4.xzdio

Name:           ${PKGNAME}
Version:        ${PKGVER}
Release:        ${PKGREL}
Summary:        ${PKGDESC}
License:        Proprietary and MIT
URL:            ${PKGURL}
ExclusiveArch:  ${ARCH_RPM}
AutoReqProv:    no

Requires:       at-spi2-core
Requires:       glib2
Requires:       gtk3
Requires:       nss
Requires:       alsa-lib
Requires:       libXScrnSaver
Requires:       libXtst
Requires:       mesa-libgbm
Requires:       libdrm
Requires:       libnotify
Requires:       libsecret
Requires:       xdg-utils
Requires:       hicolor-icon-theme
Recommends:     bubblewrap
Recommends:     xdg-desktop-portal
Recommends:     pipewire
Recommends:     python3-gobject
Recommends:     pipewire-gstreamer
Recommends:     gstreamer1-plugins-base
Recommends:     gstreamer1-plugins-good
Provides:       gemini-desktop
Conflicts:      gemini-desktop
Conflicts:      gemini-desktop-bin

%description
${PKGDESC}

%install
mkdir -p %{buildroot}
cp -a %{_sourcedir}/payload/. %{buildroot}/

%post
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || :
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || :
fi

%postun
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || :
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || :
fi

%files -f %{_sourcedir}/files.list
%defattr(-,root,root,-)
EOF

  rpmbuild -bb --nodeps --define "_topdir ${rpm_top}" --target "${ARCH_RPM}" "$spec_path"

  local built_rpm="${rpm_top}/RPMS/${ARCH_RPM}/${PKGNAME}-${PKGVER}-${PKGREL}.${ARCH_RPM}.rpm"
  local out_rpm="${DIST_DIR}/${PKGNAME}-${PKGVER}-${PKGREL}.${ARCH_RPM}.rpm"
  cp -f "$built_rpm" "$out_rpm"
  echo "Built RPM package: ${out_rpm}"
}

cmd_appimage() {
  require_cmd mksquashfs
  stage_release_once
  ensure_appimage_runtime
  mkdir -p "$DIST_DIR"

  local stage_dir="${REPO_ROOT}/.tmp/build/stage"
  local work_dir="${REPO_ROOT}/.tmp/build/appimage"
  local appdir="${work_dir}/AppDir"
  rm -rf "$work_dir"
  mkdir -p \
    "${appdir}/usr/lib" \
    "${appdir}/usr/share/applications" \
    "${appdir}/usr/share/icons/hicolor/256x256/apps" \
    "${appdir}/usr/share/doc/${PKGNAME}" \
    "${appdir}/usr/share/licenses/${PKGNAME}"

  cp -a "${stage_dir}/electron" "${appdir}/usr/lib/electron"
  cp -a "${stage_dir}/app" "${appdir}/usr/lib/gemini-desktop"
  if [[ -f "${appdir}/usr/lib/electron/chrome-sandbox" ]]; then
    chmod 755 "${appdir}/usr/lib/electron/chrome-sandbox"
  fi

  write_bundled_launcher "${appdir}/AppRun" appdir

  sed -e 's|^Exec=gemini-desktop|Exec=AppRun|g' \
    "${SRC_DIR}/com.google.Gemini.desktop" > "${appdir}/com.google.Gemini.desktop"
  chmod 644 "${appdir}/com.google.Gemini.desktop"
  cp "${appdir}/com.google.Gemini.desktop" "${appdir}/usr/share/applications/com.google.Gemini.desktop"

  install -Dm644 "${stage_dir}/app/assets/icon.png" "${appdir}/gemini-desktop.png"
  ln -sf gemini-desktop.png "${appdir}/.DirIcon"
  install -Dm644 "${stage_dir}/app/assets/icon.png" "${appdir}/usr/share/icons/hicolor/256x256/apps/gemini-desktop.png"
  install -Dm644 "${REPO_ROOT}/README.md" "${appdir}/usr/share/doc/${PKGNAME}/README.md"
  install -Dm644 "${SRC_DIR}/LICENSE" "${appdir}/usr/share/licenses/${PKGNAME}/LICENSE"
  install -Dm644 "${SRC_DIR}/UPSTREAM-NOTICE" "${appdir}/usr/share/licenses/${PKGNAME}/UPSTREAM-NOTICE"

  local squashfs="${work_dir}/appdir.squashfs"
  local out_appimage="${DIST_DIR}/Gemini-Desktop-${PKGVER}-${PKGREL}-${ARCH_APPIMAGE}.AppImage"
  echo "Packing AppImage..."
  mksquashfs "$appdir" "$squashfs" -root-owned -noappend -b 262144 -comp zstd -Xcompression-level 15 -no-progress >/dev/null
  cat "${CACHE_DIR}/appimage/runtime-${ARCH_APPIMAGE}" "$squashfs" > "$out_appimage"
  chmod 755 "$out_appimage"
  echo "Built AppImage: ${out_appimage}"
}

main() {
  if [[ $# -eq 0 ]]; then
    echo "Usage: $0 {test|dev|arch|deb|rpm|appimage|all} ..." >&2
    exit 1
  fi

  load_pkgbuild_meta

  case "$1" in
    dev)
      shift
      cmd_dev "$@"
      ;;
    test)
      shift
      cmd_test "$@"
      ;;
    all)
      cmd_arch
      cmd_deb
      cmd_rpm
      cmd_appimage
      ;;
    *)
      local target
      for target in "$@"; do
        case "$target" in
          arch) cmd_arch ;;
          deb) cmd_deb ;;
          rpm) cmd_rpm ;;
          appimage) cmd_appimage ;;
          test) cmd_test ;;
          *)
            echo "Error: unknown target '${target}'. Expected one of: test, dev, arch, deb, rpm, appimage, all." >&2
            exit 1
            ;;
        esac
      done
      ;;
  esac
}

main "$@"
