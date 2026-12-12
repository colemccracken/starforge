#!/usr/bin/env bash
set -euo pipefail

# The Vercel build image provides Node and make. Install only the Rust
# toolchain needed to build the browser engine.
if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs |
    sh -s -- -y --profile minimal --default-toolchain none --no-modify-path
  export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
fi
export RUSTUP_TOOLCHAIN=1.94.0
rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal --target wasm32-unknown-unknown --no-self-update

# The Makefile builds offline, including on a fresh Vercel builder.
cargo fetch --locked --target wasm32-unknown-unknown
make wasm-smoke web-release

# Git builds look for the Build Output API at the repository root.
mkdir -p .vercel/output
cp -R web/.vercel/output/. .vercel/output/
