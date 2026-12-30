import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MAINNET, netFor, TESTNET } from '../src/lib/reflex/nado.ts'
const file = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

test('the public build never includes the real-money pages', async () => {
  delete process.env.FLINCH_INK
  const { default: config } = await import('../vite.config.ts') as any
  assert.equal(config.build.outDir, 'dist')
  for (const page of Object.values(config.build.rollupOptions.input) as string[]) assert.ok(!page.includes('/ink/index.html') && !page.includes('/deploy/'), page)
  assert.ok(file('.vercelignore').split('\n').includes('/ink')) // they aren't even uploaded
})
test('real money is never the default', () => {
  assert.equal(netFor(undefined), TESTNET)
  assert.equal(netFor('ink'), MAINNET)
  assert.throws(() => netFor('mainnet')) // a typo stops, it doesn't guess
  assert.ok(!file('loan/index.html').includes('data-net') && file('ink/index.html').includes('<body data-net="ink">'))
})
test('each page may only talk to its own network', () => {
  const rule = (source: string) => JSON.stringify(JSON.parse(file('vercel.json')).headers.find((h: any) => h.source === source))
  const hosts = (n: typeof TESTNET) => [n.rpc, n.gateway, n.trigger].map((u) => new URL(u).origin)
  for (const h of hosts(TESTNET)) { assert.ok(rule('/loan(.*)').includes(h)); assert.ok(!rule('/ink(.*)').includes(h)) }
  for (const h of hosts(MAINNET)) { assert.ok(rule('/ink(.*)').includes(h)); assert.ok(!rule('/loan(.*)').includes(h)) }
})
