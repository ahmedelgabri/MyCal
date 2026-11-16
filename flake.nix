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
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (pkgs: {
        # NoCC: the default stdenv on macOS injects its own Apple SDK and xcrun,
        # which would make Xcode's swiftc build the EventKit helper against them.
        default = pkgs.mkShellNoCC {
          packages = [
            # Same major as the Node bundled with Electron 45.
            pkgs.nodejs_24
            pkgs.pnpm
            # GitHub Actions linting; actionlint runs shellcheck on `run:` scripts when it is present.
            pkgs.actionlint
            pkgs.shellcheck
            pkgs.zizmor
          ];
        };
      });
    };
}
