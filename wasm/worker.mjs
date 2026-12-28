// The Cloudflare Workers entry: Workers imports a .wasm file as a compiled WebAssembly.Module.
import bono from './bono.wasm'
import { createFetch } from './shim.mjs'

const fetch = createFetch(new WebAssembly.Instance(bono, {}))

export default { fetch }
