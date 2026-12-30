import { defineConfig, type Plugin } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const r = (p: string) => resolve(import.meta.dirname, p)
/** Replaces <!--@name--> with src/partials/name.html so every page ships its nav and footer as real HTML. */
const partials = (): Plugin => ({
  name: 'partials',
  transformIndexHtml: { order: 'pre', handler: (html, ctx) => {
    const out = html.replace(/<!--@([\w-]+)-->/g, (_, n) => readFileSync(r(`src/partials/${n}.html`), 'utf8'))
    return ctx.path.startsWith('/ink/') ? out.replace('and only works with test money', 'and this page uses real money') : out
  } },
})
/** Link previews on X and Telegram need full addresses, so every page names the real site. */
const SITE = 'https://flinchloan.xyz'
const fullLinks = (): Plugin => ({
  name: 'full-links',
  transformIndexHtml: (html, ctx) => {
    const url = SITE + ctx.path.replace(/index\.html$/, '')
    return html.replace('content="/og.png"', `content="${SITE}/og.png"`).replace('</head>', `<link rel="canonical" href="${url}"><meta property="og:url" content="${url}"></head>`)
  },
})
/** The loan page's security headers live in vercel.json. Previews send them too, so a rule that breaks the page shows up before it ships. */
const guard = (): Plugin => ({
  name: 'loan-headers',
  configurePreviewServer: (server) => {
    const rules = JSON.parse(readFileSync(r('vercel.json'), 'utf8')).headers as { source: string; headers: { key: string; value: string }[] }[]
    server.middlewares.use((req, res, next) => { for (const x of rules) if (req.url?.startsWith(x.source.replace('(.*)', ''))) for (const h of x.headers) res.setHeader(h.key, h.value); next() })
  },
})
/** Hands the built contract to the deploy page. Only while developing. */
const factory = (): Plugin => ({
  name: 'factory', apply: 'serve',
  configureServer: (server) => {
    server.middlewares.use('/__factory', (_, res) => {
      const f = r('../contracts/out/FlinchFactory.sol/FlinchFactory.json')
      if (!existsSync(f)) { res.statusCode = 404; return res.end('Run "forge build" in contracts/ first') }
      const { abi, bytecode } = JSON.parse(readFileSync(f, 'utf8'))
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ abi, bytecode: bytecode.object }))
    })
  },
})
/** The real-money page only gets built when it's asked for by name, and into its own folder, so it can't go live by accident. */
const REAL = process.env.FLINCH_INK === 'yes'
export default defineConfig({
  plugins: [partials(), fullLinks(), guard(), factory()],
  build: { outDir: REAL ? 'dist-ink' : 'dist', rollupOptions: { input: { ...(REAL ? { ink: r('ink/index.html') } : {}), home: r('index.html'), replay: r('replay/index.html'), how: r('how-it-works/index.html'), risks: r('risks/index.html'), loan: r('loan/index.html'), token: r('token/index.html'), try: r('try/index.html') } } },
})
