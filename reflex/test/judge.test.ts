import test from 'node:test'
import assert from 'node:assert/strict'
import { judge, readOrders, type Waiting } from '../src/judge.ts'
import { shouldRing } from '../src/alarm.ts'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { accountId, MAINNET, TESTNET } from '../src/nado.ts'
import { passSigner, signPass } from '../src/plan.ts'
const now = 1_800_000_000, day = 86400
const order = (o: Partial<Waiting> = {}): Waiting => ({ digest: '0x1', status: 'waiting_price', trigger: 38692, size: 1, expires: now + 59 * day, updated: now - 3600, ...o })
const loan = (o = {}) => ({ btc: 1, owed: 30000, short: 0, ...o }), at = (price: number, orders: Waiting[] | null, l = loan()) => judge(l, price, orders, now)

test('the ordinary states', () => {
  assert.equal(at(50000, [order()]).state, 'armed')
  assert.equal(at(50000, []).state, 'off')
  assert.equal(at(50000, null).state, 'unseen')
  assert.equal(at(50000, [order()], loan({ owed: 0 })).state, 'empty')
  assert.equal(at(38000, [order({ status: 'triggered', updated: now - 5 })], loan({ short: 1 })).state, 'flinched')
})
test('an order that no longer fits the loan', () => {
  assert.equal(at(50000, [order()], loan({ btc: 1.5, owed: 45000 })).state, 'stale') // more bitcoin than it covers
  assert.equal(at(50000, [order()], loan({ owed: 34000 })).state, 'stale') // borrowed more, so it would fire too late
  assert.equal(at(50000, [order({ expires: now + 3 * day })]).state, 'stale')
  assert.equal(at(50000, [order(), order({ digest: '0x2' })]).state, 'stale') // placed twice: would short twice the bitcoin
})
test('late means the price got there and nothing happened', () => {
  assert.equal(at(38000, [order()]).state, 'late')
  assert.equal(at(38000, [order({ status: 'triggered', updated: now - 20 })]).state, 'late')
  assert.equal(at(38000, [order({ status: 'triggered', updated: now - 20 })], loan({ short: 0.4 })).state, 'late') // only part of it filled
  assert.equal(at(38000, []).state, 'off') // nobody asked it to flinch
})
test('an order that vanished is only a problem if the borrower did not do it', () => {
  assert.equal(at(50000, [order({ status: 'cancelled', why: 'linked_signer_changed' })]).lost, undefined)
  assert.equal(at(50000, [order({ status: 'cancelled', why: 'account_health' })]).lost, 'account_health')
  assert.equal(at(50000, [order({ status: 'internal_error' })]).lost, 'internal_error')
  assert.equal(at(50000, [order({ digest: '0x2' }), order({ status: 'cancelled', why: 'account_health' })]).state, 'armed') // replaced since
})
test('reads what Nado sends back', () => {
  const o = (status: unknown, updated_at: number) => ({ order: { order: { amount: '-50000000000000000', expiration: '1803492331' }, digest: '0xab', trigger: { price_trigger: { price_requirement: { oracle_price_below: '44676000000000000000000' } } } }, status, updated_at })
  const r = readOrders({ orders: [o({ cancelled: 'linked_signer_changed' }, 1), o('waiting_price', 2)] })
  assert.deepEqual(r.map((x) => [x.status, x.why, x.trigger, x.size]), [['waiting_price', undefined, 44676, 0.05], ['cancelled', 'linked_signer_changed', 44676, 0.05]])
})
test('the alarm rings once at the start, then hourly', () => {
  const rings = Array.from({ length: 36 }, (_, i) => 40 + i * 300).filter((s) => shouldRing(s))
  assert.deepEqual(rings, [40, 3640, 7240])
})
test('a pass says who signed it, and only for the network it was signed on', async () => {
  const key = privateKeyToAccount(generatePrivateKey()), pass = await signPass(TESTNET, key, accountId(key.address), 1_900_000_000_000)
  assert.equal(await passSigner(TESTNET, pass), key.address)
  assert.notEqual(await passSigner(MAINNET, pass), key.address)
  assert.notEqual(await passSigner(TESTNET, { ...pass, recvTime: '1900000000001' }), key.address)
})
