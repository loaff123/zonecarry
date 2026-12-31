import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { zone, probabilities, forecast, solve, runLength, csv } from './core.mjs'
import demo, { flows } from './demo.mjs'
const near = (a, b, e = 1e-11) => assert(Math.abs(a - b) <= e, a + ' vs ' + b)
const clean = { ...demo, history: [] }

test('Published NIST flow observations, limits and example policies', () => {
  const mean = flows.reduce((a, b) => a + b) / 10
  const mr = flows.slice(1).reduce((a, v, i) => a + Math.abs(v - flows[i]), 0) / 9
  near(mean, 50.81)
  near(mr, 1.8778, 0.00005)
  near(mean + (3 * mr) / 1.128, 55.8041, 0.0001)
  assert.deepEqual(demo.history.map(zone), [-1, -2, -1, 1, -2, 1, 2, 1, 2, 1])
  const r = solve(demo)
  assert.equal(r.policies.length, 15)
  assert.equal(r.best, 6)
  assert.equal(r.bestWithR1, 3)
  near(r.policies[14].risk, 0.31455304644231535)
  near(r.policies[14].reset.curve.at(-1), 0.21950221329)
  near(r.policies[5].floor, 0.90192149804)
})
test('NIST run length references for a fresh continuous chart', () => {
  const a = runLength(1),
    b = runLength(15)
  console.log({ threeSigma: a, combined: b })
  near(a.estimate, 370.398347345, 1e-7)
  near(b.estimate, 91.75, 0.005)
  assert(a.tailBound < 1e-10 && b.tailBound < 1e-10)
})
test('Equality at a cap changes the best policy. Count all binary words.', () => {
  let count = 0
  for (let k = 0; k < 16384; k++) if (/0{8}|1{8}/.test(k.toString(2).padStart(14, '0'))) count++
  assert.equal(count, 512)
  const x = { ...clean, horizon: 14, cap: count / 16384 }
  const r = solve(x)
  near(r.policies[7].risk, x.cap)
  assert.equal(r.best, 8)
  assert.equal(solve({ ...x, cap: x.cap - 1e-10 }).best, 2)
  assert.equal(solve({ ...x, cap: 0 }).best, null)
})
test('Disabled startup rules do not win a zero cap', () => {
  assert.equal(solve({ ...clean, horizon: 1, cap: 0 }).best, null)
})
test('First simultaneous signal retained and ranking suppressed', () => {
  const h = [0.3, 0.4, 0.1, 1.1, 1.2, 0.6, 2.4, 3.8, 4]
  const r = solve({ ...demo, history: h })
  assert.deepEqual(r.prior, { at: 8, mask: 15 })
  assert.equal(r.best, null)
  assert.equal(r.bestWithR1, null)
  const a = forecast({ ...demo, history: h.slice(0, 7), horizon: 1 }, 15, 0)
  near(a.hits[15], 0.00134989803163)
  near(a.hits[1], 0.00134989803163)
  near(a.hits[0], 0.5 - 0.00134989803163)
})
test('Full windows can force the next hit regardless of its value', () => {
  const x = { ...clean, history: [2.5, 2.5], horizon: 1 }
  near(forecast(x, 2, 0).hits[2], 1)
  near(forecast({ ...x, history: [2, 2] }, 2, 0).hits[2], 0)
})
test('Centre breaks a run. Seven nonzero points, then rounded centre mass', () => {
  const x = { ...clean, history: Array(7).fill(0.5), horizon: 1 }
  near(forecast(x, 8, 0).hits[8], 0.5)
  near(forecast({ ...x, step: 100 }, 8, 0).hits[8], 0.3085375387259869)
  near(forecast({ ...x, history: [...x.history, 0] }, 8, 0).hits[8], 0)
})
test('Independent tails and exact limits', () => {
  assert.deepEqual([-3, -2, -1, 0, 1, 2, 3].map(zone), [-3, -2, -1, 0, 1, 2, 3])
  const x = { ...clean, horizon: 100 }
  const r = forecast(x, 1, 0)
  near(r.curve.at(-1), 1 - Math.pow(1 - 0.00269979606326, 100), 1e-9)
  assert.equal(forecast({ ...x, history: [3, -3] }, 1, 0).at, 0)
})
test('All quantization steps, odds and mirror symmetry', () => {
  for (let k = 0; k <= 100; k++)
    for (const m of [0, 0.1, 1, 2.8, 3]) {
      const a = probabilities(k, m),
        b = probabilities(k, -m).reverse()
      near(
        a.reduce((s, v) => s + v, 0),
        1,
      )
      a.forEach((v, i) => {
        assert(v >= 0)
        near(v, b[i])
      })
    }
})
test('One hundred observations, monotonic risk and probability conservation', () => {
  const x = { ...demo, horizon: 100, step: 31, shift: 3 }
  const a = solve(x),
    b = solve({ ...x, history: x.history.map((v) => -v) })
  for (const [i, p] of a.policies.entries()) {
    near(p.up.curve.at(-1), b.policies[i].down.curve.at(-1))
    for (const q of [p.steady, p.up, p.down, p.reset]) {
      assert(q.curve.every((v, j) => v >= 0 && v <= 1 && (!j || v >= q.curve[j - 1])))
      near(
        q.hits.reduce((s, v) => s + v),
        1,
      )
      near(q.hits[0] + q.curve.at(-1), 1)
    }
    for (const other of a.policies)
      if ((p.mask & other.mask) === p.mask) assert(p.risk <= other.risk + 1e-12)
  }
})
test('Rectangular CSV even with blocked forecasts', () => {
  const rows = csv(solve({ ...demo, history: [4] }))
    .trim()
    .split('\r\n')
  assert.equal(rows.length, 16)
  assert(rows.every((v) => v.split(',').length === 15))
  assert(rows[1].endsWith(',,,,,,,,'))
})
test('CLI rejects oversized stdin and invalid UTF8', () => {
  for (const input of [Buffer.alloc(65537, 32), Buffer.from([255])]) {
    const r = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./cli.mjs', import.meta.url)), '-'],
      { input },
    )
    assert.equal(r.status, 1)
    assert.equal(r.stdout.length, 0)
  }
})
for (const [name, value] of Object.entries({
  empty: null,
  bad: [1],
  nan: { ...clean, shift: NaN },
  duplicateFieldAlias: { ...clean, sigma: 1 },
  tooLong: { ...clean, history: Array(201).fill(0) },
  strings: { ...clean, history: ['1'] },
  range: { ...clean, step: 101 },
  fraction: { ...clean, step: 1.5 },
  zero: { ...clean, horizon: 0 },
  cap: { ...clean, cap: -1 },
  limit: { ...clean, horizon: 101 },
})) {
  test('Reject ' + name, () => assert.throws(() => solve(value), RangeError))
}
