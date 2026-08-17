/**
 * 用 KlineShare 拉日 K，再算筹码分布。
 *
 *   pnpm demo -- 600519.SS
 *   pnpm demo -- 510300.SS --etf
 *   pnpm demo -- 000001.SS --index --count 300
 */

import { computeChipDistribution, type ChipBar } from '../src/index.js'
import {
  fetchDailyBars,
  loadDotEnv,
  toChipBar,
  type InstrumentKind,
} from './shared/klineshare.js'

loadDotEnv()

function parseArgs(argv: string[]) {
  const positional: string[] = []
  let kind: InstrumentKind = 'stock'
  let count = 256

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') continue
    if (a === '--etf') kind = 'etf'
    else if (a === '--index') kind = 'index'
    else if (a === '--stock') kind = 'stock'
    else if (a === '--count') {
      const n = Number(argv[++i])
      if (Number.isFinite(n) && n > 0) count = Math.floor(n)
    } else if (a.startsWith('--')) {
      console.error(`未知参数: ${a}`)
      process.exit(1)
    } else {
      positional.push(a)
    }
  }

  const symbol = positional[0]
  if (!symbol) {
    console.error('用法: pnpm demo -- <symbol> [--stock|--etf|--index] [--count N]')
    process.exit(1)
  }

  return { symbol, kind, count }
}

async function main() {
  const { symbol, kind, count } = parseArgs(process.argv.slice(2))
  console.log(`拉取 ${kind} 日 K: ${symbol}（目标 ${count} 根）…`)

  const raw = await fetchDailyBars(symbol, kind, count)
  const bars = raw.map(toChipBar).filter((b): b is ChipBar => b != null)

  if (!bars.length) {
    console.error('未拿到有效 K 线，请检查 symbol / 权限 / 路由（股票、ETF、指数勿混用）。')
    process.exit(1)
  }

  const withTr = bars.filter((b) => b.turnover_ratio != null && b.turnover_ratio > 0).length
  console.log(`有效 bars: ${bars.length}（含换手率: ${withTr}）`)

  const result = computeChipDistribution(bars)

  console.log('')
  console.log(`avgCost     = ${result.avgCost.toFixed(4)}`)
  console.log(`profitRatio = ${(result.profitRatio * 100).toFixed(2)}%`)
  console.log(`totalChips  = ${result.totalChips.toFixed(2)}`)
  console.log(`bins        = ${result.bins.size}`)
  console.log('')
  console.log('top peaks:')
  for (const p of result.peaks.slice(0, 5)) {
    console.log(
      `  price=${p.price.toFixed(2)}  chips=${p.chips.toFixed(2)}  ratio=${(p.ratio * 100).toFixed(2)}%`,
    )
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
