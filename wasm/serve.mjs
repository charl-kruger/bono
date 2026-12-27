// Serves worker.mjs with Bun.serve, as a stand-in for a local Workers runtime.
import worker from './worker.mjs'
Bun.serve({ port: Number(process.env.PORT ?? 3003), fetch: (r) => worker.fetch(r) })
console.log('wasm worker on', process.env.PORT ?? 3003)
