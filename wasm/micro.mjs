// Calls the wasm exports in a loop with no HTTP or fetch objects: the cost of bono itself on wasm.
import fs from 'node:fs'
const e = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(new URL('./bono.wasm', import.meta.url))), {}).exports; e.__wasm_call_ctors()
const op = e.blood_alloc(1<<20, 16) >>> 0
function bench(name, fn, raw) {
  const r = new TextEncoder().encode(raw); const ip = e.blood_alloc(r.length, 16) >>> 0
  new Uint8Array(e.memory.buffer, ip, r.length).set(r)
  for (let i = 0; i < 20000; i++) fn(ip, r.length, op, 1<<20)
  const N = 200000, t = performance.now(); for (let i = 0; i < N; i++) fn(ip, r.length, op, 1<<20)
  console.log(name.padEnd(22), ((performance.now() - t) * 1000 / N).toFixed(3), 'us')
}
const ua = 'user-agent: Mozilla/5.0 (X11; Linux x86_64) bench\r\nhost: x\r\n\r\n'
bench('users', e.bono_handle, 'GET /users/7 HTTP/1.1\r\n' + ua)
bench('bad_input', e.bono_handle, 'GET /users/0 HTTP/1.1\r\n' + ua)
bench('not_found', e.bono_handle, 'GET /nope HTTP/1.1\r\n' + ua)
bench('plain root', e.bono_plain, 'GET / HTTP/1.1\r\n' + ua)
bench('plain id', e.bono_plain, 'GET /id/1?name=bun HTTP/1.1\r\n' + ua)
bench('plain json', e.bono_plain, 'POST /json HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: 17\r\n\r\n{"hello":"world"}')
