// Hono's own HTTP benchmark app (benchmarks/http-server/benchmark.ts), run from Hono 5.0.6 source.
import { Hono } from './hono-src/index.ts'
import { RegExpRouter } from './hono-src/router/reg-exp-router/index.ts'

const app = new Hono({ router: new RegExpRouter() })

app
  .get('/', (c) => c.text('Hi'))
  .post('/json', (c) => c.req.json().then(c.json))
  .get('/id/:id', (c) => {
    const id = c.req.param('id')
    const name = c.req.query('name')
    c.header('x-powered-by', 'benchmark')
    return c.text(`${id} ${name}`)
  })

export default { port: Number(process.env.PORT ?? 3002), fetch: app.fetch }
