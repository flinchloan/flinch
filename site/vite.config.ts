import { defineConfig, type Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
const r = (p: string) => resolve(import.meta.dirname, p)
/** Replaces <!--@name--> with src/partials/name.html so every page ships its nav and footer as real HTML. */
const partials = (): Plugin => ({
  name: 'partials',
  transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/<!--@([\w-]+)-->/g, (_, n) => readFileSync(r(`src/partials/${n}.html`), 'utf8')) },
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
    const { headers } = JSON.parse(readFileSync(r('vercel.json'), 'utf8')).headers[0]
    server.middlewares.use((req, res, next) => { if (req.url?.startsWith('/loan')) for (const h of headers) res.setHeader(h.key, h.value); next() })
  },
})
export default defineConfig({
  plugins: [partials(), fullLinks(), guard()],
  build: { rollupOptions: { input: { home: r('index.html'), replay: r('replay/index.html'), how: r('how-it-works/index.html'), risks: r('risks/index.html'), loan: r('loan/index.html'), token: r('token/index.html') } } },
})
