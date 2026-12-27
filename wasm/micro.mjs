import fs from 'node:fs'
const { instance } = await WebAssembly.instantiate(fs.readFileSync('bono.wasm'), {})
const e = instance.exports; e.__wasm_call_ctors()
const raw = new TextEncoder().encode('GET /id/1?name=bun HTTP/1.1\r\nHost: x\r\nUser-Agent: t\r\n\r\n')
const ip = e.blood_alloc(raw.length, 16) >>> 0, op = e.blood_alloc(65536, 16) >>> 0
new Uint8Array(e.memory.buffer, ip, raw.length).set(raw)
for (let i = 0; i < 20000; i++) e.bono_handle(ip, raw.length, op, 65536)
const N = 100000, t = performance.now()
for (let i = 0; i < N; i++) e.bono_handle(ip, raw.length, op, 65536)
console.log('wasm bono_handle per call (us):', ((performance.now() - t) * 1000 / N).toFixed(2))
