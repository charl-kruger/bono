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
| Router | RegExpRouter (all routes in one regex) | pkg/http's compressed radix trie, conflicts are compile errors |
| Middleware | koa-style async onion | `before` hooks (continue or answer) and `after` hooks in reverse order, matched by path prefix |
| Handlers | closures | plain functions with no captures (a Blood rule for stored functions) |
| Validation | `validator()` middleware, separate libraries | declared inputs on the route; the same declaration feeds OpenAPI and MCP |
| Errors | throw or `c.json` by hand | one problem format everywhere, with hints |
| Agent support | add-ons (`hono-openapi`, separate MCP servers) | built in, from the route table |

## Measured results

Same 4-core machine (Xeon 2.1 GHz), server on one pinned core, load generator on the other three, 64 keep-alive connections, 10 seconds after a 2 second warm-up. Hono 5.0.6 runs its own benchmark app (`bench/hono/app.ts`, copied from Hono's `benchmarks/http-server`) on Bun 1.4.5.

Requests per second:

| Endpoint | Hono on Bun | bono plain | bono with firewall, validation, MCP |
|---|---|---|---|
| `GET /` | 161,794 | 248,447 (1.5x) | 216,118 (1.3x) |
| `GET /id/:id?name=` | 119,840 | 231,437 (1.9x) | 186,233 (1.6x) |
| `POST /json` echo | 79,784 | 241,780 (3.0x) | 191,750 (2.4x) |

p99 latency: Hono 0.90 to 1.57 ms, bono 0.47 to 0.54 ms (about 2x to 3x lower).

| Other measure | Hono on Bun | bono native | bono wasm in a Bun fetch shim |
|---|---|---|---|
| Cold start to first 200 | 13.5 ms | 2.4 ms (5.6x faster) | 35 ms |
| Memory after load (RSS) | 39 MB | 3 MB (13x less) | 47 MB |
| Size | 20 KB minified, 8 KB gzip | 964 KB binary | 421 KB wasm, 153 KB gzip |
| Throughput, `GET /` | 161,794 rps | 248,447 rps | 35,246 rps |

The honest summary: bono native is 1.3x to 3x faster than Hono on Bun, with much faster cold starts and far less memory. It is not 10x faster. The wasm build is about 4.5x slower than Hono and about 20x larger, so for Cloudflare Workers today Hono is the better choice. Details and caveats are in `BENCHMARKS.md`.

## Layout

| File | What it holds |
|---|---|
| `bono.blood` | `App`, routes, inputs, middleware types and registration |
| `ctx.blood` | `Ctx`: params, query, headers, body, response helpers |
| `dispatch.blood` | the request pipeline and the problem format |
| `waf.blood` | the firewall |
| `agent.blood` | OpenAPI, MCP, `llms.txt`, manifest, raw request handling |
| `serve.blood` | the native server layer |
| `wasm.blood` | the WebAssembly export |
| `main.blood` | the demo app; `BONO_APP=plain` serves only the benchmark routes, `PORT` sets the port |
| `bono_tests.blood` | tests |
| `wasm/` | Workers-style shim and build script |
| `bench/` | load generator, benchmark scripts, Hono comparison app |

## Running it

```sh
blood test                    # 8 tests
blood test --seeds 0:200      # the two property tests over 200 seeds
blood build --release -o bono-demo && ./bono-demo     # http://127.0.0.1:3000
./wasm/build.sh && (cd wasm && bun serve.mjs)          # wasm on port 3003
```

## Known limits

- Handlers cannot capture variables or use effects (Blood's rule for stored functions), so per-request state goes through `Ctx.set`/`get`, and anything needing a clock or network belongs in a layer.
- The wasm build compiles the router on every request because Blood has no globals; that and the JS shim cost most of the wasm gap.
- Each handler's response is copied once to satisfy Blood's ownership checker.
- The server is single-threaded. pkg/http has a multi-core sharded server that bono does not use yet.
- Not tested under workerd or `wrangler dev` (the npm registry was not reachable from the build machine), and not compared with Hono on Node for the same reason.
- `blood lint` reports a few warnings about catch arms that fall back to empty strings.
