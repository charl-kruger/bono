// Calls a Workers-style module's fetch(Request) in a loop and reads each body: the per-request cost
// a Workers runtime adds on top of its own HTTP work. Usage: <runtime> bench/fetch.mjs MODULE SUITE [N]
// SUITE is "plain" (Hono's own benchmark routes) or "full" (the demo app's routes: validation,
// after-middleware, firewall, problem+json). Prints one JSON line per case, in microseconds.
const mod = (await import(new URL(process.argv[2], `file://${process.cwd()}/`).href)).default
const suite = process.argv[3] ?? 'plain'
const N = Number(process.argv[4] ?? 100000)
const ua = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) bench' }
const suites = {
  plain: {
    root: () => new Request('http://x/', { headers: ua }),
    id: () => new Request('http://x/id/1?name=bun', { headers: ua }),
    json: () => new Request('http://x/json', { method: 'POST', headers: { ...ua, 'content-type': 'application/json' }, body: '{"hello":"world"}' }),
  },
  full: {
    users: () => new Request('http://x/users/7', { headers: ua }),
    bad_input: () => new Request('http://x/users/0', { headers: ua }),
    attack: () => new Request("http://x/id/1?name=%27%20or%20%271%27%3D%271", { headers: ua }),
    not_found: () => new Request('http://x/nope', { headers: ua }),
    json_post: () => new Request('http://x/json', { method: 'POST', headers: { ...ua, 'content-type': 'application/json' }, body: JSON.stringify({ user: 'ann', items: [1, 2, 3], note: 'a normal order with some text in it' }) }),
  },
}
for (const [name, mk] of Object.entries(suites[suite])) {
  for (let i = 0; i < 20000; i++) { const r = await mod.fetch(mk()); await r.arrayBuffer() }
  const t = performance.now()
  for (let i = 0; i < N; i++) { const r = await mod.fetch(mk()); await r.arrayBuffer() }
  console.log(JSON.stringify({ case: name, us_per_req: +((performance.now() - t) * 1000 / N).toFixed(3) }))
}
