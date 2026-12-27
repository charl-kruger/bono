#!/bin/sh
# Builds bono for wasm and inlines it for worker.mjs, which imports it as a module.
set -e
cd "$(dirname "$0")/.."
blood build --target wasm32-unknown-unknown --emit cdylib --release -o wasm/bono.wasm
node -e 'const fs=require("fs");const b=fs.readFileSync("wasm/bono.wasm");fs.writeFileSync("wasm/bono.wasm.bin.js","export default Uint8Array.from(atob(\""+b.toString("base64")+"\"), c => c.charCodeAt(0))\n")'
