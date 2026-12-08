import test from 'node:test'
import assert from 'node:assert/strict'
import { splitOf, balances, settle, settleGroups, eligible } from './finance.js'

test('splitOf distributes indivisible remainders deterministically', () => {
  const res = splitOf({ amt: 10000, split: 'equal', people: ['c', 'a', 'b'] })
  assert.deepEqual(res, { a: 3334, b: 3333, c: 3333 })
  assert.equal(Object.values(res).reduce((s, v) => s + v, 0), 10000)
})

test('net balances across all members always sum to zero', () => {
  const members = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  const exps = [
    { amt: 10001, paidBy: 'a', split: 'equal', people: ['a', 'b', 'c'] },
    { amt: 5500, paidBy: 'b', split: 'exact', exact: { c: 3000, d: 2500 } },
  ]
  const b = balances(members, exps)
  const totalNet = members.reduce((s, m) => s + (b[m.id].paid - b[m.id].cons), 0)
  assert.equal(totalNet, 0)
})

test('optimal settlement beats greedy on independent zero-sum subgroups', () => {
  // Subgroup 1: A (-600), B (+600) -> 1 transfer
  // Subgroup 2: C (-400), D (-300), E (+700) -> 2 transfers
  // Greedy pairs E (+700) with A (-600) first, causing 4 transfers instead of 3!
  const members = ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id }))
  const exps = [
    { amt: 600, paidBy: 'B', split: 'exact', exact: { A: 600 } },
    { amt: 400, paidBy: 'E', split: 'exact', exact: { C: 400 } },
    { amt: 300, paidBy: 'E', split: 'exact', exact: { D: 300 } },
  ]
  const { optimal, greedyCount, optimalCount } = settle(members, exps)
  assert.equal(greedyCount, 4)
  assert.equal(optimalCount, 3)
  assert.equal(optimal.reduce((s, t) => s + t.a, 0), 1300)
})

test('payer included vs excluded offsets own share accurately', () => {
  const members = [{ id: 'aman' }, { id: 'riya' }, { id: 'karan' }]
  const exps = [
    { amt: 3000, paidBy: 'aman', split: 'equal', people: ['aman', 'riya', 'karan'] },
    { amt: 2000, paidBy: 'aman', split: 'equal', people: ['riya', 'karan'] },
  ]
  const b = balances(members, exps)
  assert.equal(b.aman.paid - b.aman.cons, 4000)
  assert.equal(b.riya.paid - b.riya.cons, -2000)
  assert.equal(b.karan.paid - b.karan.cons, -2000)
})

test('circular debt chain A -> B -> C -> A resolves to zero transfers', () => {
  const members = [{ id: 'A' }, { id: 'B' }, { id: 'C' }]
  const exps = [
    { amt: 500, paidBy: 'B', split: 'exact', exact: { A: 500 } },
    { amt: 500, paidBy: 'C', split: 'exact', exact: { B: 500 } },
    { amt: 500, paidBy: 'A', split: 'exact', exact: { C: 500 } },
  ]
  const { optimal, optimalCount } = settle(members, exps)
  assert.equal(optimalCount, 0)
  assert.deepEqual(optimal, [])
})

test('temporal eligibility enforces joined and left boundaries', () => {
  const m = { joined: '2026-12-04', left: '2026-12-06' }
  assert.equal(eligible(m, '2026-12-03'), false)
  assert.equal(eligible(m, '2026-12-04'), true)
  assert.equal(eligible(m, '2026-12-06'), true)
  assert.equal(eligible(m, '2026-12-07'), false)
})
test('settleGroups declines above 16 balances and settle falls back to greedy', () => {
  // One payer covering 16 others gives 17 non-zero balances, past the DP cap.
  const others = Array.from({ length: 16 }, (_, i) => ({ id: 'm' + i }))
  const members = [{ id: 'payer' }, ...others]
  const exact = Object.fromEntries(others.map((m, i) => [m.id, 100 * (i + 1)]))
  const amt = Object.values(exact).reduce((s, v) => s + v, 0)
  const net = members.map((m) => [m.id, 0])

  assert.equal(settleGroups(net.slice(0, 17)), null)

  const { optimal, greedyCount, optimalCount } = settle(members, [
    { amt, paidBy: 'payer', split: 'exact', exact },
  ])
  assert.equal(optimalCount, greedyCount, 'no DP saving is claimed past the cap')
  assert.equal(optimal.length, 16)
  assert.equal(
    optimal.reduce((s, t) => s + t.a, 0),
    amt
  )
})

test('splitOf de-duplicates repeated participants without losing a unit', () => {
  const res = splitOf({ amt: 1000, split: 'equal', people: ['a', 'a', 'b'] })
  assert.deepEqual(res, { a: 500, b: 500 })
  assert.equal(Object.values(res).reduce((s, v) => s + v, 0), 1000)
})

test('balances ignores ids that are no longer members', () => {
  const members = [{ id: 'a' }]
  const b = balances(members, [{ amt: 900, paidBy: 'ghost', split: 'exact', exact: { a: 300, ghost: 600 } }])
  assert.deepEqual(b, { a: { paid: 0, cons: 300 } })
})

test('every equal split pays out exactly the expense amount', () => {
  for (let n = 1; n <= 9; n++) {
    for (const amt of [1, 7, 100, 9999, 123457]) {
      const people = Array.from({ length: n }, (_, i) => 'p' + i)
      const shares = Object.values(splitOf({ amt, split: 'equal', people }))
      assert.equal(shares.reduce((s, v) => s + v, 0), amt, `${amt} across ${n}`)
      assert.ok(Math.max(...shares) - Math.min(...shares) <= 1, 'shares differ by at most one unit')
    }
  }
})