import { computeChipDistribution } from '/lib/index.js'

const canvas = document.getElementById('chart')
const ctx = canvas.getContext('2d')
const form = document.getElementById('form')
const overlay = document.getElementById('overlay')
const overlayText = document.getElementById('overlayText')
const summary = document.getElementById('summary')
const submitBtn = document.getElementById('submit')

const COLORS = {
  ink: '#1a1f1c',
  muted: '#5c675f',
  line: '#c5ccc0',
  grid: 'rgba(92, 103, 95, 0.14)',
  up: '#c43c2c',
  down: '#1f7a4c',
  profit: 'rgba(31, 122, 76, 0.7)',
  loss: 'rgba(196, 60, 44, 0.5)',
  cost: '#2a5ea8',
  price: '#1a1f1c',
  chipTrack: 'rgba(26, 31, 28, 0.04)',
  cross: 'rgba(26, 31, 28, 0.45)',
  tipBg: 'rgba(244, 246, 242, 0.94)',
  tipBorder: '#c5ccc0',
}

/** @type {{ bars: any[], chip: any, symbol: string, mode?: string } | null} */
let data = null
/** @type {Map<number, any>} */
const chipCache = new Map()
let viewStart = 0
let viewCount = 60
let priceMin = 0
let priceMax = 1
let animT = 1
let animRaf = 0
let drag = null
/** @type {{ x: number, y: number, barIndex: number } | null} */
let crosshair = null
let warmToken = 0

const layout = {
  padL: 12,
  padR: 12,
  padT: 18,
  padB: 28,
  chipW: 0,
  plotW: 0,
  plotH: 0,
  priceAxisW: 58,
  cssW: 0,
  cssH: 0,
}

function cssSize() {
  const parent = canvas.parentElement
  // client* 是内容盒，避免 getBoundingClientRect 含 border 导致每次重绘把容器撑高
  const w = Math.max(320, parent.clientWidth || 320)
  const h = Math.max(360, parent.clientHeight || 360)
  if (w === layout.cssW && h === layout.cssH && canvas.width > 0) {
    return { w, h }
  }

  const dpr = Math.max(1, window.devicePixelRatio || 1)
  canvas.width = Math.floor(w * dpr)
  canvas.height = Math.floor(h * dpr)
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  layout.cssW = w
  layout.cssH = h
  layout.chipW = Math.min(220, Math.max(120, Math.floor(w * 0.22)))
  layout.plotW = w - layout.padL - layout.padR - layout.chipW - layout.priceAxisW
  layout.plotH = h - layout.padT - layout.padB
  return { w, h }
}

function visibleBars() {
  if (!data?.bars?.length) return []
  const start = Math.max(0, Math.min(viewStart, data.bars.length - 1))
  const end = Math.min(data.bars.length, start + viewCount)
  return data.bars.slice(start, end)
}

function activeChip() {
  if (!data) return null
  if (crosshair && chipCache.has(crosshair.barIndex)) {
    return chipCache.get(crosshair.barIndex)
  }
  if (crosshair) {
    return ensureChipAt(crosshair.barIndex)
  }
  return data.chip
}

function activeBar() {
  if (!data?.bars?.length) return null
  if (crosshair) return data.bars[crosshair.barIndex] ?? null
  return data.bars[data.bars.length - 1]
}

function recomputePriceRange(bars, chip) {
  if (!bars.length) {
    priceMin = 0
    priceMax = 1
    return
  }
  let lo = Infinity
  let hi = -Infinity
  for (const b of bars) {
    lo = Math.min(lo, b.low)
    hi = Math.max(hi, b.high)
  }
  if (chip?.avgCost) {
    lo = Math.min(lo, chip.avgCost)
    hi = Math.max(hi, chip.avgCost)
  }
  const pad = (hi - lo) * 0.06 || hi * 0.01 || 1
  priceMin = lo - pad
  priceMax = hi + pad
}

function yOf(price) {
  const t = (priceMax - price) / (priceMax - priceMin || 1)
  return layout.padT + t * layout.plotH
}

function priceOfY(y) {
  const t = (y - layout.padT) / (layout.plotH || 1)
  return priceMax - t * (priceMax - priceMin)
}

function downsampleBins(bins, rows) {
  if (!bins?.length) return []
  const lo = priceMin
  const hi = priceMax
  const step = (hi - lo) / rows
  if (!(step > 0)) return []
  const out = Array.from({ length: rows }, () => 0)
  for (const { price, chips } of bins) {
    if (price < lo || price > hi) continue
    let i = Math.floor((price - lo) / step)
    if (i >= rows) i = rows - 1
    if (i < 0) i = 0
    out[i] += chips
  }
  return out.map((chips, i) => ({
    price: lo + (i + 0.5) * step,
    chips,
  }))
}

function serializeChip(result) {
  const bins = [...result.bins.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([price, chips]) => ({ price, chips }))
  return {
    avgCost: result.avgCost,
    profitRatio: result.profitRatio,
    totalChips: result.totalChips,
    priceStep: result.priceStep,
    peaks: result.peaks,
    bins,
  }
}

function ensureChipAt(index) {
  if (!data?.bars?.length) return null
  const i = Math.max(0, Math.min(index, data.bars.length - 1))
  if (chipCache.has(i)) return chipCache.get(i)

  const slice = data.bars.slice(0, i + 1)
  const close = slice[slice.length - 1]?.close
  const mode = data.mode === 'uniform' ? 'uniform' : 'triangle'
  const result = computeChipDistribution(slice, close, { mode, ac: 1 })
  const chip = serializeChip(result)
  chipCache.set(i, chip)
  return chip
}

function warmChipCache(token) {
  if (!data?.bars?.length) return
  // 从最新往旧预热，十字光标更常落在右侧
  let i = data.bars.length - 1
  const step = () => {
    if (token !== warmToken || !data) return
    const end = Math.max(-1, i - 4)
    for (; i > end; i--) {
      if (!chipCache.has(i)) ensureChipAt(i)
    }
    if (i >= 0) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}

function barIndexFromX(x) {
  if (!data?.bars?.length) return -1
  if (x < layout.padL || x > layout.padL + layout.plotW) return -1
  const n = Math.min(viewCount, data.bars.length - viewStart)
  if (n <= 0) return -1
  const slot = layout.plotW / n
  const local = Math.floor((x - layout.padL) / slot)
  const idx = viewStart + Math.max(0, Math.min(n - 1, local))
  return idx
}

function localPoint(e) {
  const rect = canvas.getBoundingClientRect()
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}

function draw() {
  const { w, h } = cssSize()
  ctx.clearRect(0, 0, w, h)

  const bars = visibleBars()
  const chip = activeChip()
  const focus = activeBar()
  recomputePriceRange(bars, chip)

  ctx.fillStyle = COLORS.chipTrack
  ctx.fillRect(
    layout.padL + layout.plotW + layout.priceAxisW,
    layout.padT,
    layout.chipW,
    layout.plotH,
  )

  ctx.strokeStyle = COLORS.grid
  ctx.lineWidth = 1
  ctx.fillStyle = COLORS.muted
  ctx.font = '11px "IBM Plex Mono", monospace'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  const ticks = 5
  for (let i = 0; i <= ticks; i++) {
    const p = priceMax - ((priceMax - priceMin) * i) / ticks
    const y = yOf(p)
    ctx.beginPath()
    ctx.moveTo(layout.padL, y)
    ctx.lineTo(layout.padL + layout.plotW + layout.priceAxisW + layout.chipW, y)
    ctx.stroke()
    ctx.fillText(p.toFixed(2), layout.padL + layout.plotW + layout.priceAxisW - 6, y)
  }

  if (!bars.length) {
    ctx.fillStyle = COLORS.muted
    ctx.textAlign = 'center'
    ctx.font = '14px "IBM Plex Sans", sans-serif'
    ctx.fillText('输入代码后点击计算', w / 2, h / 2)
    return
  }

  const n = bars.length
  const slot = layout.plotW / n
  const bodyW = Math.max(1, slot * 0.62)
  for (let i = 0; i < n; i++) {
    const b = bars[i]
    const globalIndex = viewStart + i
    const x = layout.padL + i * slot + slot / 2
    const up = b.close >= b.open
    const isFocus = crosshair && globalIndex === crosshair.barIndex
    ctx.strokeStyle = up ? COLORS.up : COLORS.down
    ctx.fillStyle = up ? COLORS.up : COLORS.down
    ctx.globalAlpha = isFocus || !crosshair ? 1 : 0.55
    ctx.beginPath()
    ctx.moveTo(x, yOf(b.high))
    ctx.lineTo(x, yOf(b.low))
    ctx.stroke()
    const y1 = yOf(Math.max(b.open, b.close))
    const y2 = yOf(Math.min(b.open, b.close))
    const bh = Math.max(1, y2 - y1)
    ctx.fillRect(x - bodyW / 2, y1, bodyW, bh)
    ctx.globalAlpha = 1
  }

  ctx.fillStyle = COLORS.muted
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.font = '11px "IBM Plex Mono", monospace'
  const labelEvery = Math.max(1, Math.ceil(n / 6))
  for (let i = 0; i < n; i += labelEvery) {
    const b = bars[i]
    const x = layout.padL + i * slot + slot / 2
    ctx.fillText(formatDate(b.date || String(b.time)), x, layout.padT + layout.plotH + 8)
  }

  const px = focus?.close
  const avg = chip?.avgCost

  if (Number.isFinite(avg)) {
    drawHLine(avg, COLORS.cost, `成本 ${avg.toFixed(2)}`, 0.85)
  }
  if (Number.isFinite(px) && !crosshair) {
    drawHLine(px, COLORS.price, `现价 ${px.toFixed(2)}`, 1)
  }

  const rows = Math.max(40, Math.floor(layout.plotH / 2))
  const bins = downsampleBins(chip?.bins || [], rows)
  const maxChips = Math.max(...bins.map((b) => b.chips), 1e-9)
  const chipLeft = layout.padL + layout.plotW + layout.priceAxisW
  const barH = layout.plotH / rows
  const scale = easeOutCubic(animT)

  for (let i = 0; i < bins.length; i++) {
    const { price, chips } = bins[i]
    if (!(chips > 0)) continue
    const width = (chips / maxChips) * (layout.chipW - 10) * scale
    const y = yOf(price) - barH / 2
    const above = Number.isFinite(px) ? price > px : false
    ctx.fillStyle = above ? COLORS.loss : COLORS.profit
    ctx.fillRect(chipLeft + 4, y, Math.max(1, width), Math.max(1, barH - 0.5))
  }

  // 峰位：价格虚线 + 右侧标注
  if (chip?.peaks?.length) {
    const peaks = chip.peaks.slice(0, 5)
    for (let i = 0; i < peaks.length; i++) {
      const peak = peaks[i]
      if (peak.price < priceMin || peak.price > priceMax) continue
      const y = yOf(peak.price)
      ctx.save()
      ctx.globalAlpha = 0.35 + (1 - i / peaks.length) * 0.35
      ctx.strokeStyle = COLORS.ink
      ctx.setLineDash([2, 3])
      ctx.beginPath()
      ctx.moveTo(chipLeft, y)
      ctx.lineTo(chipLeft + layout.chipW, y)
      ctx.stroke()
      ctx.setLineDash([])
      ctx.fillStyle = COLORS.ink
      ctx.font = '10px "IBM Plex Mono", monospace'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'bottom'
      ctx.fillText(
        `${peak.price.toFixed(2)} ${(peak.ratio * 100).toFixed(1)}%`,
        chipLeft + layout.chipW - 4,
        y - 2,
      )
      ctx.beginPath()
      ctx.arc(chipLeft + 8, y, 2.4, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  ctx.fillStyle = COLORS.muted
  ctx.font = '11px "IBM Plex Sans", sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText(data.symbol || '', layout.padL, 12)
  ctx.textAlign = 'right'
  const chipTitle = crosshair ? `筹码 @ ${formatDate(focus?.date || focus?.time || '')}` : '筹码'
  ctx.fillText(chipTitle, chipLeft + layout.chipW, 12)

  if (crosshair && focus) {
    drawCrosshair(focus, slot)
  }
}

function drawCrosshair(bar, slot) {
  const local = crosshair.barIndex - viewStart
  if (local < 0 || local >= viewCount) return
  const x = layout.padL + local * slot + slot / 2
  const y = Math.min(layout.padT + layout.plotH, Math.max(layout.padT, crosshair.y))
  const price = priceOfY(y)
  const fullR = layout.padL + layout.plotW + layout.priceAxisW + layout.chipW

  ctx.save()
  ctx.strokeStyle = COLORS.cross
  ctx.lineWidth = 1
  ctx.setLineDash([4, 3])
  ctx.beginPath()
  ctx.moveTo(x, layout.padT)
  ctx.lineTo(x, layout.padT + layout.plotH)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(layout.padL, y)
  ctx.lineTo(fullR, y)
  ctx.stroke()
  ctx.setLineDash([])

  // 价格标签
  ctx.fillStyle = COLORS.ink
  ctx.fillRect(layout.padL + layout.plotW + 2, y - 9, layout.priceAxisW - 6, 18)
  ctx.fillStyle = '#f4f6f2'
  ctx.font = '11px "IBM Plex Mono", monospace'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  ctx.fillText(price.toFixed(2), layout.padL + layout.plotW + layout.priceAxisW - 8, y)

  // OHLC 浮层
  const lines = [
    formatDate(bar.date || String(bar.time)),
    `O ${bar.open.toFixed(2)}  H ${bar.high.toFixed(2)}`,
    `L ${bar.low.toFixed(2)}  C ${bar.close.toFixed(2)}`,
  ]
  const tipW = 168
  const tipH = 54
  let tipX = x + 12
  let tipY = layout.padT + 8
  if (tipX + tipW > layout.padL + layout.plotW) tipX = x - tipW - 12
  ctx.fillStyle = COLORS.tipBg
  ctx.strokeStyle = COLORS.tipBorder
  ctx.lineWidth = 1
  ctx.fillRect(tipX, tipY, tipW, tipH)
  ctx.strokeRect(tipX, tipY, tipW, tipH)
  ctx.fillStyle = COLORS.ink
  ctx.font = '11px "IBM Plex Mono", monospace'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  lines.forEach((line, i) => ctx.fillText(line, tipX + 8, tipY + 8 + i * 14))
  ctx.restore()
}

function drawHLine(price, color, label, alpha) {
  const y = yOf(price)
  ctx.save()
  ctx.globalAlpha = alpha * easeOutCubic(Math.min(1, animT + 0.15))
  ctx.strokeStyle = color
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(layout.padL, y)
  ctx.lineTo(layout.padL + layout.plotW + layout.priceAxisW + layout.chipW, y)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = color
  ctx.font = '11px "IBM Plex Mono", monospace'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'bottom'
  ctx.fillText(label, layout.padL + 4, y - 2)
  ctx.restore()
}

function formatDate(v) {
  const s = String(v)
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
  return s.slice(0, 10)
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3)
}

function startAnim() {
  cancelAnimationFrame(animRaf)
  const t0 = performance.now()
  const dur = 420
  const tick = (now) => {
    animT = Math.min(1, (now - t0) / dur)
    draw()
    if (animT < 1) animRaf = requestAnimationFrame(tick)
  }
  animT = 0
  animRaf = requestAnimationFrame(tick)
}

function setOverlay(show, text) {
  overlay.hidden = !show
  if (text) overlayText.textContent = text
}

function renderSummary(chip, err, meta = {}) {
  summary.replaceChildren()
  if (err) {
    const p = document.createElement('p')
    p.className = 'err'
    p.textContent = err
    summary.appendChild(p)
    return
  }
  if (!chip) {
    const p = document.createElement('p')
    p.className = 'hint'
    p.append('十字光标悬停 K 线可查看当日筹码峰 · 拖拽平移 · 滚轮缩放 · 数据 ')
    const a = document.createElement('a')
    a.href = 'https://klineshare.cn/docs'
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    a.textContent = 'KlineShare'
    p.appendChild(a)
    summary.appendChild(p)
    return
  }
  const asOf = meta.asOf ? ` @ ${meta.asOf}` : ''
  const items = [
    ['asOf', asOf.trim() || '最新'],
    ['avgCost', chip.avgCost.toFixed(2)],
    ['profit', `${(chip.profitRatio * 100).toFixed(1)}%`],
    [
      'peaks',
      chip.peaks
        .slice(0, 5)
        .map((p) => `${p.price.toFixed(2)}(${(p.ratio * 100).toFixed(1)}%)`)
        .join(' · ') || '—',
    ],
  ]
  for (const [k, v] of items) {
    const p = document.createElement('p')
    p.className = 'metric'
    const strong = document.createElement('strong')
    strong.textContent = k
    p.appendChild(strong)
    p.appendChild(document.createTextNode(v))
    summary.appendChild(p)
  }
}

function syncSummaryFromCrosshair() {
  if (!data?.chip) return
  if (!crosshair) {
    renderSummary(data.chip, null, { asOf: '最新' })
    return
  }
  const bar = data.bars[crosshair.barIndex]
  const chip = ensureChipAt(crosshair.barIndex)
  renderSummary(chip, null, { asOf: formatDate(bar?.date || bar?.time || '') })
}

function updateCrosshair(e) {
  if (!data?.bars?.length || drag) return
  const { x, y } = localPoint(e)
  const inPlot =
    x >= layout.padL &&
    x <= layout.padL + layout.plotW &&
    y >= layout.padT &&
    y <= layout.padT + layout.plotH

  if (!inPlot) {
    if (crosshair) {
      crosshair = null
      syncSummaryFromCrosshair()
      draw()
    }
    return
  }

  const barIndex = barIndexFromX(x)
  if (barIndex < 0) return
  const prev = crosshair?.barIndex
  crosshair = { x, y, barIndex }
  if (prev !== barIndex) {
    ensureChipAt(barIndex)
    syncSummaryFromCrosshair()
    // 换日时轻微刷新柱宽动画
    animT = 0.72
  }
  draw()
}

async function load() {
  const symbol = document.getElementById('symbol').value.trim()
  const count = document.getElementById('count').value
  const kind = document.getElementById('kind').value
  const mode = document.getElementById('mode').value
  if (!symbol) return

  submitBtn.disabled = true
  setOverlay(true, '拉取日 K 并计算筹码…')
  renderSummary(null)
  crosshair = null
  chipCache.clear()
  warmToken++

  try {
    const qs = new URLSearchParams({ symbol, count, kind, mode })
    const res = await fetch(`/api/kline?${qs}`)
    const json = await res.json()
    if (!res.ok || !json.ok) throw new Error(json.message || `HTTP ${res.status}`)

    data = json
    chipCache.set(json.bars.length - 1, json.chip)
    viewCount = Math.min(json.bars.length, Math.max(40, Math.floor(json.bars.length)))
    viewStart = Math.max(0, json.bars.length - viewCount)
    renderSummary(json.chip, null, { asOf: '最新' })
    startAnim()
    warmChipCache(warmToken)
  } catch (err) {
    data = null
    draw()
    renderSummary(null, err instanceof Error ? err.message : String(err))
  } finally {
    setOverlay(false)
    submitBtn.disabled = false
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault()
  void load()
})

canvas.addEventListener(
  'wheel',
  (e) => {
    if (!data?.bars?.length) return
    e.preventDefault()
    const old = viewCount
    const factor = e.deltaY > 0 ? 1.12 : 0.88
    viewCount = Math.round(Math.min(data.bars.length, Math.max(20, viewCount * factor)))
    const anchor = viewStart + old / 2
    viewStart = Math.round(anchor - viewCount / 2)
    viewStart = Math.max(0, Math.min(viewStart, data.bars.length - viewCount))
    draw()
  },
  { passive: false },
)

canvas.addEventListener('pointerdown', (e) => {
  if (!data?.bars?.length) return
  canvas.setPointerCapture(e.pointerId)
  drag = { x: e.clientX, start: viewStart }
  crosshair = null
  syncSummaryFromCrosshair()
})

canvas.addEventListener('pointermove', (e) => {
  if (drag && data?.bars?.length) {
    const slot = layout.plotW / viewCount
    const dx = e.clientX - drag.x
    const shift = Math.round(-dx / slot)
    viewStart = Math.max(0, Math.min(drag.start + shift, data.bars.length - viewCount))
    draw()
    return
  }
  updateCrosshair(e)
})

canvas.addEventListener('pointerup', () => {
  drag = null
})

canvas.addEventListener('pointercancel', () => {
  drag = null
})

canvas.addEventListener('pointerleave', () => {
  if (drag) return
  if (crosshair) {
    crosshair = null
    syncSummaryFromCrosshair()
    draw()
  }
})

window.addEventListener('resize', () => draw())

draw()
void load()
