// The same shim for Bun, Node and Deno, which can't import .wasm as a module: reads and compiles
// bono.wasm, then exports a Workers-style `{ fetch }`.
import { readFileSync } from 'node:fs'
import { createFetch } from './shim.mjs'

const mod = new WebAssembly.Module(readFileSync(new URL('./bono.wasm', import.meta.url)))
// BONO_APP=plain serves Hono's three benchmark routes with nothing else on.
const entry = process.env.BONO_APP === 'plain' ? 'bono_plain' : 'bono_handle'
export default { fetch: createFetch(new WebAssembly.Instance(mod, {}), entry) }
