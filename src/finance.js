/**
 * All money is handled in integer minor units (paise / cents). Nothing in this
 * file touches floating-point currency, so every split, balance and transfer
 * is exactly reproducible on every device.
 */

/** True if member `m` was on the trip on ISO date `d`. */
export const eligible = (m, d) =>
  (!d || !m.joined || d >= m.joined) && (!m.left || !d || d <= m.left)

/**
 * Per-person share of one expense, in minor units.
 * Equal splits distribute the indivisible remainder one unit at a time across
 * participant IDs in sorted order, so the result is deterministic and the
 * shares always add back up to the exact total.
 */
export function splitOf(e) {
  if (e.split === 'exact') return e.exact || {}
  const w = [...new Set(e.people || [])].sort()
  if (!w.length) return {}
  const b = Math.floor(e.amt / w.length)
  const r = e.amt - b * w.length
  const o = {}
  w.forEach((id, i) => (o[id] = b + (i < r ? 1 : 0)))
  return o
}

/** `{ [memberId]: { paid, cons } }`. Net paid-minus-consumed always sums to 0. */
export function balances(members, exps) {
  const b = {}
  members.forEach((m) => (b[m.id] = { paid: 0, cons: 0 }))
  exps.forEach((e) => {
    if (b[e.paidBy]) b[e.paidBy].paid += e.amt
    Object.entries(splitOf(e)).forEach(([id, v]) => {
      if (b[id]) b[id].cons += v
    })
  })
  return b
}

/**
 * Largest-debtor-to-largest-creditor matching. Always valid and never more
 * than N-1 transfers, but not always the minimum.
 */
export function greedySettle(netList) {
  const cr = [],
    db = [],
    out = []
  netList.forEach(([id, n]) => {
    if (n > 0) cr.push({ id, a: n })
    else if (n < 0) db.push({ id, a: -n })
  })
  cr.sort((x, y) => y.a - x.a)
  db.sort((x, y) => y.a - x.a)
  let i = 0,
    j = 0
  while (i < db.length && j < cr.length) {
    const a = Math.min(db[i].a, cr[j].a)
    out.push({ f: db[i].id, t: cr[j].id, a })
    if ((db[i].a -= a) === 0) i++
    if ((cr[j].a -= a) === 0) j++
  }
  return out
}

/**
 * Bitmask DP over the non-zero balances: partitions them into the maximum
 * number K of disjoint zero-sum subgroups, which makes N - K the true minimum
 * number of transfers. O(N * 2^N), so it is capped at 16 participants and
 * returns null above that, where callers fall back to greedy.
 */
export function settleGroups(net) {
  const n = net.length
  if (n > 16 || n === 0) return null
  const N = 1 << n
  const sum = new Float64Array(N)
  const dp = new Int8Array(N)
  const prev = new Int32Array(N)

  for (let m = 1; m < N; m++) {
    const i = 31 - Math.clz32(m & -m)
    sum[m] = sum[m & (m - 1)] + net[i][1]
  }
  for (let m = 1; m < N; m++) {
    let best = -1
    for (let i = 0; i < n; i++) {
      if ((m >> i) & 1) {
        const p = m ^ (1 << i)
        if (dp[p] > best) {
          best = dp[p]
          prev[m] = p
        }
      }
    }
    dp[m] = best + (sum[m] === 0 ? 1 : 0)
  }

  // Walk the chain back, cutting at every zero-sum prefix mask.
  const groups = []
  let m = N - 1,
    last = N - 1
  while (m) {
    m = prev[m]
    if (sum[m] === 0) {
      groups.push(last ^ m)
      last = m
    }
  }
  return groups.map((g) => net.filter((_, i) => (g >> i) & 1))
}

/** `{ optimal, greedyCount, optimalCount }` — `optimal` is the plan to show. */
export function settle(members, exps) {
  const b = balances(members, exps)
  const net = members
    .map((m) => [m.id, (b[m.id]?.paid || 0) - (b[m.id]?.cons || 0)])
    .filter(([, n]) => n !== 0)
  const greedy = greedySettle(net)
  const groups = settleGroups(net)
  const optimal = groups ? groups.flatMap((g) => greedySettle(g)) : greedy
  return { optimal, greedyCount: greedy.length, optimalCount: optimal.length }
}