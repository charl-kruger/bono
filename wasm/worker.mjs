// A Cloudflare Workers style module (export default { fetch }) that runs bono compiled to wasm.
// The wasm takes raw HTTP/1.1 request bytes and returns raw response bytes; this shim converts.
import wasmBytes from './bono.wasm.bin.js'

const { instance } = await WebAssembly.instantiate(wasmBytes, {})
const e = instance.exports
e.__wasm_call_ctors()
const enc = new TextEncoder()
const dec = new TextDecoder()
let outCap = 64 * 1024
let outPtr = e.blood_alloc(outCap, 16) >>> 0

async function toRaw(request) {
  const url = new URL(request.url)
  const body = request.method === 'GET' || request.method === 'HEAD' ? new Uint8Array(0) : new Uint8Array(await request.arrayBuffer())
  let head = `${request.method} ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.host}\r\n`
  for (const [k, v] of request.headers) {
    if (k === 'host' || k === 'content-length' || k === 'transfer-encoding') continue
    head += `${k}: ${v}\r\n`
  }
  if (body.length) head += `Content-Length: ${body.length}\r\n`
  head += '\r\n'
  const h = enc.encode(head)
  const raw = new Uint8Array(h.length + body.length)
  raw.set(h, 0)
  raw.set(body, h.length)
  return raw
}

function call(raw) {
  const inPtr = e.blood_alloc(raw.length || 1, 16) >>> 0
  new Uint8Array(e.memory.buffer, inPtr, raw.length).set(raw)
  let n = e.bono_handle(inPtr, raw.length, outPtr, outCap)
  if (n < 0) {
    e.blood_free(outPtr, outCap)
    outCap = -n * 2
    outPtr = e.blood_alloc(outCap, 16) >>> 0
    n = e.bono_handle(inPtr, raw.length, outPtr, outCap)
  }
  e.blood_free(inPtr, raw.length || 1)
  return new Uint8Array(e.memory.buffer, outPtr, n).slice()
}

function fromRaw(bytes) {
  let i = 0
  while (!(bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10)) i++
  const lines = dec.decode(bytes.subarray(0, i)).split('\r\n')
  const status = Number(lines[0].slice(9, 12))
  const headers = new Headers()
  for (const line of lines.slice(1)) {
    const c = line.indexOf(':')
    const k = line.slice(0, c).toLowerCase()
    if (k === 'date' || k === 'connection' || k === 'content-length') continue
    headers.append(k, line.slice(c + 1).trim())
  }
  const body = bytes.subarray(i + 4)
  return new Response(status === 204 || status === 304 ? null : body, { status, headers })
}

export default {
  async fetch(request) {
    return fromRaw(call(await toRaw(request)))
  },
}
