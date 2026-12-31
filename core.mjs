// Alphabet = signed count of strict limits crossed, from -4 through +4.
export function zone(z) {
  const a = Math.abs(z)
  return Math.sign(z) * (1 + (a > 1) + (a > 2) + (a > 3))
}

function check(condition, field) {
  if (!condition) throw new RangeError(field)
}

export function validate(x) {
  check(
    x && typeof x === 'object' && Object.keys(x).sort().join() === 'cap,history,horizon,shift,step',
    'history, step, horizon, shift, cap',
  )
  check(Array.isArray(x.history) && x.history.length <= 200, 'history · 0–200')
  for (const [i, v] of x.history.entries())
    check(Number.isFinite(v) && Math.abs(v) <= 100, 'z #' + (i + 1) + ' · −100 … 100')
  check(Number.isInteger(x.step) && x.step >= 0 && x.step <= 100, 'step · 0–100')
  check(Number.isInteger(x.horizon) && x.horizon >= 1 && x.horizon <= 100, 'horizon · 1–100')
  check(Number.isFinite(x.shift) && x.shift >= 0.1 && x.shift <= 3, 'shift · 0.1–3')
  check(Number.isFinite(x.cap) && x.cap >= 0 && x.cap <= 1, 'cap · 0–1')
}

// Integral from zero via the all-positive series for exp(x²/2) times the integral.
// Only used on |x|<=6.5. Iterate until further terms cannot affect the sum.
function cdf(x) {
  let term = x,
    sum = x
  for (let k = 3; k < 401; k += 2) {
    term *= (x * x) / k
    if (sum + term === sum) break
    sum += term
  }
  return Math.min(1, Math.max(0, 0.5 + (sum * Math.exp(-0.5 * x * x)) / Math.sqrt(2 * Math.PI)))
}
export function probabilities(step, mean) {
  check(Number.isInteger(step) && step >= 0 && step <= 100, 'step')
  check(Number.isFinite(mean) && Math.abs(mean) <= 3, 'mean')
  // In hundredths of sigma, find the first tick strictly outside each limit.
  const cut = [0, 100, 200, 300].map((k) =>
    step ? ((Math.floor(k / step) + 0.5) * step) / 100 : k / 100,
  )
  const edges = [
    0,
    ...cut
      .slice()
      .reverse()
      .map((v) => cdf(-v - mean)),
    ...cut.map((v) => cdf(v - mean)),
    1,
  ]
  return edges.slice(1).map((v, i) => v - edges[i])
}

const letters = Array.from({ length: 9 }, (_, i) => i - 4)
function crossing(list, n) {
  return (
    list.length === n + 1 &&
    (list.filter((v) => v === 1).length >= n || list.filter((v) => v === -1).length >= n)
  )
}
// Prior signs beyond 2σ for two observations, beyond 1σ for four,
// and the signed length of the current run. No padding at startup.
function advance([two, one, run], c, mask) {
  let hit = mask & 1 && Math.abs(c) === 4 ? 1 : 0
  const dir = Math.sign(c)
  if (mask & 2) {
    two = two.concat(Math.abs(c) >= 3 ? dir : 0)
    if (crossing(two, 2)) hit |= 2
    two = two.slice(-2)
  }
  if (mask & 4) {
    one = one.concat(Math.abs(c) >= 2 ? dir : 0)
    if (crossing(one, 4)) hit |= 4
    one = one.slice(-4)
  }
  if (mask & 8) {
    run = dir === Math.sign(run) ? run + dir : dir
    if (Math.abs(run) >= 8) hit |= 8
  }
  return hit ? -hit : [two, one, run]
}

const compiled = new Map()
function machine(mask) {
  if (compiled.has(mask)) return compiled.get(mask)
  const states = [],
    ids = new Map(),
    rows = []
  function intern(s) {
    if (typeof s === 'number') return s
    const key = s.join('|')
    if (!ids.has(key)) {
      ids.set(key, states.length)
      states.push(s)
    }
    return ids.get(key)
  }
  intern([[], [], 0])
  // The array iterator sees states appended by intern.
  for (const s of states) rows.push(letters.map((c) => intern(advance(s, c, mask))))
  // Refine equivalence classes until every future word has identical
  // first-alarm time and simultaneous mask for members of each class.
  let classes = rows.map(() => 0),
    count = 1,
    table
  for (;;) {
    const map = new Map()
    table = []
    classes = rows.map((row) => {
      const edges = row.map((v) => (v < 0 ? v : classes[v]))
      const key = edges.join()
      if (!map.has(key)) {
        map.set(key, map.size)
        table.push(...edges)
      }
      return map.get(key)
    })
    if (map.size === count) break
    count = map.size
  }
  const result = { count, raw: states.length, edges: Int32Array.from(table) }
  compiled.set(mask, result)
  return result
}

function trace(m, history) {
  let state = 0
  for (let i = 0; i < history.length; i++) {
    state = m.edges[state * 9 + 4 + zone(history[i])]
    if (state < 0) return { at: i + 1, mask: -state }
  }
  return state
}

function propagate(m, state, p, horizon) {
  let restricted = 0
  let a = new Float64Array(m.count),
    b = new Float64Array(m.count)
  a[state] = 1
  const hits = Array(16).fill(0),
    curve = []
  for (let t = 0; t < horizon; t++) {
    restricted += a.reduce((n, v) => n + v, 0)
    b.fill(0)
    for (let i = 0; i < m.count; i++) {
      if (!a[i]) continue
      for (let j = 0; j < 9; j++) {
        const dest = m.edges[i * 9 + j],
          amount = a[i] * p[j]
        if (dest < 0) hits[-dest] += amount
        else b[dest] += amount
      }
    }
    const swap = a
    a = b
    b = swap
    curve.push(
      Math.min(
        1,
        hits.reduce((s, v) => s + v, 0),
      ),
    )
  }
  hits[0] = a.reduce((s, v) => s + v, 0)
  if (Math.abs(hits.reduce((s, v) => s + v, 0) - 1) > 1e-10) throw Error('probability mass')
  return { at: 0, curve, hits, restricted }
}

export function forecast(x, mask, mean) {
  validate(x)
  check(Number.isInteger(mask) && mask >= 1 && mask <= 15, 'mask')
  const p = probabilities(x.step, mean),
    m = machine(mask),
    state = trace(m, x.history)
  if (typeof state !== 'number') return state
  const { curve, hits } = propagate(m, state, p, x.horizon)
  return { at: 0, curve, hits }
}

export function solve(x) {
  validate(x)
  const policies = []
  for (let mask = 1; mask <= 15; mask++) {
    const m = machine(mask)
    const steady = forecast(x, mask, 0)
    if (steady.at) {
      policies.push({ mask, prior: steady })
      continue
    }
    const down = forecast(x, mask, -x.shift),
      up = forecast(x, mask, x.shift)
    const reset = forecast({ ...x, history: [] }, mask, 0)
    const risk = steady.curve.at(-1)
    const floor = Math.min(down.curve.at(-1), up.curve.at(-1))
    policies.push({
      mask,
      states: m.count,
      raw: m.raw,
      steady,
      down,
      up,
      reset,
      risk,
      floor,
      fits: risk <= x.cap * (1 + 1e-12),
    })
  }
  // Don't suggest switching rules after an observed signal. Ignore
  // policies unable to signal in the available observation window.
  const prior = policies[14].prior ?? null
  const viable = policies.filter((p) => p.fits && p.floor > 0)
  function choose(pool) {
    if (prior || !pool.length) return null
    const top = Math.max(...pool.map((p) => p.floor))
    const finalists = pool.filter((p) => top - p.floor <= 1e-12)
    const safest = Math.min(...finalists.map((p) => p.risk))
    return finalists.find((p) => p.risk - safest <= 1e-12).mask
  }
  return {
    input: x,
    best: choose(viable),
    bestWithR1: choose(viable.filter((p) => p.mask & 1)),
    prior,
    policies,
  }
}

// For comparison to published continuous zero-state run lengths.
// Drop the tail only when a geometric bound from rule 1 permits it.
export function runLength(mask) {
  check(mask === 1 || mask === 15, 'mask')
  const m = machine(mask),
    p = probabilities(0, 0),
    t = 14000
  const { restricted, hits } = propagate(m, 0, p, t)
  return { estimate: restricted, tailBound: hits[0] / (p[0] + p[8]), states: m.count }
}

export function csv(report) {
  const rows = [
    [
      'enabled_mask',
      'prior_at',
      'prior_mask',
      'horizon',
      'rounding_centisigma',
      'shift_sigma',
      'cap',
      'false_alarm',
      'reset_false_alarm',
      'detect_down',
      'detect_up',
      'min_detection',
      'fits_cap',
      'selected',
      'selected_if_r1_required',
    ],
  ]
  const { input: x, best } = report
  for (const p of report.policies) {
    const left = [p.mask, p.prior?.at ?? '', p.prior?.mask ?? '', x.horizon, x.step, x.shift, x.cap]
    rows.push([
      ...left,
      ...(p.prior
        ? Array(8).fill('')
        : [
            p.risk,
            p.reset.curve.at(-1),
            p.down.curve.at(-1),
            p.up.curve.at(-1),
            p.floor,
            +p.fits,
            +(best === p.mask),
            +(report.bestWithR1 === p.mask),
          ]),
    ])
  }
  return rows.map((r) => r.join(',')).join('\r\n') + '\r\n'
}
