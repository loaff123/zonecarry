// Synthetic monitoring designs. Node 24 on Linux. No measurements from a plant.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpus } from 'node:os'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { forecast, solve } from './core.mjs'

const budget = { msPerJob: 3000, peakKiB: 384 * 1024 }
const designSeed = 547031
const trials = 40000

// Mulberry32, open interval for Box-Muller.
function uniform(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296
  }
}

// All histories are clean even under the full set. Deliberately include both
// sides, exact boundaries, short starts, near hits and a long in-control run.
const histories = [
  [],
  [0],
  [2.5],
  [-2.25, 0.25],
  [1.1, 1.7, 1.4, 0],
  [-1.8, -1.2, -1.5],
  [0.2, 0.2, 0.5, 0.7, 0.9, 0.4, 0.3],
  [-0.9, -0.5, -0.7, -0.3, -0.3, -0.2, -0.1],
  [0, 1, -1, 2, -2, 3, -3],
  [0.2, -1.2, 0.5, 0, -0.4, 1.3, -1, 0.7, -0.2, 0.3, 0.6, 1.1],
]
function design() {
  const u = uniform(designSeed),
    cases = []
  function permute(values) {
    for (let i = values.length - 1; i > 0; i--) {
      const j = Math.floor(u() * (i + 1))
      ;[values[i], values[j]] = [values[j], values[i]]
    }
    return values
  }
  for (let mask = 1; mask <= 15; mask++)
    for (const sign of [0, 1, -1]) {
      const steps = permute([0, 0, 0, 1, 5, 10, 20, 31, 50, 100])
      const lengths = permute([1, 2, 3, 5, 8, 12, 20, 30, 50, 100])
      for (const [k, history] of histories.entries()) {
        const shift = [0.25, 0.5, 0.75, 1, 1.5, 2, 3][Math.floor(u() * 7)]
        cases.push({
          id: cases.length,
          mask,
          mean: sign * shift,
          input: { history: [...history], step: steps[k], horizon: lengths[k], shift, cap: 0.2 },
        })
      }
    }
  return cases
}

// Independent normal integration. On [0,6.5] the tail above 10 is < 8e-24.
// Use composite Simpson with spacing <= 1/512, then reflection.
function upper(x) {
  if (x < 0) return 1 - upper(-x)
  const n = 2 * Math.ceil((10 - x) * 256),
    h = (10 - x) / n
  let sum = Math.exp((-x * x) / 2) + Math.exp(-50)
  for (let j = 1; j < n; j++) {
    const z = x + j * h
    sum += (j % 2 ? 4 : 2) * Math.exp((-z * z) / 2)
  }
  return (sum * h) / (3 * Math.sqrt(2 * Math.PI))
}
function bins(step, mean) {
  const out = []
  let mass = 0
  for (const side of [-1, 1]) {
    const tail = [0, 1, 2, 3].map((k) => {
      const cut = step ? ((Math.floor((k * 100) / step) + 0.5) * step) / 100 : k
      return upper(cut - side * mean)
    })
    mass += tail[0]
    tail.push(0)
    for (let i = 0; i < 4; i++) out.push([side * (i + 0.5), tail[i] - tail[i + 1]])
  }
  if (step) out.push([0, 1 - mass])
  return out
}

// A direct look at the suffix ending now. Used by both independent baselines.
// If an earlier observation would have triggered a signal, this function
// still examines the window ending now. This is intentional for marginals.
function hit(z, n, mask) {
  if (mask & 1 && Math.abs(z[n - 1]) > 3) return true
  for (const [bit, width, needed, limit] of tests) {
    if (!(mask & bit) || n < width) continue
    let up = 0,
      down = 0
    for (let j = n - width; j < n; j++) {
      up += +(z[j] > limit)
      down += +(z[j] < -limit)
    }
    if (up >= needed || down >= needed) return true
  }
  return false
}
const tests = [
  [2, 3, 2, 2],
  [4, 5, 4, 1],
  [8, 8, 8, 0],
]

// Window-independence approximation. Integrate the JOINT enabled event at
// each time, given the supplied history but ignoring survival up to that
// time. Only different end times are assumed independent. At most five
// suffix values need enumeration. Earlier values matter only for run signs.
function independent({ history, step, horizon }, mask, mean) {
  const outcomes = bins(step, mean)
  const width = mask & 4 ? 5 : mask & 2 ? 3 : 1
  const longest = mask & 8 ? 8 : width
  const sideMass = (s) => outcomes.reduce((p, [v, w]) => p + (s * v > 0 ? w : 0), 0)
  const pPlus = sideMass(1),
    pMinus = sideMass(-1)
  function marginal(t) {
    const n = Math.min(history.length + t, longest)
    const z = new Float64Array(n)
    if (n > t) z.set(history.slice(t - n))
    const start = Math.max(0, n - width)
    // For eight on one side, require every earlier value on the same side.
    let plus = +(n === 8),
      minus = plus
    for (let j = 0; j < start; j++) {
      plus *= j < n - t ? +(z[j] > 0) : pPlus
      minus *= j < n - t ? +(z[j] < 0) : pMinus
    }
    function enumerate(j) {
      if (j < n) {
        let sum = 0
        for (const [value, prob] of outcomes) {
          z[j] = value
          sum += prob * enumerate(j + 1)
        }
        return sum
      }
      if (hit(z, n, mask & 7)) return 1
      if (n < 8) return 0
      const side = Math.sign(z[start])
      for (let k = start; k < n; k++) if (z[k] * side <= 0) return 0
      return side > 0 ? plus : minus
    }
    return enumerate(Math.max(n - t, start))
  }
  let survive = 1
  for (let t = 1; t <= Math.min(longest, horizon); t++) {
    const q = marginal(t)
    assert(q >= -1e-12 && q <= 1 + 1e-12)
    survive *= Math.pow(1 - Math.min(1, q), t === longest ? horizon - longest + 1 : 1)
  }
  return 1 - survive
}

// Sample actual independent observations. Check the original inequalities,
// including complete windows and ties, without any compiled state machine.
function simulation({ input: { history, horizon, step }, mask, mean, id }) {
  const seed = 858310 + id,
    u = uniform(seed)
  const z = new Float64Array(history.length + horizon)
  z.set(history)
  let count = 0
  for (let i = 0; i < trials; i++) {
    for (let j = history.length; j < z.length; j++) {
      const sample = mean + Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u())
      z[j] = step ? (Math.round((sample * 100) / step) * step) / 100 : sample
      if (hit(z, j + 1, mask)) {
        count++
        break
      }
    }
  }
  return { seed, count, risk: count / trials }
}
const ms = (x) => +x.toFixed(6)
function time(f) {
  const start = performance.now(),
    result = f()
  return [result, ms(performance.now() - start)]
}
function exact(input, mask, mean) {
  const a = forecast(input, mask, mean)
  assert.equal(a.at, 0)
  assert.equal(a.curve.length, input.horizon)
  const risk = a.curve.at(-1)
  assert(risk >= -1e-12 && risk <= 1 + 1e-12)
  return Math.min(1, Math.max(0, risk))
}
const methods = {
  carry: exact,
  reset: (x, m, d) => exact({ ...x, history: [] }, m, d),
  independent,
}
function measure(job) {
  const { id, mask, input, mean } = job
  const names = Object.keys(methods),
    values = {},
    timings = {}
  for (let j = 0; j < names.length; j++) {
    const key = names[(id + j) % names.length]
    ;[values[key], timings[key]] = time(() => methods[key](input, mask, mean))
  }
  if (!input.history.length || mask === 1) assert(Math.abs(values.carry - values.reset) < 1e-10)
  if (input.horizon === 1 || mask === 1) assert(Math.abs(values.carry - values.independent) < 1e-10)
  return { ...job, ...values, ms: timings }
}
function compare(rows, key) {
  const err = rows.map((r) => r[key] - r.carry)
  const abs = err.map(Math.abs),
    worst = Math.max(...abs)
  return {
    meanAbsolute: abs.reduce((p, q) => p + q, 0) / rows.length,
    worst,
    worstId: rows[abs.indexOf(worst)].id,
    over: err.filter((x) => x > 1e-10).length,
    under: err.filter((x) => x < -1e-10).length,
    tied: abs.filter((x) => x <= 1e-10).length,
    inControlCapDisagreements: rows
      .filter((r) => r.mean === 0)
      .filter((r) => r[key] <= r.input.cap !== r.carry <= r.input.cap).length,
  }
}
function stats(times) {
  const sorted = [...times].sort((a, b) => a - b),
    mid = Math.floor(times.length / 2)
  return {
    median: (sorted[mid] + sorted[times.length - 1 - mid]) / 2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1),
  }
}

const stressInputs = [0, 31, 100].map((step, k) => ({
  history: [[], histories[6], Array.from({ length: 200 }, (_, i) => (i % 2 ? 0.5 : -0.5))][k],
  horizon: 100,
  step,
  shift: [0.25, 1, 3][k],
  cap: 0.2,
}))
function stress(input) {
  const [report, ms] = time(() => solve(input))
  assert.equal(report.policies.length, 15)
  for (const p of report.policies)
    for (const k of ['steady', 'down', 'up', 'reset'])
      assert.equal(p[k].curve.length, input.horizon)
  return { input, ms, peakKiB: process.resourceUsage().maxRSS }
}
function run() {
  const [fresh, wallMs] = time(() =>
    spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--cold'], {
      encoding: 'utf8',
      timeout: budget.msPerJob + 3000,
    }),
  )
  assert.equal(fresh.status, 0, fresh.stderr || fresh.error?.message)
  const cold = { ...JSON.parse(fresh.stdout), wallMs }
  const cases = design()
  stress(stressInputs[0])
  for (let m = 0; m < 15; m++) measure(cases[30 * m + 8])
  const rows = cases.map(measure)
  const stressRuns = stressInputs.map(stress)
  const timings = Object.fromEntries(
    Object.keys(methods).map((k) => [k, stats(rows.map((r) => r.ms[k]))]),
  )
  const comparisons = Object.fromEntries(['reset', 'independent'].map((k) => [k, compare(rows, k)]))
  const simulations = []
  // Ten pre-specified masks, all three means. Rotate history index per shift.
  for (const [i, mask] of [1, 2, 4, 8, 3, 6, 7, 9, 12, 15].entries())
    for (let j = 0; j < 3; j++) {
      const row = rows[(mask - 1) * 30 + 10 * j + ((i + 3 * j) % 10)]
      const [sample, ms] = time(() => simulation(row))
      const reference = row.carry
      const tolerance = 6 * Math.sqrt((reference * (1 - reference)) / trials) + 0.001
      const error = Math.abs(sample.risk - reference)
      simulations.push({
        id: row.id,
        ...sample,
        reference,
        tolerance,
        error,
        ms,
        pass: error <= tolerance,
      })
    }
  const peakKiB = Math.max(cold.peakKiB, process.resourceUsage().maxRSS)
  const slowest = Math.max(
    cold.ms,
    cold.wallMs,
    ...Object.values(timings).map((r) => r.max),
    ...stressRuns.map((r) => r.ms),
    ...simulations.map((r) => r.ms),
  )
  const passed =
    slowest < budget.msPerJob &&
    peakKiB < budget.peakKiB &&
    simulations.every((r) => r.pass) &&
    Object.values(comparisons).every((r) => r.worst > 0.01)
  const inControl = rows.filter((r) => r.mean === 0)
  const nominal = Object.fromEntries(
    ['reset', 'independent'].map((k) => [k, compare(inControl, k)]),
  )
  const summary = {
    cases: rows.length,
    inControl: inControl.length,
    nominal,
    comparisons,
    timings,
    budget,
    slowest,
    peakKiB,
    simulations: simulations.length,
    maxSamplingError: Math.max(...simulations.map((r) => r.error)),
    passed,
  }
  const metadata = {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0].model,
    synthetic: true,
    generator: 'Mulberry32',
    designSeed,
    trials,
  }
  console.log(JSON.stringify({ metadata, summary, cold, stressRuns, simulations, rows }))
  if (!passed) process.exitCode = 1
}
if (process.argv[2] === '--cold') console.log(JSON.stringify(stress(stressInputs[0])))
else run()
