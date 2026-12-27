import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
// The page and the watchdog must run the same code. Only site/ gets uploaded, so it carries copies: refresh them with "npm run sync".
test('the loan page has the current reflex code', () => {
  const here = new URL('../src/lib/reflex/', import.meta.url), there = new URL('../../reflex/src/', import.meta.url)
  for (const f of readdirSync(here)) assert.equal(readFileSync(new URL(f, here), 'utf8'), readFileSync(new URL(f, there), 'utf8'), `${f} is out of date`)
})
