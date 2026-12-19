{
  description = "Unofficial Linux port of the official Google Gemini desktop app";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    {
      self,
      nixpkgs,
    }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs {
        inherit system;
        config.allowUnfree = true;
      };
      gemini-desktop-linux = pkgs.callPackage ./nix/package.nix { };
    in
    {
      packages.${system} = {
        inherit gemini-desktop-linux;
        default = gemini-desktop-linux;
      };

      apps.${system}.default = {
        type = "app";
        program = pkgs.lib.getExe gemini-desktop-linux;
      };

      overlays.default = final: _prev: {
        gemini-desktop-linux = final.callPackage ./nix/package.nix { };
      };

      nixosModules.default = import ./nix/module.nix;

      devShells.${system}.default = pkgs.mkShell {
        nativeBuildInputs = with pkgs; [
          pkg-config
          cargo
          rustc
          clippy
          go
          nodejs
          ast-grep
          asar
          _7zz
          (pkgs.writeShellScriptBin "7z" ''exec ${pkgs._7zz}/bin/7zz "$@"'')
          bubblewrap
          xdg-utils
          python3
          electron_44
          gnumake
          git
          curl
          unzip
        ];
        buildInputs = with pkgs; [
          at-spi2-core
          glib
        ];
        GEMINI_ELECTRON = "${pkgs.electron_44}/bin/electron";
      };

      checks.${system}.package = gemini-desktop-linux;
    };
}
