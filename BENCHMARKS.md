# Benchmarks

Measured on 28 Dec 2026 on one machine: 4 cores (Intel Xeon 2.1 GHz, AVX2), 15 GB RAM, Ubuntu 24.04, Blood 0.0.25, Bun 1.4.5, Node 22.24, Hono 5.0.6 built from source.

## Method

- Two Hono apps. "Hono plain" is Hono's own HTTP benchmark app (`bench/hono/app.ts`, from `benchmarks/http-server`): `GET /` returns `Hi`, `GET /id/:id?name=bun` sets a header and returns the id and name, `POST /json` echoes the body. "Hono full" (`bench/hono/full.ts`) adds what bono's demo app has built in, written the usual Hono way: the same 25 firewall signatures and scanner list, the same input checks, an after-middleware on `/users/*` and problem+json errors. Comparing bono's demo app with Hono plain would flatter neither side, so feature-heavy rows compare with Hono full.
- "bono plain" serves only Hono's three routes. "bono full" is the demo app (`main.blood`): firewall on every request, declared inputs, after-middleware and the agent routes.
- Both Hono apps are bundled with `bun build --minify` and run with `NODE_ENV=production` and the RegExpRouter. To rebuild them, link Hono's `src` as `bench/hono/hono-src` for the build, then remove the link (Blood refuses a package that holds a symlink).
- HTTP: each server pinned to core 0, the Go load tool (`bench/load`) on cores 1 to 3, 64 keep-alive connections, 2 s warm-up. Native rows are one 8 s run; wasm rows are the median of three 5 to 6 s runs, because Bun's numbers move by up to 15% between runs.
- Workers-style handler cost: `bench/fetch.mjs MODULE plain|full` calls a module's `fetch(Request)` in a loop and reads each body, with no HTTP. It is the closest stand-in for Workers available here, since workerd could not be installed (the npm registry was not reachable). Medians of three runs, pinned to one core.
- `bench/run.sh` reproduces the plain HTTP rows, `bench/cold.py` the cold starts, `blood bench` the in-process timings.

## Native, HTTP requests per second

| Endpoint | Hono plain | bono plain | |
|---|---|---|---|
| `GET /` | 163,294 | 231,872 | 1.4x |
| `GET /id/1?name=bun` | 125,052 | 234,880 | 1.9x |
| `POST /json` | 84,574 | 249,347 | 2.9x |

| Endpoint, same features | Hono full | bono full | |
|---|---|---|---|
| `GET /users/7` (validated, after-middleware) | 61,656 | 219,330 | 3.6x |
| `GET /users/0` (400 problem) | 60,734 | 203,274 | 3.3x |
| SQL injection in the query (403) | 54,600 | 204,672 | 3.7x |
| `GET /nope` (404 problem) | 79,294 | 231,027 | 2.9x |
| `POST /json`, 80-byte order | 47,830 | 217,666 | 4.6x |

p99 latency: Hono full 1.6 to 2.2 ms, bono full 0.57 to 0.63 ms. No errors in any run.

## WebAssembly in Bun.serve, requests per second

| Endpoint | Hono plain | bono wasm plain | |
|---|---|---|---|
| `GET /` (a fixed answer, served from JS) | 185,097 | 180,993 | 0.98x |
| `GET /id/1?name=bun` | 128,008 | 92,485 | 0.72x |
| `POST /json` | 78,995 | 58,895 | 0.75x |
| `GET /llms.txt` (fixed; Hono plain has no such route) | | 172,752 | |

The plain rows are medians of three runs from the second round of 28 Dec. Before the fixed-answer table, `GET /` did 112,268 rps (0.68x).

| Endpoint, same features | Hono full | bono wasm full | |
|---|---|---|---|
| `GET /users/7` | 60,024 | 63,420 | 1.06x |
| `GET /users/0` | 58,970 | 59,028 | 1.00x |
| SQL injection (403) | 56,961 | 56,848 | 1.00x |
| `GET /nope` | 71,689 | 74,256 | 1.04x |
| `POST /json` | 48,825 | 49,646 | 1.02x |

On 27 Dec the wasm build did 35,246 rps on `GET /`. It is now 3.2x faster.

## Workers-style handler, microseconds per request (lower is better)

| Case | Bun: Hono | Bun: bono wasm | Node: Hono | Node: bono wasm |
|---|---|---|---|---|
| plain `GET /` | 1.28 | 1.15 | 7.96 | 7.02 |
| plain `GET /id` | 2.31 | 3.00 | 9.19 | 9.82 |
| plain `POST /json` | 2.96 | 4.16 | 14.60 | 14.99 |
| full `GET /users/7` | 3.99 | 4.12 | 12.76 | 11.56 |
| full `GET /users/0` | 4.83 | 4.79 | 12.35 | 11.88 |
| full SQL injection | 4.85 | 4.89 | 13.20 | 12.15 |
| full `GET /nope` | 3.67 | 3.62 | 10.91 | 10.62 |
| full `POST /json` | 6.00 | 5.36 | 20.55 | 17.88 |

Medians of six runs over two sessions. The machine was busier during the second session: there single rows moved by up to 40% for both frameworks, so read rows within about 10% of each other as level.

These include making the `Request` and reading the `Response`, which alone cost about 1.1 us on Bun and 8 to 11 us on Node. On 27 Dec bono's wasm build took 14 to 17 us per request on Bun.

## Cold start and size

| | Hono on Bun | bono native | bono wasm in Bun |
|---|---|---|---|
| Process start to first 200 on `GET /`, best of 5 | 13.9 ms | 2.5 ms | 16.2 ms (was 35.0) |
| Artifact | 19,859 B JS, 8,164 B gzip | 966,904 B static binary | 331,790 B wasm, 118,953 B gzip (was 420,588 and 152,570 on 27 Dec; the fixed-answer table and its exports added 15 KB) |
| RSS after load (27 Dec run) | 39 MB | 3 MB | 47 MB |

`OPT=z ./wasm/build.sh` gives 210,568 B (85,270 B gzip) but runs 20 to 35% slower, so the default stays at `-O3` with full LTO.

## In-process timings (`blood bench`, native, nanoseconds per request)

| | ns |
|---|---|
| plain `GET /`, parse to response | 168 |
| plain `GET /id` | 348 |
| demo `GET /users/7` | 690 to 770 |
| demo `GET /users/0` | 880 |
| demo `GET /nope` | 450 |
| build the demo app's route table | 100 |
| stages of `GET /users/7`: parse 84, route 49, firewall 157 to 186, validate 31, handler 98 to 152, a problem body 160 to 190 | |

`demo GET /users/7` alternates between about 700 and 1,330 ns from one build to the next with no code change, which looks like code layout; the lower figure is the common one.

## What changed for the wasm build

1. The old build rebuilt the app and compiled pkg/http's router on every call, because Blood has no globals and wasm exports can't keep a Blood value between calls: 85% of the time. bono now matches straight off the route table (`route.blood`), with no compile step; building the table costs about 0.1 us. A test checks the new matcher against the trie on fixed and random paths.
2. The firewall now keeps its rules in constant tables, skips normalising text that has nothing to decode, and uses a 256-bit byte set so most rules are ruled out without a search.
3. The JS shim writes HTTP bytes straight into wasm memory into reused buffers, gets back a compact binary answer instead of HTTP text, caches the last content type and header lines, decodes short bodies by hand and makes a bare `new Response(text)` when nothing else is set.
4. Apps declare the request headers their own code reads (`app.reads_headers([...])`). The shim asks for just those by name. Walking every header of a request that Bun.serve hands over costs a lot: done in front of Hono it drops Hono from 163k to 93k rps.
5. Fixed answers skip wasm. A GET route marked `Doc { fixed: true }` with no inputs, no covering middleware and the firewall off, plus the agent pages (`/openapi.json`, `/llms.txt`, `/.well-known/bono.json`), is answered once at start-up through `<entry>_fixed`, and the shim serves those GETs from a JS map. That takes `GET /` from 0.68x to level with Hono. Apps with the firewall on get no fixed answers, because every request has to be scored.
6. Query values with no `%` or `+` are taken as they are instead of being decoded, and request bodies are read with `Request.bytes()` where the runtime has it.
7. Fewer allocations per request: response bodies are moved instead of copied, problem bodies are built in one buffer, and the firewall lowercases nothing unless a byte set says a match is possible.

## What is still slower, and why

- **Bare dynamic routes on wasm: 0.72x to 0.75x Hono in Bun.serve, 0.70x to 0.98x in the handler test.** This is `GET /id` and `POST /json` in Hono's own benchmark, where Hono's work is close to nothing on a JIT. bono has to write the request into wasm memory, cross into wasm and back, and read the answer out. The wasm work itself is 0.38 to 0.55 us; the rest is the JS glue, which a stubbed-out test showed already costs as much as all of Hono. Fixed routes no longer pay this (see point 5). For dynamic bare routes it can't be beaten from inside bono: it would need the runtime to hand wasm the request without copying it, which no JS runtime offers. The gap closes as soon as a route does real work, which is why the same-features rows are level or ahead.
- **Tools that were tried or ruled out.** Profile-guided builds (`blood build --pgo`) need clang's profile runtime, which is not installed here. `wasm-opt` (Binaryen) and Wizer-style start-up snapshots could not be installed either (no package source reachable). These are worth trying on a machine that has them; I expect a few percent from `wasm-opt -O3` and a faster cold start from a snapshot, but I have not measured either. A shared response-init cache in the shim made no measurable difference and was left out.
- **Size: 332 KB wasm against 20 KB of JS.** Most of it is Blood's standard library and the agent routes (OpenAPI and MCP builders). It is well under Workers' script size limits, but it will not get near Hono's size.
- **Cold start in Bun: 16.2 ms against 13.9 ms.** Compiling the module takes the difference. Workers compiles wasm at deploy time, which this machine can't test.
- **Not measured under workerd or wrangler**, and Hono on Node was run through `fetch(Request)` only, because `@hono/node-server` and `wrangler` could not be installed. Node's V8 is the same engine workerd uses, so the Node column is the best guide here to Workers.

## Caveats

- One machine; the load tool shares it with the server.
- Blood is pre-alpha; numbers may change with its next releases.
