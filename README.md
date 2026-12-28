# bono

A Hono-style web framework written in [Blood](https://dev.blood-lang.org/), built so that AI agents can use an API without a human reading the docs first.

One route table drives everything: routing, input validation, structured errors, a request firewall, an OpenAPI document, an MCP tool server and an `llms.txt` page. Add a route and all of these change with it.

> Status: prototype. Blood itself is pre-alpha, and its TLS and crypto are unaudited. Do not put this in front of real traffic yet.

## What it looks like

```blood
fn get_user(mut c: Ctx) -> http.Response {
    c.json_raw(200, "{\"id\":${c.param("id")}}")
}

pub fn app() -> App {
    let app = App.new("users")
    app.get("/users/:id", get_user, Doc {
        summary: "Looks up a user by number.",
        inputs: [Input { name: "id", kind: .Int { min: 1, max: 1_000_000 }, about: "The user's number." }],
    })
    app.use_waf(WafConfig {})
    app
}
```

Serve it natively with `provide { std.sys.Host, Serve(move app) } { http.serve(3000)? }`, or compile it to WebAssembly and run it behind a Workers-style `fetch` shim (see `wasm/`).

## What you get from that one table

| Path | What it is |
|---|---|
| your routes | Hono-style paths (`/users/:id`, `/static/*`), typed inputs checked before the handler runs |
| `GET /openapi.json` | OpenAPI 3.1, with JSON Schema for every input and an `x-agent-safe` flag per route |
| `POST /mcp` | MCP over JSON-RPC: `initialize`, `tools/list`, `tools/call`. Each route is a tool; calls go through the same firewall and validation as HTTP |
| `GET /llms.txt` | A plain page for language models: routes, inputs, examples, error codes |
| `GET /.well-known/bono.json` | A route manifest: method, path, tool name, safe flag, input schema |

Every error is `application/problem+json` with a `code`, a `hint` that says how to fix the call, and `errors[]` naming each bad input:

```json
{"code":"invalid-input","status":400,"detail":"Some inputs did not pass the route's rules.",
 "hint":"Send path 'id' as a whole number from 1 to 1000000.",
 "errors":[{"in":"path","name":"id","problem":"not a whole number","expected":"a whole number from 1 to 1000000"}],
 "docs":"/llms.txt"}
```

## Firewall

`app.use_waf(WafConfig {})` scores every request against signatures for path traversal, SQL injection, XSS, command injection, common probes (`/.env`, `/.git/`, `/wp-login.php`) and scanner user agents. It lowercases and percent-decodes twice before matching, so `%2527` style double encoding does not slip through. A score of 5 or more is blocked with a `403` problem that lists the rules that fired. `mode: .Monitor` scores without blocking. A property test checks that the SQL injection payload is caught under randomly mixed percent-encoding.

This is a signature filter, not a full WAF: no anomaly learning, no rate limits, no bot scoring yet.

## Design, compared with Hono

| | Hono | bono |
|---|---|---|
| Router | RegExpRouter (all routes in one regex) | native: pkg/http's compressed radix trie, conflicts are compile errors; wasm: a small matcher over the route table with no build step, tested to agree with the trie |
| Middleware | koa-style async onion | `before` hooks (continue or answer) and `after` hooks in reverse order, matched by path prefix |
| Handlers | closures | plain functions with no captures (a Blood rule for stored functions) |
| Validation | `validator()` middleware, separate libraries | declared inputs on the route; the same declaration feeds OpenAPI and MCP |
| Errors | throw or `c.json` by hand | one problem format everywhere, with hints |
| Agent support | add-ons (`hono-openapi`, separate MCP servers) | built in, from the route table |

## Measured results

Same 4-core machine, server on one pinned core, load generator on the other three. Hono 5.0.6 on Bun 1.4.5, `NODE_ENV=production`, RegExpRouter. "Hono full" is a Hono app with the same firewall, checks and error format as bono's demo app, written the usual Hono way (`bench/hono/full.ts`), so like is compared with like. Full tables, method and caveats are in `BENCHMARKS.md`.

| Where | Compared with | bono is |
|---|---|---|
| Native server, Hono's own benchmark routes | Hono plain on Bun | 1.4x to 2.9x more requests per second |
| Native server, same features | Hono full on Bun | 2.9x to 4.6x more requests per second, p99 about 3x lower |
| WebAssembly in Bun.serve, same features | Hono full on Bun | level to 6% ahead |
| WebAssembly as a Workers-style `fetch` handler, same features, Bun and Node | Hono full | level or up to 15% ahead in 8 of 10 cases, up to 3% behind in the other 2 |
| WebAssembly, fixed routes (`GET /`, the agent pages) | Hono plain | level in Bun.serve, 1.1x in the handler test: answered from JS, no wasm call |
| WebAssembly, Hono's bare dynamic routes (`/id`, `/json`) | Hono plain | 0.70x to 0.97x: slower |
| Cold start, native | Hono on Bun | 2.5 ms against 13.9 ms |
| Cold start, wasm in Bun | Hono on Bun | 16.2 ms against 13.9 ms: slower |
| Size | Hono, 20 KB JS | 332 KB wasm, 119 KB gzip: much larger |

The honest summary: natively, bono is several times faster than Hono and much quicker to start. On Workers-style runtimes the wasm build is now as fast as Hono once routes do real work (firewall, validation, JSON), and 3x to 5x faster than it was on 27 Dec, but Hono stays faster on near-empty dynamic routes, smaller, and slightly quicker to start, because every request has to cross from JS into wasm and back. `BENCHMARKS.md` explains each remaining gap with the measurements.

## Layout

| File | What it holds |
|---|---|
| `bono.blood` | `App`, routes, inputs, middleware types and registration |
| `ctx.blood` | `Ctx`: params, query, headers, body, response helpers |
| `route.blood` | the build-free matcher the wasm build uses |
| `dispatch.blood` | the request pipeline and the problem format |
| `waf.blood` | the firewall |
| `agent.blood` | OpenAPI, MCP, `llms.txt`, manifest, raw request handling |
| `serve.blood` | the native server layer |
| `wasm.blood` | the WebAssembly export |
| `fixed.blood` | the table of fixed answers the wasm host serves without calling into wasm |
| `main.blood` | the demo app; `BONO_APP=plain` serves only the benchmark routes, `PORT` sets the port |
| `bono_tests.blood` | tests |
| `bono_bench.blood` | `blood bench` micro-benchmarks, whole requests and each stage |
| `wasm/` | Workers-style shim (`shim.mjs`, `worker.mjs`), a Bun/Node/Deno loader (`local.mjs`), build script |
| `bench/` | load generator, HTTP and fetch-handler benchmark scripts, Hono comparison apps (plain and same-features) |

## Running it

```sh
blood test                    # 12 tests
blood test --seeds 0:200      # the three property tests over 200 seeds
blood bench                   # per-request and per-stage timings
blood build --release -o bono-demo && ./bono-demo     # http://127.0.0.1:3000
./wasm/build.sh && bun wasm/serve.mjs                    # wasm on port 3003
bun bench/fetch.mjs wasm/local.mjs full                 # Workers-style handler cost
```

## Known limits

- Handlers cannot capture variables or use effects (Blood's rule for stored functions), so per-request state goes through `Ctx.set`/`get`, and anything needing a clock or network belongs in a layer.
- On wasm, crossing from JS into wasm and back costs more than Hono's whole run on a near-empty route; see `BENCHMARKS.md`.
- `Doc { fixed: true }` is a promise too: the route must give the same answer every time, as it is answered once at start-up on wasm. It is ignored while the firewall is on.
- `app.reads_headers([...])` is a promise: a header your code reads but did not declare is not passed on wasm. Leave it off to pass every header.
- Each handler's response is copied once, because Blood's checker can't see that a stored function's answer owns its data.
- The server is single-threaded. pkg/http has a multi-core sharded server that bono does not use yet.
- Not tested under workerd or `wrangler dev` (the npm registry was not reachable from the build machine); Node's V8 was used as the nearest stand-in.
- `blood lint` reports a few warnings about catch arms that fall back to empty strings.
