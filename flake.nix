{
  description = "Personal desktop calendar with cross-account event blocking";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "aarch64-darwin"
        "x86_64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs systems (
          system:
          f (
            import nixpkgs {
              inherit system;
              # The 1Password CLI is not free software.
              config.allowUnfree = true;
            }
          )
        );
    in
    {
      devShells = forAllSystems (pkgs: {
        # NoCC: the default stdenv on macOS injects its own Apple SDK and xcrun,
        # which would make Xcode's swiftc build the EventKit helper against them.
        default = pkgs.mkShellNoCC {
          packages = [
            pkgs.nodejs_24
            pkgs.pnpm
            pkgs.cargo
            pkgs.rustc
            pkgs.rustfmt
            pkgs.ripgrep
            pkgs.jq
            # GitHub Actions linting; actionlint runs shellcheck on `run:` scripts when it is present.
            pkgs.actionlint
            pkgs.shellcheck
            pkgs.zizmor
            # Checks the signature of a MyCal Next update; see docs/RELEASING.md.
            pkgs.minisign
            # Reads the notarization key for a signed build on this Mac; see docs/RELEASING.md.
            pkgs._1password-cli
          ];
        };
      });
    };
}
