#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
SRC_PKGBUILD="${REPO_ROOT}/gemini-desktop-bin/PKGBUILD"
DEFAULT_PACKAGES=(gemini-desktop-linux gemini-desktop-linux-bin gemini-desktop-linux-git)
AUR_REMOTE_BASE="${AUR_REMOTE_BASE:-ssh://aur@aur.archlinux.org}"

usage() {
  cat <<'EOF'
Usage:
  scripts/aur.sh generate --out-dir <dir> [--bin-sha256 <sha256>] [--git-pkgver <ver>] [pkg...]
  scripts/aur.sh verify   --out-dir <dir> [--bin-pkg <path>] [pkg...]
  scripts/aur.sh push     --out-dir <dir> [--work-dir <dir>] [--msg <msg>] [pkg...]

Packages (default: all three):
  gemini-desktop-linux
  gemini-desktop-linux-bin
  gemini-desktop-linux-git
EOF
}

require_cmd() {
  local cmd
  for cmd in "$@"; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      echo "Error: required command '$cmd' not found in PATH." >&2
      exit 1
    fi
  done
}

# Convert a path to an absolute path without requiring the target to exist yet.
abs_path() {
  local p="$1"
  if [[ "$p" == /* ]]; then
    printf '%s\n' "$p"
  else
    printf '%s/%s\n' "$(pwd)" "${p#./}"
  fi
}

# Single-quote a string safely for bash / PKGBUILD.
sq() {
  local s="$1"
  printf "'%s'" "${s//\'/\'\\\'\'}"
}

# Format an array as a single-line bash array: ('a' 'b')
format_inline_array() {
  local item out=()
  for item in "$@"; do
    out+=("$(sq "$item")")
  done
  local IFS=' '
  printf '(%s)' "${out[*]}"
}

# Format an array as a multi-line bash array.
format_multiline_array() {
  local item
  printf '(\n'
  for item in "$@"; do
    printf '  %s\n' "$(sq "$item")"
  done
  printf ')'
}

validate_package_name() {
  case "$1" in
    gemini-desktop-linux|gemini-desktop-linux-bin|gemini-desktop-linux-git) ;;
    *)
      echo "Error: unknown AUR package '$1'." >&2
      exit 1
      ;;
  esac
}

load_base_meta() {
  local meta
  meta="$(
    bash -euo pipefail -c '
      CARCH=x86_64
      # shellcheck disable=SC1090
      source "$1"
      crx_spec="${source[0]}"
      printf "BASE_PKGNAME=%q\n" "$pkgname"
      printf "BASE_PKGVER=%q\n" "$pkgver"
      printf "BASE_PKGREL=%q\n" "$pkgrel"
      printf "BASE_PKGDESC=%q\n" "$pkgdesc"
      printf "BASE_URL=%q\n" "$url"
      printf "BASE_CRX_SPEC=%q\n" "$crx_spec"
      printf "BASE_CRX_URL=%q\n" "${crx_spec#*::}"
      printf "BASE_CRX_SHA256=%q\n" "${sha256sums[0]}"
      declare -p arch license depends makedepends optdepends
    ' _ "$SRC_PKGBUILD" | sed 's/^declare -a /declare -ga /'
  )"
  eval "$meta"
}

compute_git_pkgver() {
  git -C "$REPO_ROOT" describe --long --tags --abbrev=7 | sed 's/^v//;s/\([^-]*-g\)/r\1/;s/-/./g'
}

generate_srcinfo() {
  local pkg_dir="$1"
  (cd "$pkg_dir" && makepkg --printsrcinfo > .SRCINFO)
}

generate_source_pkg() {
  local pkg_dir="${1}/gemini-desktop-linux"
  mkdir -p "$pkg_dir"
  cp "$SRC_PKGBUILD" "${pkg_dir}/PKGBUILD"
  generate_srcinfo "$pkg_dir"
}

generate_bin_pkg() {
  local out_dir="$1"
  local bin_sha256="$2"
  local pkg_dir="${out_dir}/gemini-desktop-linux-bin"
  mkdir -p "$pkg_dir"

  if [[ -z "$bin_sha256" ]]; then
    echo "Error: --bin-sha256 is required when generating gemini-desktop-linux-bin." >&2
    exit 1
  fi

  local pkgdesc_bin="${BASE_PKGDESC} (prebuilt binary)"
  local arch_fmt license_fmt depends_fmt optdepends_fmt
  arch_fmt="$(format_inline_array "${arch[@]}")"
  license_fmt="$(format_inline_array "${license[@]}")"
  depends_fmt="$(format_inline_array "${depends[@]}")"
  optdepends_fmt="$(format_multiline_array "${optdepends[@]}")"

  cat > "${pkg_dir}/PKGBUILD" <<EOF
# Maintainer: xxnuo <alexcheery5@gmail.com>
# Contributor: w
# Gemini uses the system Electron runtime. The upstream application stays proprietary.
pkgname=gemini-desktop-linux-bin
_pkgname=${BASE_PKGNAME}
pkgver=${BASE_PKGVER}
pkgrel=${BASE_PKGREL}
pkgdesc=$(sq "$pkgdesc_bin")
arch=${arch_fmt}
url=$(sq "$BASE_URL")
license=${license_fmt}
depends=${depends_fmt}
optdepends=${optdepends_fmt}
provides=('gemini-desktop-linux' 'gemini-desktop')
conflicts=('gemini-desktop-linux' 'gemini-desktop' 'gemini-desktop-bin')
options=('!strip' '!debug')
source=(
  "\${_pkgname}-\${pkgver}-\${pkgrel}-\${CARCH}.pkg.tar.zst::\${url}/releases/download/v\${pkgver}-\${pkgrel}/\${_pkgname}-\${pkgver}-\${pkgrel}-\${CARCH}.pkg.tar.zst"
)
noextract=("\${_pkgname}-\${pkgver}-\${pkgrel}-\${CARCH}.pkg.tar.zst")
sha256sums=('${bin_sha256}')

package() {
  bsdtar --no-same-owner -xf "\${srcdir}/\${_pkgname}-\${pkgver}-\${pkgrel}-\${CARCH}.pkg.tar.zst" -C "\${pkgdir}" usr
  mv "\${pkgdir}/usr/share/licenses/\${_pkgname}" "\${pkgdir}/usr/share/licenses/\${pkgname}"
  mv "\${pkgdir}/usr/share/doc/\${_pkgname}" "\${pkgdir}/usr/share/doc/\${pkgname}"
}
EOF

  generate_srcinfo "$pkg_dir"
}

generate_git_pkg() {
  local out_dir="$1"
  local git_pkgver="$2"
  local pkg_dir="${out_dir}/gemini-desktop-linux-git"
  mkdir -p "$pkg_dir"

  local pkgdesc_git="${BASE_PKGDESC} (git version)"
  local arch_fmt license_fmt depends_fmt makedepends_fmt optdepends_fmt
  arch_fmt="$(format_inline_array "${arch[@]}")"
  license_fmt="$(format_inline_array "${license[@]}")"
  depends_fmt="$(format_inline_array "${depends[@]}")"
  makedepends_fmt="$(format_inline_array "${makedepends[@]}")"
  optdepends_fmt="$(format_multiline_array "${optdepends[@]}")"

  # Preserve upstream version placeholder cleanly inside the CRX URL.
  local crx_url_tpl="${BASE_CRX_URL//${BASE_PKGVER}/\${_upstream_ver\}}"

  cat > "${pkg_dir}/PKGBUILD" <<EOF
# Maintainer: xxnuo <alexcheery5@gmail.com>
# Contributor: w
# Gemini uses the system Electron runtime. The upstream application stays proprietary.
pkgname=gemini-desktop-linux-git
_pkgname=${BASE_PKGNAME}
_upstream_ver=${BASE_PKGVER}
pkgver=${git_pkgver}
pkgrel=1
pkgdesc=$(sq "$pkgdesc_git")
arch=${arch_fmt}
url=$(sq "$BASE_URL")
license=${license_fmt}
depends=${depends_fmt}
makedepends=${makedepends_fmt}
optdepends=${optdepends_fmt}
provides=('gemini-desktop-linux' 'gemini-desktop')
conflicts=('gemini-desktop-linux' 'gemini-desktop' 'gemini-desktop-bin')
options=('!lto')
source=(
  "Gemini-\${_upstream_ver}.crx3::${crx_url_tpl}"
  "\${_pkgname}::git+https://github.com/xxnuo/gemini-desktop-linux.git"
)
noextract=("Gemini-\${_upstream_ver}.crx3")
sha256sums=('${BASE_CRX_SHA256}'
            'SKIP')

pkgver() {
  cd "\${srcdir}/\${_pkgname}"
  git describe --long --tags --abbrev=7 | sed 's/^v//;s/\([^-]*-g\)/r\1/;s/-/./g'
}

prepare() {
  local _src="\${srcdir}/\${_pkgname}/gemini-desktop-bin"

  rm -rf "\${srcdir}/installer" "\${srcdir}/payload" "\${srcdir}/app"
  7z x -y "\${srcdir}/Gemini-\${_upstream_ver}.crx3" "-o\${srcdir}/installer" \\
    "GeminiSetup-teamfood-\${_upstream_ver}_uncompressed.exe" >/dev/null
  7z x -y "\${srcdir}/installer/GeminiSetup-teamfood-\${_upstream_ver}_uncompressed.exe" "-o\${srcdir}/payload" \\
    "app-\${_upstream_ver}/resources/*" "app-\${_upstream_ver}/GEMINI_BUILD_INFO.txt" >/dev/null
  asar extract "\${srcdir}/payload/app-\${_upstream_ver}/resources/app.asar" "\${srcdir}/app"
  rm -f "\${srcdir}/app/src/gemini_native.node" "\${srcdir}/app/assets/icon.ico"

  GEMINI_PKGVER="\${_upstream_ver}" node "\${_src}/prepare.cjs" "\${srcdir}/app" "\${_src}/linux-patches.json"
  install -Dm644 "\${_src}/linux.cjs" "\${srcdir}/app/src/linux.cjs"
  install -Dm644 "\${_src}/linux-capture.cjs" "\${srcdir}/app/src/linux-capture.cjs"
  install -Dm644 "\${_src}/linux-capture.py" "\${srcdir}/app/src/linux-capture.py"
  install -Dm644 "\${_src}/linux-auth.cjs" "\${srcdir}/app/src/linux-auth.cjs"
  install -Dm644 "\${_src}/linux-userscripts.cjs" "\${srcdir}/app/src/linux-userscripts.cjs"
  install -Dm644 "\${_src}/linux-settings-userscripts.js" "\${srcdir}/app/src/settings/linux-settings-userscripts.js"
  install -Dm644 "\${_src}/linux-whats-new.cjs" "\${srcdir}/app/src/linux-whats-new.cjs"
  install -Dm644 "\${_src}/release-notes.json" "\${srcdir}/app/release-notes.json"
  for _wn_file in "\${_src}/whats_new/"*; do
    [[ -f "\$_wn_file" ]] || continue
    install -Dm644 "\$_wn_file" "\${srcdir}/app/src/whats_new/\$(basename "\$_wn_file")"
  done
  for _builtin in "\${srcdir}/\${_pkgname}/userscripts/"*.js; do
    [[ -f "\$_builtin" ]] || continue
    install -Dm644 "\$_builtin" "\${srcdir}/app/userscripts/\$(basename "\$_builtin")"
  done

  cargo fetch --locked --manifest-path "\${_src}/Cargo.toml" --target "\${CARCH}-unknown-linux-gnu"

  (
    cd "\${_src}/connector"
    GOMODCACHE="\${srcdir}/go-mod" go mod download
  )
}

build() {
  local _src="\${srcdir}/\${_pkgname}/gemini-desktop-bin"

  cargo build --release --locked --offline \\
    --manifest-path "\${_src}/Cargo.toml" \\
    --target "\${CARCH}-unknown-linux-gnu" \\
    --target-dir "\${srcdir}/target"
  install -Dm755 "\${srcdir}/target/\${CARCH}-unknown-linux-gnu/release/libgemini_native.so" \\
    "\${srcdir}/app/src/gemini_native.node"

  (
    cd "\${_src}/connector"
    CGO_ENABLED=0 GOPROXY=off GOCACHE="\${srcdir}/go-cache" GOMODCACHE="\${srcdir}/go-mod" \\
      go build -trimpath -ldflags="-s -w" -o "\${srcdir}/app/gemini-connector" ./cmd/gemini-connector
  )
}

check() {
  local _src="\${srcdir}/\${_pkgname}/gemini-desktop-bin"

  node --check "\${srcdir}/app/src/main.js"
  node --check "\${srcdir}/app/src/linux.cjs"
  node --check "\${srcdir}/app/src/linux-capture.cjs"
  node --check "\${srcdir}/app/src/linux-auth.cjs"
  node --check "\${srcdir}/app/src/linux-userscripts.cjs"
  node --check "\${srcdir}/app/src/settings/linux-settings-userscripts.js"
  node --check "\${srcdir}/app/src/linux-whats-new.cjs"
  node --check "\${srcdir}/app/src/whats_new/whats_new.js"
  node --check "\${srcdir}/app/src/whats_new/whats_new_preload.js"
  node -e 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))' "\${srcdir}/app/release-notes.json"
  for _builtin in "\${srcdir}/app/userscripts/"*.js; do
    [[ -f "\$_builtin" ]] || continue
    node --check "\$_builtin"
  done
  (
    cd "\${_src}/connector"
    CGO_ENABLED=0 GOPROXY=off GOCACHE="\${srcdir}/go-cache" GOMODCACHE="\${srcdir}/go-mod" go test ./...
  )
}

package() {
  local _src="\${srcdir}/\${_pkgname}/gemini-desktop-bin"

  install -d "\${pkgdir}/usr/lib/gemini-desktop"
  cp -a "\${srcdir}/app/." "\${pkgdir}/usr/lib/gemini-desktop/"
  install -Dm755 "\${_src}/gemini-desktop" "\${pkgdir}/usr/bin/gemini-desktop"
  install -Dm644 "\${_src}/com.google.Gemini.desktop" "\${pkgdir}/usr/share/applications/com.google.Gemini.desktop"
  install -Dm644 "\${srcdir}/app/assets/icon.png" "\${pkgdir}/usr/share/icons/hicolor/256x256/apps/gemini-desktop.png"
  install -Dm644 "\${_src}/LICENSE" "\${pkgdir}/usr/share/licenses/\${pkgname}/LICENSE"
  install -Dm644 "\${_src}/UPSTREAM-NOTICE" "\${pkgdir}/usr/share/licenses/\${pkgname}/UPSTREAM-NOTICE"
  install -Dm644 "\${srcdir}/\${_pkgname}/README.md" "\${pkgdir}/usr/share/doc/\${pkgname}/README.md"
}
EOF

  generate_srcinfo "$pkg_dir"
}

cmd_generate() {
  require_cmd makepkg git sed
  local out_dir=""
  local bin_sha256=""
  local git_pkgver=""
  local packages=()

  while (($# > 0)); do
    case "$1" in
      --out-dir)
        out_dir="${2:-}"
        shift 2
        ;;
      --bin-sha256)
        bin_sha256="${2:-}"
        shift 2
        ;;
      --git-pkgver)
        git_pkgver="${2:-}"
        shift 2
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      --)
        shift
        packages+=("$@")
        break
        ;;
      -*)
        echo "Error: unknown option '$1' for generate." >&2
        exit 1
        ;;
      *)
        packages+=("$1")
        shift
        ;;
    esac
  done

  if [[ -z "$out_dir" ]]; then
    echo "Error: --out-dir is required for generate." >&2
    exit 1
  fi
  out_dir="$(abs_path "$out_dir")"
  if ((${#packages[@]} == 0)); then
    packages=("${DEFAULT_PACKAGES[@]}")
  fi

  load_base_meta
  if [[ -z "$git_pkgver" ]]; then
    git_pkgver="$(compute_git_pkgver)"
  fi

  mkdir -p "$out_dir"
  local pkg
  for pkg in "${packages[@]}"; do
    validate_package_name "$pkg"
    case "$pkg" in
      gemini-desktop-linux)
        generate_source_pkg "$out_dir"
        ;;
      gemini-desktop-linux-bin)
        generate_bin_pkg "$out_dir" "$bin_sha256"
        ;;
      gemini-desktop-linux-git)
        generate_git_pkg "$out_dir" "$git_pkgver"
        ;;
    esac
    echo "Generated ${pkg} in ${out_dir}/${pkg}"
  done
}

run_namcap_check() {
  local pkgbuild="$1"
  local pkg_file="${2:-}"
  if ! command -v namcap >/dev/null 2>&1; then
    return 0
  fi

  local out
  if [[ -n "$pkg_file" ]]; then
    out="$(namcap "$pkgbuild" "$pkg_file" 2>&1 || true)"
  else
    out="$(namcap "$pkgbuild" 2>&1 || true)"
  fi
  if [[ -n "$out" ]]; then
    printf '%s\n' "$out"
  fi
  if printf '%s\n' "$out" | grep -qE '^[^ ]+( \([^)]+\))? E:'; then
    echo "Error: namcap reported errors." >&2
    exit 1
  fi
}

cmd_verify() {
  require_cmd makepkg diff
  local out_dir=""
  local bin_pkg=""
  local packages=()

  while (($# > 0)); do
    case "$1" in
      --out-dir)
        out_dir="${2:-}"
        shift 2
        ;;
      --bin-pkg)
        bin_pkg="${2:-}"
        shift 2
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      --)
        shift
        packages+=("$@")
        break
        ;;
      -*)
        echo "Error: unknown option '$1' for verify." >&2
        exit 1
        ;;
      *)
        packages+=("$1")
        shift
        ;;
    esac
  done

  if [[ -z "$out_dir" ]]; then
    echo "Error: --out-dir is required for verify." >&2
    exit 1
  fi
  out_dir="$(abs_path "$out_dir")"
  if [[ -n "$bin_pkg" ]]; then
    bin_pkg="$(abs_path "$bin_pkg")"
  fi
  if ((${#packages[@]} == 0)); then
    packages=("${DEFAULT_PACKAGES[@]}")
  fi

  local pkg pkg_dir expected
  for pkg in "${packages[@]}"; do
    validate_package_name "$pkg"
    pkg_dir="${out_dir}/${pkg}"
    if [[ ! -f "${pkg_dir}/PKGBUILD" || ! -f "${pkg_dir}/.SRCINFO" ]]; then
      echo "Error: missing PKGBUILD or .SRCINFO in ${pkg_dir}." >&2
      exit 1
    fi

    echo "Verifying .SRCINFO for ${pkg}..."
    expected="$(cd "$pkg_dir" && makepkg --printsrcinfo)"
    diff -u "${pkg_dir}/.SRCINFO" <(printf '%s\n' "$expected")

    echo "Running namcap on ${pkg}/PKGBUILD..."
    run_namcap_check "${pkg_dir}/PKGBUILD"

    if [[ "$pkg" == "gemini-desktop-linux-bin" && -n "$bin_pkg" ]]; then
      require_cmd bsdtar tar
      if [[ ! -f "$bin_pkg" ]]; then
        echo "Error: --bin-pkg file not found: ${bin_pkg}" >&2
        exit 1
      fi
      local bin_meta
      bin_meta="$(
        bash -euo pipefail -c '
          CARCH=x86_64
          # shellcheck disable=SC1090
          source "$1"
          printf "BIN_PKGVER=%q\n" "$pkgver"
          printf "BIN_PKGREL=%q\n" "$pkgrel"
          printf "BIN_SRC_NAME=%q\n" "${source[0]%%::*}"
        ' _ "${pkg_dir}/PKGBUILD"
      )"
      eval "$bin_meta"

      local tmp_root
      tmp_root="$(mktemp -d "${out_dir}/.verify-bin.XXXXXX")"
      mkdir -p "${tmp_root}/srcdest" "${tmp_root}/build" "${tmp_root}/pkgdest"
      cp "$bin_pkg" "${tmp_root}/srcdest/${BIN_SRC_NAME}"

      echo "Test-building gemini-desktop-linux-bin with local ${bin_pkg}..."
      (
        cd "$pkg_dir"
        SRCDEST="${tmp_root}/srcdest" \
        BUILDDIR="${tmp_root}/build" \
        PKGDEST="${tmp_root}/pkgdest" \
        makepkg -f --nodeps --clean --noconfirm
      )

      local built_pkg="${tmp_root}/pkgdest/gemini-desktop-linux-bin-${BIN_PKGVER}-${BIN_PKGREL}-x86_64.pkg.tar.zst"
      if [[ ! -f "$built_pkg" ]]; then
        echo "Error: expected built bin package not found at ${built_pkg}." >&2
        rm -rf "$tmp_root"
        exit 1
      fi

      local pkg_list
      pkg_list="$(tar --zstd -tf "$built_pkg")"
      if ! printf '%s\n' "$pkg_list" | grep -qx 'usr/share/licenses/gemini-desktop-linux-bin/LICENSE'; then
        echo "Error: missing LICENSE under usr/share/licenses/gemini-desktop-linux-bin/." >&2
        rm -rf "$tmp_root"
        exit 1
      fi
      if ! printf '%s\n' "$pkg_list" | grep -qx 'usr/share/doc/gemini-desktop-linux-bin/README.md'; then
        echo "Error: missing README.md under usr/share/doc/gemini-desktop-linux-bin/." >&2
        rm -rf "$tmp_root"
        exit 1
      fi
      if printf '%s\n' "$pkg_list" | grep -qE '^usr/.*\.(PKGINFO|BUILDINFO|MTREE)$'; then
        echo "Error: unexpected package metadata files extracted under usr/." >&2
        rm -rf "$tmp_root"
        exit 1
      fi

      echo "Running namcap on built ${built_pkg}..."
      run_namcap_check "${pkg_dir}/PKGBUILD" "$built_pkg"
      rm -rf "$tmp_root"
    fi
  done
}

cmd_push() {
  require_cmd git makepkg diff find
  local out_dir=""
  local work_dir="${REPO_ROOT}/.tmp/aur-publish"
  local msg=""
  local packages=()

  while (($# > 0)); do
    case "$1" in
      --out-dir)
        out_dir="${2:-}"
        shift 2
        ;;
      --work-dir)
        work_dir="${2:-}"
        shift 2
        ;;
      --msg)
        msg="${2:-}"
        shift 2
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      --)
        shift
        packages+=("$@")
        break
        ;;
      -*)
        echo "Error: unknown option '$1' for push." >&2
        exit 1
        ;;
      *)
        packages+=("$1")
        shift
        ;;
    esac
  done

  if [[ -z "$out_dir" ]]; then
    echo "Error: --out-dir is required for push." >&2
    exit 1
  fi
  out_dir="$(abs_path "$out_dir")"
  work_dir="$(abs_path "$work_dir")"
  if ((${#packages[@]} == 0)); then
    packages=("${DEFAULT_PACKAGES[@]}")
  fi

  mkdir -p "$work_dir"

  local pkg pkg_dir remote repo_dir
  for pkg in "${packages[@]}"; do
    validate_package_name "$pkg"
    pkg_dir="${out_dir}/${pkg}"
    if [[ ! -f "${pkg_dir}/PKGBUILD" || ! -f "${pkg_dir}/.SRCINFO" ]]; then
      echo "Error: missing PKGBUILD or .SRCINFO in ${pkg_dir}." >&2
      exit 1
    fi

    remote="${AUR_REMOTE_BASE}/${pkg}.git"
    repo_dir="${work_dir}/${pkg}"

    echo "Syncing ${pkg} -> ${remote}..."
    if [[ ! -d "${repo_dir}/.git" ]]; then
      rm -rf "$repo_dir"
      git clone "$remote" "$repo_dir"
    else
      git -C "$repo_dir" remote set-url origin "$remote"
      git -C "$repo_dir" fetch origin
    fi

    (
      cd "$repo_dir"
      if git rev-parse --verify HEAD >/dev/null 2>&1; then
        if git rev-parse --verify origin/master >/dev/null 2>&1; then
          git checkout -B master origin/master
        else
          git checkout -B master
        fi
      else
        git symbolic-ref HEAD refs/heads/master
      fi

      find . -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
      cp "${pkg_dir}/PKGBUILD" ./PKGBUILD
      cp "${pkg_dir}/.SRCINFO" ./.SRCINFO

      local unexpected
      unexpected="$(find . -mindepth 1 -maxdepth 1 ! -name '.git' ! -name 'PKGBUILD' ! -name '.SRCINFO')"
      if [[ -n "$unexpected" ]]; then
        echo "Error: unexpected files in AUR repo ${pkg}: ${unexpected}" >&2
        exit 1
      fi

      diff -u .SRCINFO <(makepkg --printsrcinfo)

      if [[ -n "$(git status --porcelain)" ]]; then
        local ver rel commit_msg
        ver="$(awk -F' = ' '$1 ~ /^[[:space:]]*pkgver$/ {print $2; exit}' .SRCINFO)"
        rel="$(awk -F' = ' '$1 ~ /^[[:space:]]*pkgrel$/ {print $2; exit}' .SRCINFO)"
        commit_msg="Update to ${ver}-${rel}"
        if [[ -n "$msg" ]]; then
          commit_msg="${commit_msg}: ${msg}"
        fi
        git add PKGBUILD .SRCINFO
        git commit -m "$commit_msg"
        git push -u origin master
        echo "Pushed ${pkg} (${ver}-${rel}) to AUR master."
      else
        echo "AUR repository ${pkg} is already up to date."
      fi
    )
  done
}

main() {
  if (($# < 1)); then
    usage >&2
    exit 1
  fi

  local subcmd="$1"
  shift
  case "$subcmd" in
    generate) cmd_generate "$@" ;;
    verify) cmd_verify "$@" ;;
    push) cmd_push "$@" ;;
    -h|--help) usage ;;
    *)
      echo "Error: unknown subcommand '$subcmd'." >&2
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
