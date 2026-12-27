import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runLoan, weeklyStarts, indexAt, HOURS, type Mode } from '../src/lib/model.ts'
const px = JSON.parse(readFileSync(new URL('../public/data/btc.json', import.meta.url), 'utf8'))
const all = (b: number, m: Mode) => weeklyStarts(px).map((i) => runLoan(px, i, HOURS, b, m))
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
// Expected values come from replays written separately, not from this code.
test('102 loans at 60%: 14 / 3 / 0 liquidated', () => {
  const [k, p, f] = (['kraken', 'plain', 'flinch'] as Mode[]).map((m) => all(0.6, m))
  assert.equal(k.length, 102)
  assert.deepEqual([k, p, f].map((r) => r.filter((x) => x.liquidated).length), [14, 3, 0])
  const bad = k.map((x, i) => (x.liquidated ? i : -1)).filter((i) => i >= 0)
  const inCrash = [k, p, f].map((r) => 100 * avg(bad.map((i) => r[i].end / r[i].p0)))
  ;[67.0, 71.6, 76.15].forEach((v, i) => assert.ok(Math.abs(inCrash[i] - v) < 0.1, `${inCrash[i]} vs ${v}`))
  const fired = f.map((x, i) => (x.events.length ? i : -1)).filter((i) => i >= 0)
  assert.equal(fired.length, 30)
  assert.equal(fired.filter((i) => f[i].end > p[i].end + 1e-6).length, 10)
})
test('50% and 70% loans', () => {
  assert.deepEqual((['kraken', 'plain', 'flinch'] as Mode[]).map((m) => all(0.5, m).filter((x) => x.liquidated).length), [3, 3, 0])
  assert.deepEqual((['kraken', 'plain', 'flinch'] as Mode[]).map((m) => all(0.7, m).filter((x) => x.liquidated).length), [38, 16, 0])
})
test('the 9 October 2026 story', () => {
  const i = indexAt(px, '2026-10-09T03:00:00Z'), k = runLoan(px, i, HOURS, 0.6, 'kraken'), f = runLoan(px, i, HOURS, 0.6, 'flinch')
  assert.equal(k.p0, 82390); assert.equal(f.events[0].price, 63519); assert.equal(k.events[0].price, 56356)
  assert.ok(Math.abs(k.end / k.p0 - 0.604) < 0.001); assert.ok(Math.abs(f.end / f.p0 - 0.766) < 0.001)
  console.log('kraken', Math.round(k.end), 'flinch', Math.round(f.end), 'gap', Math.round(f.end - k.end), 'debt', Math.round(k.debt))
})
