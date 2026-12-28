// Hono with the same features bono's demo app has built in, written the usual Hono way:
// a firewall middleware with bono's 25 signatures and scanner list, input checks, an after
// middleware on /users/*, and problem+json errors. Used to compare like with like.
import { Hono } from './hono-src/index.ts'
import { RegExpRouter } from './hono-src/router/reg-exp-router/index.ts'

const RULES: [string, number, string][] = [
  ['traversal-1', 5, '../'], ['traversal-2', 5, '..\\'], ['traversal-3', 5, '/etc/passwd'],
  ['sqli-1', 5, 'union select'], ['sqli-2', 5, "' or '1'='1"], ['sqli-3', 5, ' or 1=1'], ['sqli-4', 4, 'sleep('],
  ['sqli-5', 5, 'information_schema'], ['sqli-6', 4, '; drop table'], ['sqli-7', 3, "'--"],
  ['xss-1', 5, '<script'], ['xss-2', 4, 'javascript:'], ['xss-3', 4, 'onerror='], ['xss-4', 4, 'onload='], ['xss-5', 3, '<svg'],
  ['rce-1', 5, '$('], ['rce-2', 4, ';cat '], ['rce-3', 4, '|sh'], ['rce-4', 5, 'cmd.exe'],
  ['probe-1', 5, '/.env'], ['probe-2', 5, '/.git/'], ['probe-3', 4, '/wp-login.php'], ['probe-4', 4, '/xmlrpc.php'],
  ['probe-5', 4, '/phpmyadmin'], ['probe-6', 5, '/.aws/'],
]
const SCANNERS = ['sqlmap', 'nikto', 'nmap', 'masscan', 'zgrab', 'nuclei', 'wpscan', 'acunetix', 'gobuster', 'dirbuster', 'hydra']

const decode = (s: string) => s.replace(/\+/g, ' ').replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
const normalize = (s: string) => decode(decode(s)).toLowerCase()

function problem(status: number, code: string, detail: string, hint = '', errors?: unknown) {
  const p: Record<string, unknown> = { type: `bono:${code}`, code, status, detail }
  if (hint) p.hint = hint
  if (errors) p.errors = errors
  p.docs = '/llms.txt'
  return new Response(JSON.stringify(p), { status, headers: { 'content-type': 'application/problem+json' } })
}

const app = new Hono({ router: new RegExpRouter() })

app.use('*', async (c, next) => {
  let score = 0
  const fired: string[] = []
  const url = c.req.url
  const target = url.slice(url.indexOf('/', url.indexOf('//') + 2))
  if (target.length > 2048) { score += 5; fired.push('target-too-long') }
  const scan = (text: string) => { for (const [id, s, n] of RULES) if (text.includes(n)) { score += s; fired.push(id) } }
  scan(normalize(target))
  const ua = (c.req.header('user-agent') ?? '').toLowerCase()
  if (!ua) { score += 2; fired.push('no-user-agent') }
  else for (const s of SCANNERS) if (ua.includes(s)) { score += 5; fired.push('scanner-' + s) }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const body = await c.req.text()
    if (body) scan(normalize(body.slice(0, 8192)))
  }
  if (score >= 5) {
    const r = problem(403, 'blocked', "The request matched the firewall's attack signatures.", 'If this is a real request, remove the flagged text and try again.', fired)
    r.headers.set('x-bono-waf-score', String(score))
    return r
  }
  await next()
})

app.use('/users/*', async (c, next) => {
  await next()
  c.res.headers.set('x-served-by', 'bono')
})

app.get('/', (c) => c.text('Hi'))
app.post('/json', (c) => c.req.json().then(c.json))
app.get('/id/:id', (c) => {
  const id = c.req.param('id')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return problem(400, 'invalid-input', "Some inputs did not pass the route's rules.", "Send path 'id' as letters, digits, '-' or '_', at most 64 bytes.")
  const name = c.req.query('name')
  c.header('x-powered-by', 'benchmark')
  return c.text(`${id} ${name}`)
})
app.get('/users/:id', (c) => {
  const id = c.req.param('id')
  const n = /^[0-9]+$/.test(id) ? Number(id) : NaN
  if (!(n >= 1 && n <= 1000000)) return problem(400, 'invalid-input', "Some inputs did not pass the route's rules.", "Send path 'id' as a whole number from 1 to 1000000.")
  return c.json({ id: n, name: `user ${n}` })
})
app.notFound(() => problem(404, 'not-found', 'No route matches this path.', 'See /llms.txt or /openapi.json for the routes this app has.'))

export default { port: Number(process.env.PORT ?? 3004), fetch: app.fetch }
