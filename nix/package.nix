{
  lib,
  stdenvNoCC,
  fetchurl,
  rustPlatform,
  buildGoModule,
  _7zz,
  asar,
  ast-grep,
  nodejs,
  pkg-config,
  at-spi2-core,
  glib,
  electron_44,
  bash,
  xdg-utils,
  bubblewrap,
  coreutils,
  python3,
  enableBubblewrap ? true,
  extraArgs ? [ ],
  extraRuntimePackages ? [ ],
  version ? null,
  crxUrl ? null,
  crxSha256 ? null,
}:
let
  pkgbuildLines = lib.splitString "\n" (builtins.readFile ../gemini-desktop-bin/PKGBUILD);

  firstMatch =
    regex:
    let
      hits = lib.filter (x: x != null) (map (line: builtins.match regex line) pkgbuildLines);
    in
    if hits == [ ] then null else builtins.head (builtins.head hits);

  parsedVersion = firstMatch ''pkgver=([^[:space:]#]+)'';
  parsedCrxUrlTemplate = firstMatch ''[[:space:]]*"Gemini-[$][{]pkgver[}]\.crx3::([^"]+)".*'';
  parsedCrxSha256 = firstMatch ''sha256sums=\('([0-9a-f]{64})'.*'';

  finalVersion =
    if version != null then
      version
    else
      assert lib.assertMsg (parsedVersion != null) "Failed to parse pkgver from gemini-desktop-bin/PKGBUILD";
      parsedVersion;

  finalCrxUrl =
    if crxUrl != null then
      crxUrl
    else
      assert lib.assertMsg (
        parsedCrxUrlTemplate != null
      ) "Failed to parse CRX3 URL from gemini-desktop-bin/PKGBUILD";
      builtins.replaceStrings [ "\${pkgver}" ] [ finalVersion ] parsedCrxUrlTemplate;

  finalCrxSha256 =
    if crxSha256 != null then
      crxSha256
    else
      assert lib.assertMsg (
        parsedCrxSha256 != null
      ) "Failed to parse CRX3 sha256 from gemini-desktop-bin/PKGBUILD";
      parsedCrxSha256;

  crx = fetchurl {
    name = "Gemini-${finalVersion}.crx3";
    url = finalCrxUrl;
    sha256 = finalCrxSha256;
  };

  geminiNative = rustPlatform.buildRustPackage {
    pname = "gemini-native-linux";
    version = finalVersion;

    src = lib.fileset.toSource {
      root = ../gemini-desktop-bin;
      fileset = lib.fileset.unions [
        ../gemini-desktop-bin/Cargo.toml
        ../gemini-desktop-bin/Cargo.lock
        ../gemini-desktop-bin/build.rs
        ../gemini-desktop-bin/native.rs
        ../gemini-desktop-bin/native-a11y.rs
        ../gemini-desktop-bin/native-x11.rs
      ];
    };

    cargoLock.lockFile = ../gemini-desktop-bin/Cargo.lock;

    nativeBuildInputs = [ pkg-config ];
    buildInputs = [
      at-spi2-core
      glib
    ];

    installPhase = ''
      runHook preInstall
      lib_path="$(find target -path '*/release/libgemini_native.so' -print -quit)"
      if [ -z "$lib_path" ]; then
        echo "Error: libgemini_native.so not found under target/" >&2
        exit 1
      fi
      install -Dm755 "$lib_path" "$out/lib/gemini_native.node"
      runHook postInstall
    '';

    meta = {
      description = "Native Linux N-API addon for Gemini Desktop";
      license = lib.licenses.mit;
      platforms = [ "x86_64-linux" ];
    };
  };

  geminiConnector = buildGoModule {
    pname = "gemini-connector";
    version = finalVersion;

    src = lib.fileset.toSource {
      root = ../gemini-desktop-bin/connector;
      fileset = ../gemini-desktop-bin/connector;
    };

    vendorHash = "sha256-0hZHgo149r9e/srzlR3CF1QnUN938xGysXCVCLusTns=";

    env.CGO_ENABLED = 0;
    subPackages = [ "cmd/gemini-connector" ];
    ldflags = [
      "-s"
      "-w"
    ];

    nativeCheckInputs = [ python3 ];
    postCheck = ''
      go test ./internal/...
    '';

    meta = {
      description = "Local Tasks connector for Gemini Desktop Linux";
      license = lib.licenses.mit;
      platforms = [ "x86_64-linux" ];
    };
  };

  appSrc = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../gemini-desktop-bin/prepare.cjs
      ../gemini-desktop-bin/linux-patches.json
      ../gemini-desktop-bin/linux.cjs
      ../gemini-desktop-bin/linux-auth.cjs
      ../gemini-desktop-bin/linux-userscripts.cjs
      ../gemini-desktop-bin/linux-settings-userscripts.js
      ../gemini-desktop-bin/linux-userscripts.test.cjs
      ../gemini-desktop-bin/linux-render-throttle.test.cjs
      ../gemini-desktop-bin/com.google.Gemini.desktop
      ../gemini-desktop-bin/LICENSE
      ../gemini-desktop-bin/UPSTREAM-NOTICE
      ../userscripts
      ../README.md
    ];
  };

  runtimePath = lib.makeBinPath (
    [
      xdg-utils
      coreutils
    ]
    ++ lib.optional enableBubblewrap bubblewrap
    ++ extraRuntimePackages
  );

  extraArgsShell = lib.escapeShellArgs extraArgs;
in
stdenvNoCC.mkDerivation {
  pname = "gemini-desktop-linux";
  version = finalVersion;

  dontUnpack = true;

  nativeBuildInputs = [
    _7zz
    asar
    ast-grep
    nodejs
  ];

  buildPhase = ''
    runHook preBuild

    mkdir -p installer payload
    7zz x -y "${crx}" -oinstaller \
      "GeminiSetup-teamfood-${finalVersion}_uncompressed.exe" >/dev/null
    7zz x -y "installer/GeminiSetup-teamfood-${finalVersion}_uncompressed.exe" -opayload \
      "app-${finalVersion}/resources/*" "app-${finalVersion}/GEMINI_BUILD_INFO.txt" >/dev/null
    asar extract "payload/app-${finalVersion}/resources/app.asar" app
    rm -f app/src/gemini_native.node app/assets/icon.ico

    GEMINI_PKGVER="${finalVersion}" node "${appSrc}/gemini-desktop-bin/prepare.cjs" \
      "$PWD/app" "${appSrc}/gemini-desktop-bin/linux-patches.json"

    install -Dm644 "${appSrc}/gemini-desktop-bin/linux.cjs" app/src/linux.cjs
    install -Dm644 "${appSrc}/gemini-desktop-bin/linux-auth.cjs" app/src/linux-auth.cjs
    install -Dm644 "${appSrc}/gemini-desktop-bin/linux-userscripts.cjs" app/src/linux-userscripts.cjs
    install -Dm644 "${appSrc}/gemini-desktop-bin/linux-settings-userscripts.js" \
      app/src/settings/linux-settings-userscripts.js

    for builtin in "${appSrc}/userscripts/"*.js; do
      [ -f "$builtin" ] || continue
      install -Dm644 "$builtin" "app/userscripts/$(basename "$builtin")"
    done

    install -Dm755 "${geminiNative}/lib/gemini_native.node" app/src/gemini_native.node
    install -Dm755 "${geminiConnector}/bin/gemini-connector" app/gemini-connector

    runHook postBuild
  '';

  doCheck = true;
  checkPhase = ''
    runHook preCheck

    node --check app/src/main.js
    node --check app/src/linux.cjs
    node --check app/src/linux-auth.cjs
    node --check app/src/linux-userscripts.cjs
    node --check app/src/settings/linux-settings-userscripts.js
    for builtin in app/userscripts/*.js; do
      [ -f "$builtin" ] || continue
      node --check "$builtin"
    done

    node --test "${appSrc}/gemini-desktop-bin/linux-userscripts.test.cjs"
    node --test "${appSrc}/gemini-desktop-bin/linux-render-throttle.test.cjs"

    HOME="$TMPDIR" ELECTRON_RUN_AS_NODE=1 "${electron_44}/bin/electron" -e '
const addon = require(process.argv[1]);
const ping = addon.ping();
if (ping !== "gemini-native-linux") {
  throw new Error("Unexpected gemini_native.node ping: " + ping);
}
console.log("N-API check OK:", ping, "electron=" + process.versions.electron);
' "$PWD/app/src/gemini_native.node"

    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall

    mkdir -p "$out/lib/gemini-desktop" "$out/bin"
    cp -a app/. "$out/lib/gemini-desktop/"

    install -Dm644 "${appSrc}/gemini-desktop-bin/com.google.Gemini.desktop" \
      "$out/share/applications/com.google.Gemini.desktop"
    install -Dm644 app/assets/icon.png \
      "$out/share/icons/hicolor/256x256/apps/gemini-desktop.png"
    install -Dm644 "${appSrc}/gemini-desktop-bin/LICENSE" \
      "$out/share/licenses/gemini-desktop-linux/LICENSE"
    install -Dm644 "${appSrc}/gemini-desktop-bin/UPSTREAM-NOTICE" \
      "$out/share/licenses/gemini-desktop-linux/UPSTREAM-NOTICE"
    install -Dm644 "${appSrc}/README.md" \
      "$out/share/doc/gemini-desktop-linux/README.md"

    cat > "$out/bin/gemini-desktop" <<'EOF'
#!@bash@/bin/bash
# SPDX-License-Identifier: MIT
set -e

config_home="''${XDG_CONFIG_HOME:-$HOME/.config}"
flags_file="''${config_home}/gemini-desktop-flags.conf"
flags=()
if [[ -r $flags_file ]]; then
    while IFS= read -r flag || [[ -n $flag ]]; do
        if [[ $flag =~ ^[[:space:]]*$ || $flag =~ ^[[:space:]]*\# ]]; then
            continue
        fi
        flags+=("$flag")
    done < "$flags_file"
fi

has_user_data_dir=0
has_ozone_platform=0
has_wayland_ime=0
for arg in "''${flags[@]}" "$@"; do
    case "$arg" in
        --user-data-dir|--user-data-dir=*)
            has_user_data_dir=1
            ;;
        --ozone-platform|--ozone-platform=*|--ozone-platform-hint|--ozone-platform-hint=*)
            has_ozone_platform=1
            ;;
        --enable-wayland-ime|--disable-wayland-ime)
            has_wayland_ime=1
            ;;
    esac
done

user_data_args=()
if [[ $has_user_data_dir -eq 0 ]]; then
    user_data_args+=("--user-data-dir=''${config_home}/gemini-desktop/electron")
fi

ozone_args=()
if [[ -n "''${NIXOS_OZONE_WL:-}" && "''${NIXOS_OZONE_WL}" != "0" ]]; then
    if [[ $has_ozone_platform -eq 0 ]]; then
        ozone_args+=("--ozone-platform-hint=auto")
    fi
    if [[ $has_wayland_ime -eq 0 ]]; then
        ozone_args+=("--enable-wayland-ime")
    fi
fi

extra_nix_args=(@extraArgs@)

export PATH="''${PATH:+$PATH:}@runtimePath@"
export ELECTRON_FORCE_IS_PACKAGED=true
exec "''${GEMINI_ELECTRON:-@electron@/bin/electron}" "@out@/lib/gemini-desktop" \
    "''${user_data_args[@]}" "''${ozone_args[@]}" "''${extra_nix_args[@]}" "''${flags[@]}" "$@"
EOF
    substituteInPlace "$out/bin/gemini-desktop" \
      --replace-fail "@bash@" "${bash}" \
      --replace-fail "@extraArgs@" "${extraArgsShell}" \
      --replace-fail "@runtimePath@" "${runtimePath}" \
      --replace-fail "@electron@" "${electron_44}" \
      --replace-fail "@out@" "$out"
    chmod 755 "$out/bin/gemini-desktop"

    runHook postInstall
  '';

  passthru = {
    inherit geminiNative geminiConnector;
    electron = electron_44;
  };

  meta = {
    description = "Unofficial Linux port of the official Google Gemini desktop app";
    homepage = "https://github.com/xxnuo/gemini-desktop-linux";
    license = [
      lib.licenses.unfree
      lib.licenses.mit
    ];
    platforms = [ "x86_64-linux" ];
    mainProgram = "gemini-desktop";
  };
}
