{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.gemini-desktop-linux;
in
{
  options.programs.gemini-desktop-linux = {
    enable = lib.mkEnableOption "Gemini Desktop for Linux";

    package = lib.mkOption {
      type = lib.types.package;
      default = pkgs.callPackage ./package.nix {
        inherit (cfg) enableBubblewrap extraArgs extraRuntimePackages;
      };
      defaultText = lib.literalExpression ''
        pkgs.callPackage ./package.nix {
          inherit (cfg) enableBubblewrap extraArgs extraRuntimePackages;
        }
      '';
      description = "The gemini-desktop-linux package to install.";
    };

    enableAtSpi = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether to enable AT-SPI2 for window context and text insertion support.";
    };

    enableBubblewrap = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Whether to include bubblewrap in the runtime PATH for sandboxed local command execution.";
    };

    extraArgs = lib.mkOption {
      type = lib.types.listOf lib.types.str;
      default = [ ];
      description = "Additional command-line arguments passed to Electron by the gemini-desktop wrapper.";
    };

    extraRuntimePackages = lib.mkOption {
      type = lib.types.listOf lib.types.package;
      default = [ ];
      description = "Extra packages appended to the gemini-desktop runtime PATH.";
    };
  };

  config = lib.mkIf cfg.enable {
    environment.systemPackages = [ cfg.package ];
    services.gnome.at-spi2-core.enable = lib.mkIf cfg.enableAtSpi (lib.mkDefault true);
  };
}
