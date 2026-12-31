import { solve, csv, validate } from './core.mjs'
import demo from './demo.mjs'

const $ = (id) => document.getElementById(id)
const t = (en, cn) => (zh ? cn : en)
const rules = (m) => [1, 2, 4, 8].flatMap((bit, i) => (m & bit ? ['R' + (i + 1)] : [])).join('+')
const pct = (p) =>
  p > 0 && p < 0.00005 ? '<0.005%' : p >= 0.99995 ? '>99.995%' : (100 * p).toFixed(2) + '%'
const colors = ['#b43f15', '#53657e', '#006958', '#2656b0']
const lines = ['steady', 'reset', 'up', 'down']
let originalCap, displayedCap
let zh = false,
  report = solve(demo),
  mask = 15,
  dirty = false,
  serial = 0
function el(type, txt = '', cls = '') {
  const n = document.createElement(type)
  n.textContent = txt
  n.className = cls
  return n
}
function select(m) {
  mask = m
  draw()
  $('focusPanel').scrollIntoView({ block: 'start' })
  $('prob').tabIndex = -1
  $('prob').focus({ preventScroll: true })
}
function save(name, content, type) {
  const a = el('a')
  a.href = URL.createObjectURL(new Blob([content], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
function input(x) {
  validate(x)
  $('points').value = x.history.join(', ')
  $('step').value = x.step / 100
  $('shift').value = x.shift
  $('cap').value = +(x.cap * 100).toPrecision(15)
  originalCap = x.cap
  displayedCap = $('cap').value
  $('horizon').value = x.horizon
}
function changed() {
  dirty = true
  serial++
  $('save').disabled = $('csv').disabled = true
  $('pending').textContent = $('alert').textContent = t(
    'Edits pending. Charts still show the last run.',
    '输入已改动，图表仍为上次结果。',
  )
}
function parse() {
  const raw = $('points').value.trim()
  const parts = raw ? raw.replaceAll('，', ',').split(/\s*,\s*|\s+/) : []
  if (parts.some((p) => !/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(p))) throw Error('z')
  return {
    history: parts.map(Number),
    horizon: $('horizon').valueAsNumber,
    step: Math.round(100 * $('step').valueAsNumber),
    shift: $('shift').valueAsNumber,
    cap: $('cap').value === displayedCap ? originalCap : $('cap').valueAsNumber / 100,
  }
}
function apply(x, reset = false) {
  const next = solve(x)
  serial++
  dirty = false
  report = next
  if (reset) mask = 15
  $('pending').textContent = $('alert').textContent = ''
  $('csv').disabled = $('save').disabled = false
  $('cursor').max = x.horizon
  $('cursor').value = x.horizon
  draw()
}
function load(x) {
  input(x)
  apply(x, true)
}
function error(e) {
  $('alert').textContent =
    t('Check input · ', '检查输入 · ') + (e instanceof SyntaxError ? 'JSON' : e.message)
  $('alert').scrollIntoView({ block: 'center' })
}
$('edit').onclick = () => {
  $('points').focus()
  $('past').scrollIntoView({ block: 'start' })
}
$('form').oninput = changed
$('form').onsubmit = (e) => {
  e.preventDefault()
  try {
    apply(parse())
    select(mask)
  } catch (err) {
    error(err)
  }
}
$('example').onclick = () => load(demo)
$('streak').onclick = () => load({ ...demo, history: [0.6, 0.9, 0.3, 0.7, 0.2, 0.8, 0.4] })
$('empty').onclick = () => {
  $('points').value = ''
  changed()
  $('form').requestSubmit()
}
$('lang').onclick = () => {
  zh = !zh
  draw()
  if (dirty) changed()
}
$('open').onclick = () => $('file').click()
$('file').onchange = async () => {
  const f = $('file').files[0],
    token = ++serial
  $('file').value = ''
  if (!f) return
  try {
    if (f.size > 65536) throw Error('64 KiB')
    const raw = await f.arrayBuffer()
    if (token !== serial) return
    load(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(raw)))
  } catch (e) {
    error(e)
  }
}
$('save').onclick = () =>
  save('history.json', JSON.stringify(report.input, null, 2) + '\n', 'application/json')
$('csv').onclick = () => save('zonecarry.csv', csv(report), 'text/csv;charset=utf-8')
$('cursor').oninput = chart

function svg(id, w, h, name) {
  const ns = 'http://www.w3.org/2000/svg'
  const root = document.createElementNS(ns, 'svg')
  root.setAttribute('viewBox', [0, 0, w, h].join(' '))
  root.setAttribute('role', 'img')
  root.setAttribute('aria-label', name)
  $(id).replaceChildren(root)
  return (type, attrs, txt = '') => {
    const n = document.createElementNS(ns, type)
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v)
    n.textContent = txt
    root.append(n)
  }
}
function historyPlot() {
  const { history } = report.input
  const w = Math.max(230, $('spark').clientWidth),
    h = 92
  const add = svg('spark', w, h, t('Observed standardized readings', '历史标准化读数'))
  const max = Math.max(3, ...history.map(Math.abs))
  const y = (z) => 46 - (39 * z) / max
  const x = (i) => (history.length < 2 ? (w + 22) / 2 : 30 + (i * (w - 36)) / (history.length - 1))
  for (const v of [-2, -1, 0, 1, 2]) {
    add('line', {
      x1: 24,
      x2: w,
      y1: y(v),
      y2: y(v),
      stroke: v ? '#dce2eb' : '#7e90a5',
      'stroke-dasharray': v ? '4 4' : 'none',
    })
    if (v === 0 || (Math.abs(v) === 2 && max <= 6))
      add('text', { x: 0, y: y(v) + 4, fill: '#445871', 'font-size': 11 }, v + 'σ')
  }
  if (!history.length) return
  add('polyline', {
    points: history.map((v, i) => [x(i), y(v)].join(',')).join(' '),
    fill: 'none',
    stroke: '#244f92',
    'stroke-width': 2,
  })
  history.forEach((z, i) =>
    add('circle', {
      cx: x(i),
      cy: y(z),
      r: history.length > 40 ? 1.5 : 3.4,
      fill: i < report.input.history.length - 7 ? '#53657e' : '#006958',
    }),
  )
}
function chart() {
  const p = report.policies[mask - 1]
  if (p.prior) return
  const { shift, horizon: n } = report.input,
    k = +$('cursor').value
  const w = Math.max(235, $('graph').clientWidth),
    h = w < 460 ? 194 : 224
  const add = svg('graph', w, h, t('Cumulative first signal probabilities', '累计首次报警概率'))
  const X = (i) => 40 + ((w - 55) * i) / n,
    Y = (v) => h - 26 - v * (h - 40)
  const label = (x, y, str, anchor = 'end') =>
    add('text', { x, y, fill: '#485c72', 'font-size': 11, 'text-anchor': anchor }, str)
  for (const a of [0, 0.25, 0.5, 0.75, 1]) {
    add('line', { x1: 40, x2: w - 15, y1: Y(a), y2: Y(a), stroke: '#dbe3ed' })
    label(35, Y(a) + 4, a * 100 + '%')
  }
  const axis = Array.from(new Set([0, 1, 2, 3, 4, 5].map((v) => Math.round((v * n) / 5))))
  for (const i of axis) label(X(i), h - 7, i, 'middle')
  const names = [
    t('Stable', '稳定过程'),
    t('Stable · reset', '稳定 · 重置'),
    t('Shift +', '偏移 +') + shift + 'σ',
    t('Shift −', '偏移 −') + shift + 'σ',
  ]
  $('legend').replaceChildren()
  const keys = ['none', '7 4', 'none', '3 4']
  add('line', {
    x1: X(k),
    x2: X(k),
    y1: Y(0),
    y2: Y(1),
    stroke: '#48678f',
    'stroke-dasharray': '2 3',
  })
  lines.forEach((field, i) => {
    const values = [0, ...p[field].curve]
    add('polyline', {
      points: values.map((v, j) => X(j) + ',' + Y(v)).join(' '),
      stroke: colors[i],
      fill: 'none',
      'stroke-width': i % 2 ? 2.5 : 3,
      'stroke-dasharray': keys[i],
    })
    add('circle', { cx: X(k), cy: Y(values[k]), r: 4, fill: colors[i], stroke: 'white' })
    const row = el('div'),
      swatch = el('i')
    swatch.style.borderColor = colors[i]
    if (i % 2) swatch.style.borderTopStyle = 'dashed'
    row.append(swatch, el('span', names[i]), el('b', pct(values[k])))
    $('legend').append(row)
  })
  $('reading').textContent = t('By point ', '截至第 ') + k + t(' of ', ' 点 / ') + n
}

function panel() {
  const p = report.policies[mask - 1]
  $('horizonTag').textContent = t('Next ', '未来 ') + report.input.horizon + t(' points', ' 点')
  const buttons = $('switches')
  if (!buttons.children.length)
    for (let i = 0; i < 4; i++) {
      const b = el('button')
      b.onclick = () => {
        if (mask !== 1 << i) {
          mask ^= 1 << i
          draw()
        }
      }
      buttons.append(b)
    }
  const short = t(
    ['> 3σ', '2 of 3', '4 of 5', '8 same side'],
    ['> 3σ', '3 中 2', '5 中 4', '同侧 8 点'],
  )
  Array.from(buttons.children).forEach((b, i) => {
    b.textContent = 'R' + (i + 1) + ' · ' + short[i]
    b.setAttribute('aria-pressed', !!(mask & (1 << i)))
    b.setAttribute('aria-disabled', mask === 1 << i)
  })
  $('result').hidden = !!p.prior
  $('prior').textContent = p.prior
    ? t('Already signalled at reading ', '历史中已报警，读数编号 ') +
      p.prior.at +
      ' · ' +
      rules(p.prior.mask) +
      t('. Review that event before forecasting.', '。请先复核该事件。')
    : ''
  if (p.prior) return
  const reset = p.reset.curve.at(-1)
  const items = [
    [t('False alarm', '误报概率'), p.risk],
    [t('If reset', '若重置'), reset],
    [t('Min. detection', '较低检出率'), p.floor],
  ]
  $('numbers').replaceChildren(
    ...items.map(([name, v]) => {
      const div = el('div')
      div.append(el('small', name), el('strong', pct(v)))
      return div
    }),
  )
  chart()
  $('causes').replaceChildren(
    ...p.steady.hits.flatMap((v, i) =>
      v > 0 ? [el('span', (i ? rules(i) : t('No hit', '无报警')) + ' · ' + pct(v))] : [],
    ),
  )
}
function table() {
  const { best, policies, input, prior } = report
  $('pick').hidden = !best
  $('pick').onclick = () => select(best)
  $('summary').parentNode.classList.toggle('issue', !best)
  $('summary').textContent = prior
    ? t('Historical signal at #', '历史报警 #') +
      prior.at +
      ' · ' +
      rules(prior.mask) +
      t('. No ranking after a hit.', '，暂停推荐。')
    : best
      ? t('At a ', '在 ') +
        pct(input.cap) +
        t(' false-alarm cap, ', ' 的误报上限下，') +
        rules(best) +
        t(' has the highest minimum detection probability at ', ' 的双向最低检出概率最高，为 ') +
        pct(policies[best - 1].floor) +
        t('.', '。')
      : t(
          'No combination meets this cap with a positive chance of detection.',
          '没有组合能在该上限内提供正的检出概率。',
        )
  const held = report.bestWithR1
  $('keep').hidden = !!prior || !best
  $('required').textContent = held
    ? t('If the 3σ rule must stay enabled, ', '若必须保留 3σ 规则，') +
      rules(held) +
      t(' achieves ', ' 的双向最低检出率为 ') +
      pct(policies[held - 1].floor) +
      t(' minimum detection.', '。')
    : t('No eligible option retains the 3σ rule.', '没有符合限制且保留 3σ 规则的组合。')
  $('pickR1').hidden = !held || held === best
  $('pickR1').onclick = () => select(held)
  $('pickR1').textContent = t('Inspect with R1', '查看保留 R1 的组合')
  const node = el('table'),
    head = el('thead'),
    hr = el('tr'),
    body = el('tbody')
  const columns = t(
    ['Inspect', 'Stable', 'Reset', 'Down', 'Up', 'Cap check'],
    ['查看组合', '稳定', '重置', '下移', '上移', '误报限制'],
  )
  for (const label of columns) hr.append(el('th', label))
  head.append(hr)
  node.append(head, body)
  const sorted = policies.slice().sort((a, b) => (a.risk ?? 2) - (b.risk ?? 2) || a.mask - b.mask)
  for (const p of sorted) {
    const row = el('tr', '', p.mask === mask ? 'selected' : '')
    const first = el('td'),
      b = el('button', rules(p.mask))
    b.onclick = () => select(p.mask)
    b.setAttribute('aria-pressed', p.mask === mask)
    first.append(b)
    row.append(first)
    if (p.prior) {
      const cell = el(
        'td',
        t('Prior hit #', '此前已报警 #') + p.prior.at + ' · ' + rules(p.prior.mask),
        'bad',
      )
      cell.colSpan = 5
      row.append(cell)
    } else {
      linesForTable(p).forEach((v, i) => {
        const c = el('td', pct(v))
        c.dataset.title = columns[i + 1]
        c.title = (100 * v).toFixed(8) + '%'
        row.append(c)
      })
      row.append(
        el(
          'td',
          p.mask === best
            ? t('★ Best minimum', '★ 最优')
            : p.fits
              ? t('Within', '符合')
              : t('Over', '超过'),
          p.fits ? 'good' : 'bad',
        ),
      )
    }
    body.append(row)
  }
  $('table').replaceChildren(node)
}
function linesForTable(p) {
  return [p.risk, p.reset.curve.at(-1), p.down.curve.at(-1), p.up.curve.at(-1)]
}

function draw() {
  const x = report.input
  document.documentElement.lang = t('en', 'zh-CN')
  document.title = 'ZoneCarry · ' + t('Control charts', '控制图')
  const demoHistory = JSON.stringify(x.history) === JSON.stringify(demo.history)
  const copy = {
    mode: t('Live calculation · local only', '本机实时计算'),
    lang: t('简体中文', 'English'),
    topic: t('Control charts  /  Western Electric', '控制图  /  西部电气规则'),
    heading: t('Alarm risk at handover', '交接班后的报警风险'),
    edit: t('Edit inputs', '编辑输入'),
    open: t('Open JSON', '导入 JSON'),
    save: t('Save inputs', '保存输入'),
    past: t('Observed history', '历史读数'),
    pointsLabel: t('Standardized readings · oldest first', '标准化读数 · 从早到晚'),
    source: demoHistory
      ? t(
          'NIST flow example · 10 batches. The last five are above the centre.',
          'NIST 流量示例 · 10 批，最近五批均高于中心线。',
        )
      : t(
          'Up to 200 z-scores, separated by commas or spaces. Leave empty for a fresh start.',
          '最多 200 个 z 分数，用空格或逗号分隔。留空从头开始。',
        ),
    example: t('NIST flow', 'NIST 流量'),
    streak: t('Seven above', '连续七次偏高'),
    empty: t('Clear', '清空'),
    nLabel: t('Next points', '未来点数'),
    shiftLabel: t('Mean shift ±σ', '均值偏移 ±σ'),
    stepLabel: t('Rounding (σ)', '舍入步长 (σ)'),
    capLabel: t('False alarm cap (%)', '误报上限 (%)'),
    stepHint: t(
      'Rounding applies to future readings only. Use 0 for continuous values.',
      '仅将未来读数舍入至步长的整数倍，0 表示连续值。',
    ),
    apply: t('Recalculate', '重新计算'),
    prob: t('First signal probability', '首次报警概率'),
    breakTitle: t('Which rules fire first?', '哪些规则首先触发？'),
    overlap: t(
      'Stable process, full horizon. A simultaneous hit appears once under the combined rule names.',
      '稳定过程、完整预测期。同时触发的规则合并记录一次。',
    ),
    compareTitle: t('Compare all 15 combinations', '比较全部 15 种组合'),
    csv: t('Download CSV', '下载 CSV'),
    hint: t(
      'Select a combination to inspect. Ranked by false-alarm probability. The cap applies to the entire horizon, allowing 10⁻¹² relative numerical tolerance.',
      '点选组合查看详情。按误报概率升序排列。上限针对整个预测期，按未舍入值判断，允许 10⁻¹² 相对计算误差。',
    ),
    pick: t('Inspect best', '查看最优组合'),
    assumptions: t('How to read this model', '如何解读模型'),
    model: t(
      'Each future standardized reading is independent and normal with unit standard deviation. The mean stays at zero or moves immediately up or down. Detection is the chance of any signal after that shift. The comparison maximizes the lower of the two detection probabilities under the false-alarm cap. Reset forgets the entire history.',
      '假定未来标准化读数独立、服从标准差为 1 的正态分布，均值保持为零或立即向上、向下偏移。检出率指偏移后触发任一报警的概率。比较时在误报上限内最大化双向检出率中的较小值。重置会清空全部历史。',
    ),
    caution: t(
      'Only complete windows count. Exact boundary values do not exceed a limit. Centre ties break a side run. These probabilities depend on the model. Estimated limits, drift and autocorrelation can change them. Use for planning before a run. Never discard a signal by changing rules.',
      '只判断完整窗口。等于阈值不算超限，正好落在中心线会中断同侧连串。概率依赖模型，估计误差、漂移和自相关都可能改变结果。用于事前规划，请勿事后改规则消除报警。',
    ),
    local: t(
      'Calculated in your browser. No uploads or autosave.',
      '计算仅在浏览器内进行，不上传或自动保存。',
    ),
  }
  for (const [id, v] of Object.entries(copy)) $(id).textContent = v
  const definitions = t(
    [
      'One point beyond 3σ in either direction.',
      'At least two of three beyond 2σ on the same side.',
      'At least four of five beyond 1σ on the same side.',
      'Eight consecutive points strictly on one side of the centre.',
    ],
    [
      '一个点超过任一侧 3σ。',
      '连续三点中至少两点在同侧超过 2σ。',
      '连续五点中至少四点在同侧超过 1σ。',
      '连续八点严格位于中心线同一侧。',
    ],
  )
  $('rules').replaceChildren(...definitions.map((v) => el('li', v)))
  historyPlot()
  panel()
  table()
}
load(demo)
new ResizeObserver(() => {
  historyPlot()
  chart()
}).observe(document.querySelector('.grid'))
