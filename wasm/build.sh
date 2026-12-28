#!/bin/sh
# Builds bono for wasm: wasm/bono.wasm, imported by worker.mjs (Workers) and local.mjs (Bun, Node).
set -e
cd "$(dirname "$0")/.."
blood build --target wasm32-unknown-unknown --emit cdylib --release --opt ${OPT:-3} --lto full -o wasm/bono.wasm
