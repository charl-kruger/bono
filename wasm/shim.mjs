// The JS side of bono on WebAssembly: turns a fetch `Request` into raw HTTP/1.1 bytes written
// straight into wasm memory, calls bono, and turns bono's compact answer into a `Response`.
// `createFetch(instance)` works on any runtime with WebAssembly and the fetch API: Workers, Bun,
// Deno, Node. worker.mjs is the Cloudflare Workers entry.

const enc = new TextEncoder()
const dec = new TextDecoder()

export function createFetch(instance, entry = 'bono_handle') {
  const e = instance.exports
  const handle = e[entry]
  if (e.__wasm_call_ctors) e.__wasm_call_ctors()
  let inCap = 16 * 1024
  let inPtr = e.blood_alloc(inCap, 16) >>> 0
  // Most answers fit in 1 MiB. A bigger one is answered again into a bigger buffer, so handlers
  // that change state should keep their answers under this size.
  let outCap = 1024 * 1024
  let outPtr = e.blood_alloc(outCap, 16) >>> 0
  let mem = new Uint8Array(e.memory.buffer)
  // The headers the app reads (App.reads_headers), or null for all of them. Reading a few by name
  // is much cheaper than walking every header, above all on requests a server hands over.
  let wanted = null
  const plan = e[entry + '_headers']
  if (plan) {
    const n = plan(outPtr, outCap)
    const text = n > 0 ? dec.decode(new Uint8Array(e.memory.buffer, outPtr, n)) : ''
    if (text !== '*') wanted = text.split('\n').filter((h) => h && h !== 'content-length' && h !== 'transfer-encoding' && h !== 'host')
  }
  // The last content type, kept as bytes and text, so the common case decodes nothing.
  let ctBytes = new Uint8Array(0)
  let ctText = ''

  function memory() {
    if (mem.buffer !== e.memory.buffer) mem = new Uint8Array(e.memory.buffer)
    return mem
  }

  function answer(len) {
    let n = handle(inPtr, len, outPtr, outCap)
    if (n < 0) {
      e.blood_free(outPtr, outCap)
      outCap = -n * 2
      outPtr = e.blood_alloc(outCap, 16) >>> 0
      n = handle(inPtr, len, outPtr, outCap)
    }
    const [body, init] = parts(memory(), outPtr, n)
    return init ? new Response(body, init) : new Response(body)
  }

  // Reads one compact answer at `o` of length `n` into a body and a Response init, or a null
  // init when `new Response(body)` alone gives the same answer.
  function parts(m, o, n) {
    const status = m[o] | (m[o + 1] << 8)
    const ctLen = m[o + 2] | (m[o + 3] << 8)
    const hLen = m[o + 4] | (m[o + 5] << 8) | (m[o + 6] << 16) | (m[o + 7] << 24)
    let at = o + 8
    let same = ctLen === ctBytes.length
    for (let i = 0; same && i < ctLen; i++) same = m[at + i] === ctBytes[i]
    if (!same) {
      ctBytes = m.slice(at, at + ctLen)
      ctText = dec.decode(ctBytes)
    }
    at += ctLen
    const end = o + n
    if (status === 204 || status === 304) return [null, { status, headers: headersOf(m, at, hLen) }]
    // Text bodies go to Response as strings, which runtimes build faster than byte arrays.
    const text = ctText.startsWith('text/') || ctText.includes('json')
    const body = text ? textOf(m, at + hLen, end) : m.slice(at + hLen, end)
    // Plain text with nothing else set is exactly what `new Response(string)` makes by itself.
    if (status === 200 && hLen === 0 && text && ctText.startsWith('text/plain')) return [body, null]
    return [body, { status, headers: headersOf(m, at, hLen) }]
  }

  // Short ASCII bodies are built by hand, which beats TextDecoder's call cost for a few bytes.
  function textOf(m, from, to) {
    if (to - from > 32) return dec.decode(m.subarray(from, to))
    let s = ''
    for (let i = from; i < to; i++) {
      const c = m[i]
      if (c > 127) return dec.decode(m.subarray(from, to))
      s += String.fromCharCode(c)
    }
    return s
  }

  // The last header lines, kept as bytes and as parsed pairs, for the same reason.
  let hBytes = new Uint8Array(0)
  let hPairs = []

  function headersOf(m, at, hLen) {
    const headers = ctBytes.length ? { 'content-type': ctText } : {}
    if (hLen) {
      let same = hLen === hBytes.length
      for (let i = 0; same && i < hLen; i++) same = m[at + i] === hBytes[i]
      if (!same) {
        hBytes = m.slice(at, at + hLen)
        hPairs = []
        for (const line of dec.decode(hBytes).split('\r\n')) {
          const c = line.indexOf(':')
          if (c > 0) hPairs.push(line.slice(0, c).toLowerCase(), line.slice(c + 1).trim())
        }
      }
      for (let i = 0; i < hPairs.length; i += 2) {
        const k = hPairs[i]
        headers[k] = k in headers ? headers[k] + ', ' + hPairs[i + 1] : hPairs[i + 1]
      }
    }
    return headers
  }

  function write(head, body) {
    const need = head.length * 3 + (body ? body.length : 0)
    if (need > inCap) {
      e.blood_free(inPtr, inCap)
      inCap = need * 2
      inPtr = e.blood_alloc(inCap, 16) >>> 0
    }
    const m = memory()
    const { written } = enc.encodeInto(head, m.subarray(inPtr, inPtr + inCap))
    if (body) m.set(body, inPtr + written)
    return written + (body ? body.length : 0)
  }

  function headOf(request, bodyLen) {
    const url = request.url
    const p = url.indexOf('/', url.indexOf('//') + 2)
    let s = request.method + ' ' + (p < 0 ? '/' : url.slice(p)) + ' HTTP/1.1\r\n'
    const hs = request.headers
    if (wanted) {
      // The host comes from the URL, and content-type only matters when there is a body.
      for (let i = 0; i < wanted.length; i++) {
        const k = wanted[i]
        if (k === 'content-type' && !bodyLen) continue
        const v = hs.get(k)
        if (v !== null) s += k + ': ' + v + '\r\n'
      }
    } else {
      for (const [k, v] of hs) {
        if (k === 'content-length' || k === 'transfer-encoding' || k === 'host') continue
        s += k + ': ' + v + '\r\n'
      }
    }
    s += 'host: ' + url.slice(url.indexOf('//') + 2, p < 0 ? url.length : p) + '\r\n'
    if (bodyLen) s += 'content-length: ' + bodyLen + '\r\n'
    return s + '\r\n'
  }

  // Fixed answers (App.fixed_table): GETs with no query whose answer can never change are
  // answered here from a copy made once, without calling into wasm.
  const fixed = new Map()
  const table = e[entry + '_fixed']
  if (table) {
    let n = table(outPtr, outCap)
    if (n > 0) {
      const m = memory().slice(outPtr, outPtr + n)
      let at = 0
      while (at < n) {
        const pl = m[at] | (m[at + 1] << 8)
        const path = dec.decode(m.subarray(at + 2, at + 2 + pl))
        at += 2 + pl
        const al = m[at] | (m[at + 1] << 8) | (m[at + 2] << 16) | (m[at + 3] << 24)
        at += 4
        const [body, init] = parts(m, at, al)
        at += al
        // Byte bodies are copied per answer, since a Response may take over its buffer.
        fixed.set(path, typeof body === 'string' || body === null ? [body, init, false] : [body, init, true])
      }
    }
  }

  return function fetch(request) {
    const m = request.method
    if (m === 'GET' && fixed.size) {
      const url = request.url
      const p = url.indexOf('/', url.indexOf('//') + 2)
      if (p >= 0 && url.indexOf('?', p) < 0) {
        const hit = fixed.get(url.slice(p))
        if (hit) {
          const body = hit[2] ? hit[0].slice() : hit[0]
          return hit[1] ? new Response(body, hit[1]) : new Response(body)
        }
      }
    }
    if (m === 'GET' || m === 'HEAD' || request.body === null) {
      return answer(write(headOf(request, 0), null))
    }
    // `bytes()` (Bun, newer Workers and Node) skips the ArrayBuffer wrapper.
    if (typeof request.bytes === 'function') {
      return request.bytes().then((body) => answer(write(headOf(request, body.length), body)))
    }
    return request.arrayBuffer().then((buf) => {
      const body = new Uint8Array(buf)
      return answer(write(headOf(request, body.length), body))
    })
  }
}
