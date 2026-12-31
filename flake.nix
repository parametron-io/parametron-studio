{
  description = "Parametron Studio desktop client development environment";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
      # The Windows checks install the version from this file.
      rustVersion = (builtins.fromTOML (builtins.readFile ./rust-toolchain.toml)).toolchain.channel;
    in
    assert pkgs.lib.assertMsg (pkgs.rustc.version == rustVersion)
      "rust-toolchain.toml says Rust ${rustVersion}, but flake.lock brings ${pkgs.rustc.version}. Write ${pkgs.rustc.version} into rust-toolchain.toml.";
    {
      devShells.${system}.default = pkgs.mkShell {
        packages = [
          pkgs.rustc
          pkgs.cargo
          pkgs.rustfmt
          pkgs.clippy
          pkgs.nodejs
          pkgs.pnpm
          pkgs.python3
          pkgs.git
          pkgs.pkg-config
          pkgs.dbus
          pkgs.openssl
          pkgs.gtk3
          pkgs.webkitgtk_4_1
          pkgs.libsoup_3
          pkgs.xz
          pkgs.librsvg
          pkgs.glib
          pkgs.cairo
          pkgs.pango
          pkgs.gdk-pixbuf
          pkgs.atk
        ];

        shellHook = ''
          # Tauri CLI's native binding links against liblzma; expose the Nix
          # library path so CLI commands (info/icon/build) work inside the shell.
          export LD_LIBRARY_PATH=${pkgs.xz.out}/lib
          echo "Parametron Studio dev shell"
          echo "Rust: $(rustc --version)"
          echo "Cargo: $(cargo --version)"
          echo "Node: $(node --version)"
          echo "pnpm: $(pnpm --version)"
        '';
      };
    };
}
