# Benchmarks

All numbers were measured on 27 Dec 2026 on one machine: 4 cores (Intel Xeon 2.1 GHz, AVX2), 15 GB RAM, Ubuntu 24.04, Blood 0.0.25, Bun 1.4.5, Hono 5.0.6 from source.

## Method

- Each server runs pinned to core 0 (`taskset -c 0`); the load tool runs on cores 1 to 3.
- `bench/load` is a small Go load generator: 64 keep-alive connections, one request in flight per connection, 2 s warm-up, 10 s measured. It is used for every server, so tool overhead is the same for all.
- The endpoints and app are Hono's own HTTP benchmark (`benchmarks/http-server/benchmark.ts`): `GET /` returns `Hi`, `GET /id/:id?name=bun` sets a header and returns the id and name, `POST /json` echoes `{"hello":"world"}`.
- Hono runs on Bun with `NODE_ENV=production` and its RegExpRouter, as in Hono's benchmark.
- "bono plain" serves only those three routes. "bono full" is the demo app: the same routes plus the firewall on every request, declared inputs, an after-middleware and the agent routes.
- Setup: `cd bench/load && go build -o load .`; link Hono's source as `bench/hono/hono-src` (for example `ln -s /path/to/hono/src bench/hono/hono-src`); build `bono-demo` at the repo root.
- `bench/run.sh PORT...` (run from `bench/`) reproduces the HTTP numbers; `bench/cold.py` the cold starts.

## HTTP

| Server | Endpoint | rps | mean ms | p50 ms | p99 ms |
|---|---|---|---|---|---|
| Hono on Bun | GET / | 161,794 | 0.395 | 0.364 | 0.904 |
| Hono on Bun | GET /id | 119,840 | 0.534 | 0.468 | 1.266 |
| Hono on Bun | POST /json | 79,784 | 0.802 | 0.754 | 1.566 |
| bono plain | GET / | 248,447 | 0.257 | 0.252 | 0.479 |
| bono plain | GET /id | 231,437 | 0.276 | 0.273 | 0.472 |
| bono plain | POST /json | 241,780 | 0.265 | 0.258 | 0.523 |
| bono full | GET / | 216,118 | 0.296 | 0.289 | 0.542 |
| bono full | GET /id | 186,233 | 0.344 | 0.344 | 0.529 |
| bono full | POST /json | 191,750 | 0.334 | 0.335 | 0.504 |
| bono wasm, Bun fetch shim | GET / | 35,246 | 1.816 | 1.784 | 2.369 |
| bono wasm, Bun fetch shim | GET /id | 31,308 | 2.044 | 2.018 | 2.883 |
| bono wasm, Bun fetch shim | POST /json | 29,759 | 2.151 | 2.130 | 2.869 |

No errors in any run; every response had the expected status.

## Cold start, memory, size

| | Hono on Bun | bono native | bono wasm in Bun shim |
|---|---|---|---|
| Process start to first 200 on `GET /`, best of 5 | 13.5 ms | 2.4 ms | 35.0 ms |
| RSS after the load runs | 39 MB | 3 MB | 47 MB |
| Artifact | 19,859 B minified JS, 8,164 B gzip | 963,776 B static binary | 420,588 B wasm, 152,570 B gzip |

## Where the wasm time goes

`wasm/micro.mjs` calls the export in a loop with no HTTP: about 9 us per request under both Bun and Node. That includes building the app and compiling the router on every call, because Blood has no globals. The rest of the 28 us per request at 35k rps is the JS shim and Bun's `Request`/`Response` objects. Keeping the router alive between calls and passing a compact binary request instead of HTTP text are the obvious next steps.

## Caveats

- One machine, one run per cell. Expect a few percent of noise.
- Load generator and server share the machine.
- Hono on Node and Hono under workerd were not measured: the npm registry was not reachable from this machine, so `@hono/node-server` and `wrangler` could not be installed.
- Blood's own published benchmarks were not used; everything here was measured fresh.
