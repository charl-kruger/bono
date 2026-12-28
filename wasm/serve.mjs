// Serves the wasm build with Bun.serve, as a stand-in for a local Workers runtime.
// BONO_APP=plain serves only Hono's three benchmark routes.
import app from './local.mjs'
Bun.serve({ port: Number(process.env.PORT ?? 3003), fetch: app.fetch })
console.log('bono wasm on', process.env.PORT ?? 3003)
