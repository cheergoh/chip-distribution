import type {
  ChipBar,
  ChipDistributionOptions,
  ChipDistributionResult,
  ChipPeak,
} from './types.js'

/** 换手率：小数（0.156）或百分数（15.6） */
export function normalizeTurnoverRatio(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0
  const tr = raw <= 1 ? raw : raw / 100
  return Math.min(0.99, tr)
}

/** 按 minD 对齐价格刻度 */
export function roundPrice(price: number, minD: number): number {
  if (!(minD > 0)) return price
  const inv = 1 / minD
  return Math.round(price * inv) / inv
}

export function priceTicks(lowT: number, highT: number, minD: number): number[] {
  const x: number[] = []
  const l = (highT - lowT) / minD
  for (let i = 0; i < Math.floor(l); i++) {
    x.push(roundPrice(lowT + i * minD, minD))
  }
  return x
}

function barAverage(bar: ChipBar): number {
  const avg = Number(bar.avg_px)
  if (Number.isFinite(avg) && avg > 0) return avg

  const volume = Number(bar.volume)
  const amount = Number(bar.turnover)
  if (volume > 0 && Number.isFinite(amount) && amount > 0) return amount / volume

  const high = Number(bar.high)
  const low = Number(bar.low)
  const close = Number(bar.close)
  if (Number.isFinite(high) && Number.isFinite(low) && Number.isFinite(close)) {
    return (high + low + close) / 3
  }
  return close
}

function medianPositive(values: number[]): number {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b)
  if (!sorted.length) return 0
  return sorted[Math.floor(sorted.length / 2)]
}

function resolveTurnoverRatio(bar: ChipBar, medianTr: number, medianVol: number): number {
  const tr = normalizeTurnoverRatio(bar.turnover_ratio ?? 0)
  if (tr > 0) return tr

  const vol = Number(bar.volume) || 0
  if (vol <= 0 || medianTr <= 0) return medianTr || 0.03

  if (medianVol > 0) {
    return Math.min(0.99, medianTr * (vol / medianVol))
  }
  return medianTr
}

/** 三角日分布（峰在均价） */
function calcuSin(
  lowT: number,
  highT: number,
  avgT: number,
  volT: number,
  minD: number,
): Map<number, number> {
  const tmpChip = new Map<number, number>()
  const vol = Number(volT) || 0
  if (vol <= 0) return tmpChip

  const x = priceTicks(lowT, highT, minD)
  if (!x.length) {
    if (highT >= lowT) tmpChip.set(roundPrice(lowT, minD), vol)
    return tmpChip
  }

  const span = highT - lowT
  if (span <= 0) {
    tmpChip.set(roundPrice(lowT, minD), vol)
    return tmpChip
  }

  const h = 2 / span

  for (const i of x) {
    const x1 = i
    const x2 = i + minD
    let s = 0

    if (i < avgT) {
      const denom = avgT - lowT
      if (denom > 0) {
        const y1 = (h / denom) * (x1 - lowT)
        const y2 = (h / denom) * (x2 - lowT)
        s = (minD * (y1 + y2)) / 2
        s *= vol
      }
    } else {
      const denom = highT - avgT
      if (denom > 0) {
        const y1 = (h / denom) * (highT - x1)
        const y2 = (h / denom) * (highT - x2)
        s = (minD * (y1 + y2)) / 2
        s *= vol
      }
    }

    tmpChip.set(i, s)
  }

  return tmpChip
}

/** 均匀日分布 */
function calcuJun(lowT: number, highT: number, volT: number, minD: number): Map<number, number> {
  const tmp = new Map<number, number>()
  const vol = Number(volT) || 0
  if (vol <= 0) return tmp

  const x = priceTicks(lowT, highT, minD)
  if (!x.length) return tmp

  const eachV = vol / x.length
  for (const tick of x) {
    tmp.set(tick, eachV)
  }
  return tmp
}

function applyDayUpdate(
  chips: Map<number, number>,
  dayDist: Map<number, number>,
  turnoverRate: number,
  ac: number,
) {
  const factor = turnoverRate * ac
  if (factor <= 0) return

  const capped = Math.min(0.99, factor)

  for (const [price, amount] of [...chips.entries()]) {
    chips.set(price, amount * (1 - capped))
  }

  for (const [price, amount] of dayDist.entries()) {
    const add = amount * capped
    if (add <= 0) continue
    chips.set(price, (chips.get(price) ?? 0) + add)
  }

  for (const [price, amount] of [...chips.entries()]) {
    if (amount < 1e-6) chips.delete(price)
  }
}

function smoothBins(chips: Map<number, number>): Map<number, number> {
  const entries = [...chips.entries()].sort((a, b) => a[0] - b[0])
  if (entries.length < 3) return new Map(chips)

  const out = new Map<number, number>()
  for (let i = 0; i < entries.length; i++) {
    const prev = entries[Math.max(0, i - 1)][1]
    const cur = entries[i][1]
    const next = entries[Math.min(entries.length - 1, i + 1)][1]
    out.set(entries[i][0], (prev + cur + next) / 3)
  }
  return out
}

function detectPeaks(chips: Map<number, number>, total: number): ChipPeak[] {
  if (total <= 0 || chips.size === 0) return []

  const smoothed = smoothBins(chips)
  const entries = [...smoothed.entries()].sort((a, b) => a[0] - b[0])
  const peaks: ChipPeak[] = []
  const minRatio = 0.008

  for (let i = 0; i < entries.length; i++) {
    const [price, amount] = entries[i]
    if (amount / total < minRatio) continue

    let isPeak = true
    for (let j = Math.max(0, i - 2); j <= Math.min(entries.length - 1, i + 2); j++) {
      if (j !== i && entries[j][1] > amount) {
        isPeak = false
        break
      }
    }
    if (isPeak) peaks.push({ price, chips: amount, ratio: amount / total })
  }

  const sorted = peaks.sort((a, b) => b.chips - a.chips)
  if (sorted.length) return sorted.slice(0, 5)

  return [...entries]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([price, amount]) => ({ price, chips: amount, ratio: amount / total }))
}

function finalizeChipDistribution(
  chips: Map<number, number>,
  bars: ChipBar[],
  currentPrice?: number,
  minD = 0.01,
): ChipDistributionResult {
  let total = 0
  let weighted = 0
  for (const [price, amount] of chips.entries()) {
    total += amount
    weighted += price * amount
  }

  const px = Number.isFinite(currentPrice) ? Number(currentPrice) : Number(bars[bars.length - 1]?.close)
  let profit = 0
  if (Number.isFinite(px)) {
    for (const [price, amount] of chips.entries()) {
      if (price <= px) profit += amount
    }
  }

  return {
    bins: chips,
    peaks: detectPeaks(chips, total),
    avgCost: total > 0 ? weighted / total : 0,
    profitRatio: total > 0 ? profit / total : 0,
    totalChips: total,
    priceStep: minD,
  }
}

/**
 * 日 K 筹码分布近似：每日在 [low, high] 上按三角或均匀铺量，
 * 再按换手率 × AC 衰减旧筹码并叠加当日分布。
 */
export function computeChipDistribution(
  bars: ChipBar[],
  currentPrice?: number,
  options: ChipDistributionOptions = {},
): ChipDistributionResult {
  if (!bars.length) {
    return { bins: new Map(), peaks: [], avgCost: 0, profitRatio: 0, totalChips: 0, priceStep: 0.01 }
  }

  const mode = options.mode ?? 'triangle'
  const ac = options.ac ?? 1
  const minD = options.minStep ?? 0.01
  const chips = new Map<number, number>()

  const medianTr = medianPositive(bars.map((b) => normalizeTurnoverRatio(b.turnover_ratio ?? 0))) || 0.03
  const medianVol = medianPositive(bars.map((b) => Number(b.volume) || 0))

  for (const bar of bars) {
    const lowT = Number(bar.low)
    const highT = Number(bar.high)
    const volT = Number(bar.volume) || 0
    const avgT = barAverage(bar)
    const tr = resolveTurnoverRatio(bar, medianTr, medianVol)

    if (!Number.isFinite(lowT) || !Number.isFinite(highT)) continue

    const dayDist =
      mode === 'uniform'
        ? calcuJun(lowT, highT, volT, minD)
        : calcuSin(lowT, highT, avgT, volT, minD)

    applyDayUpdate(chips, dayDist, tr, ac)
  }

  return finalizeChipDistribution(chips, bars, currentPrice, minD)
}
