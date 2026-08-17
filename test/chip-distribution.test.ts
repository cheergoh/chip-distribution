import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  computeChipDistribution,
  normalizeTurnoverRatio,
  roundPrice,
  type ChipBar,
} from '../src/index.js'

describe('normalizeTurnoverRatio', () => {
  it('accepts decimal and percent forms', () => {
    assert.equal(normalizeTurnoverRatio(0.156), 0.156)
    assert.equal(normalizeTurnoverRatio(15.6), 0.156)
    assert.equal(normalizeTurnoverRatio(0), 0)
    assert.equal(normalizeTurnoverRatio(-1), 0)
  })

  it('treats values > 1 as percent and caps at 0.99', () => {
    assert.equal(normalizeTurnoverRatio(2), 0.02)
    assert.equal(normalizeTurnoverRatio(200), 0.99)
  })
})

describe('roundPrice', () => {
  it('uses minD instead of hard-coded 0.01', () => {
    assert.equal(roundPrice(10.126, 0.01), 10.13)
    assert.equal(roundPrice(10.126, 0.05), 10.15)
    assert.equal(roundPrice(10.04, 0.05), 10.05)
  })
})

describe('computeChipDistribution', () => {
  const bars: ChipBar[] = [
    { high: 11, low: 10, close: 10.5, volume: 1_000_000, turnover_ratio: 0.05, avg_px: 10.5 },
    { high: 11.2, low: 10.2, close: 11, volume: 1_200_000, turnover_ratio: 0.06, avg_px: 10.8 },
    { high: 11.5, low: 10.8, close: 11.2, volume: 900_000, turnover_ratio: 0.04, avg_px: 11.1 },
  ]

  it('returns empty result for empty input', () => {
    const r = computeChipDistribution([])
    assert.equal(r.totalChips, 0)
    assert.equal(r.avgCost, 0)
    assert.equal(r.peaks.length, 0)
  })

  it('computes avgCost, profitRatio and peaks', () => {
    const r = computeChipDistribution(bars, 11.2, { mode: 'triangle', ac: 1, minStep: 0.01 })
    assert.ok(r.totalChips > 0)
    assert.ok(r.avgCost > 0)
    assert.ok(r.profitRatio >= 0 && r.profitRatio <= 1)
    assert.ok(r.bins.size > 0)
    assert.ok(r.peaks.length >= 1)
    assert.equal(r.priceStep, 0.01)
  })

  it('uniform mode also produces chips', () => {
    const r = computeChipDistribution(bars, undefined, { mode: 'uniform' })
    assert.ok(r.totalChips > 0)
    assert.ok(r.avgCost > 0)
  })

  it('falls back when turnover_ratio is missing', () => {
    const sparse: ChipBar[] = bars.map(({ high, low, close, volume, avg_px }) => ({
      high,
      low,
      close,
      volume,
      avg_px,
    }))
    const r = computeChipDistribution(sparse)
    assert.ok(r.totalChips > 0)
  })

  it('derives avg from turnover/volume when avg_px missing', () => {
    const withAmount: ChipBar[] = [
      { high: 11, low: 10, close: 10.5, volume: 1000, turnover: 10_500, turnover_ratio: 0.05 },
    ]
    const r = computeChipDistribution(withAmount)
    assert.ok(r.avgCost > 0)
  })
})
