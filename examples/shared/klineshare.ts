import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ChipBar } from '../../src/index.js'

export type InstrumentKind = 'stock' | 'etf' | 'index'

export interface RawBar {
  timestamp?: number
  date?: string
  open?: number
  high?: number
  low?: number
  close?: number
  volume?: number
  turnover?: number
  amount?: number
  turnover_ratio?: number
  turn_rate?: number
  turnoverRate?: number
  avg_px?: number
  avg_price?: number
  average_px?: number
  [key: string]: unknown
}

export interface OhlcBar {
  time: number
  date?: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  turnover_ratio?: number
  avg_px?: number
  turnover?: number
}

/** 加载仓库根目录 .env（不覆盖已有环境变量） */
export function loadDotEnv(cwd = process.cwd()) {
  const path = resolve(cwd, '.env')
  if (!existsSync(path)) return
  const text = readFileSync(path, 'utf8')
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    if (process.env[key] == null || process.env[key] === '') {
      process.env[key] = val
    }
  }
}

export function getApiKey(): string {
  const key = process.env.EXT_API_KEY || process.env.KLINESHARE_API_KEY
  if (!key) {
    throw new Error(
      '缺少 API Key。请设置 EXT_API_KEY（或 KLINESHARE_API_KEY）。文档见 https://klineshare.cn/docs',
    )
  }
  return key
}

export function getBaseUrl(): string {
  return (process.env.EXT_API_BASE_URL || 'https://klineshare.cn').replace(/\/$/, '')
}

/** 默认 hist；实时源设 EXT_KLINE_SOURCE=live（演示 Key 一般只有 hist） */
export function getKlineSource(): string {
  return process.env.EXT_KLINE_SOURCE || 'hist'
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

function klinePath(kind: InstrumentKind): string {
  if (kind === 'etf') return '/v2/etf/kline'
  if (kind === 'index') return '/v2/index/kline'
  return '/v2/kline'
}

export function rowsFromPayload(payload: unknown, symbol: string): RawBar[] {
  if (!payload || typeof payload !== 'object') return []
  const root = payload as Record<string, unknown>
  const data = (root.data ?? root) as Record<string, unknown>

  const fields = data.fields ?? root.fields
  const symbols = (data.symbols ?? root.symbols) as Record<string, unknown> | undefined
  if (Array.isArray(fields) && symbols && typeof symbols === 'object') {
    const matrix = symbols[symbol] ?? Object.values(symbols)[0]
    if (!Array.isArray(matrix)) return []
    return matrix.map((row) => {
      if (!Array.isArray(row)) return row as RawBar
      const obj: RawBar = {}
      for (let i = 0; i < fields.length; i++) {
        obj[String(fields[i])] = row[i]
      }
      return obj
    })
  }

  const list = Array.isArray(data)
    ? data
    : Array.isArray(data.data)
      ? data.data
      : Array.isArray(data.bars)
        ? data.bars
        : []
  return list as RawBar[]
}

function pickTurnoverRatio(bar: RawBar): number | undefined {
  for (const key of ['turnover_ratio', 'turn_rate', 'turnoverRate'] as const) {
    const v = Number(bar[key])
    if (Number.isFinite(v) && v > 0) return v
  }
  return undefined
}

function pickAvgPx(bar: RawBar): number | undefined {
  for (const key of ['avg_px', 'avg_price', 'average_px'] as const) {
    const v = Number(bar[key])
    if (Number.isFinite(v) && v > 0) return v
  }
  return undefined
}

export function toChipBar(bar: RawBar): ChipBar | null {
  const high = Number(bar.high)
  const low = Number(bar.low)
  const close = Number(bar.close)
  const volume = Number(bar.volume)
  if (![high, low, close, volume].every((n) => Number.isFinite(n))) return null

  const chip: ChipBar = { high, low, close, volume }
  const tr = pickTurnoverRatio(bar)
  if (tr != null) chip.turnover_ratio = tr

  const avg = pickAvgPx(bar)
  if (avg != null) chip.avg_px = avg

  const turnover = Number(bar.turnover ?? bar.amount)
  if (Number.isFinite(turnover) && turnover > 0) chip.turnover = turnover

  return chip
}

export function barTimestampSec(bar: RawBar): number | null {
  const ts = Number(bar.timestamp)
  if (!Number.isFinite(ts) || ts <= 0) return null
  return ts > 1e12 ? Math.floor(ts / 1000) : Math.floor(ts)
}

export function toOhlcBar(bar: RawBar): OhlcBar | null {
  const chip = toChipBar(bar)
  if (!chip) return null
  const time = barTimestampSec(bar)
  if (time == null) return null
  const open = Number(bar.open)
  return {
    time,
    date: bar.date != null ? String(bar.date) : undefined,
    open: Number.isFinite(open) ? open : chip.close,
    high: chip.high,
    low: chip.low,
    close: chip.close,
    volume: chip.volume,
    turnover_ratio: chip.turnover_ratio,
    avg_px: chip.avg_px,
    turnover: chip.turnover,
  }
}

async function fetchKlinePage(opts: {
  baseUrl: string
  apiKey: string
  symbol: string
  kind: InstrumentKind
  count: number
  source: string
  timestamp?: number
}): Promise<{ bars: RawBar[]; ok: boolean; status: number; body: unknown }> {
  const path = klinePath(opts.kind)
  const url = new URL(path, opts.baseUrl + '/')
  url.searchParams.set('symbol', opts.symbol)
  url.searchParams.set('period', '86400')
  url.searchParams.set('adjust_type', 'forward')
  url.searchParams.set('count', String(opts.count))
  url.searchParams.set('source', opts.source)
  if (opts.timestamp != null) url.searchParams.set('timestamp', String(opts.timestamp))

  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'X-API-Key': opts.apiKey,
    },
  })

  const body = await res.json().catch(() => null)
  if (!res.ok) {
    return { bars: [], ok: false, status: res.status, body }
  }

  return { bars: rowsFromPayload(body, opts.symbol), ok: true, status: res.status, body }
}

export async function fetchDailyBars(
  symbol: string,
  kind: InstrumentKind,
  targetCount: number,
  opts?: { pageDelayMs?: number },
): Promise<RawBar[]> {
  const apiKey = getApiKey()
  const baseUrl = getBaseUrl()
  const source = getKlineSource()
  const pageDelayMs = opts?.pageDelayMs ?? 5200
  const pageSize = Math.min(500, Math.max(1, targetCount))
  const collected: RawBar[] = []
  let cursor: number | undefined
  let guard = 0

  while (collected.length < targetCount && guard < 20) {
    guard++
    if (guard > 1) await sleep(pageDelayMs)

    const need = Math.min(pageSize, targetCount - collected.length)
    const page = await fetchKlinePage({
      baseUrl,
      apiKey,
      symbol,
      kind,
      count: need,
      source,
      timestamp: cursor,
    })

    if (!page.ok) {
      const msg =
        page.body && typeof page.body === 'object' && 'message' in page.body
          ? String((page.body as { message?: unknown }).message)
          : JSON.stringify(page.body)
      throw new Error(`KlineShare 请求失败 HTTP ${page.status}: ${msg}`)
    }

    if (!page.bars.length) break

    collected.unshift(...page.bars)

    const oldest = page.bars.reduce<{ ts: number | null }>(
      (acc, b) => {
        const t = barTimestampSec(b)
        if (t == null) return acc
        if (acc.ts == null || t < acc.ts) return { ts: t }
        return acc
      },
      { ts: null },
    )

    if (oldest.ts == null || page.bars.length < need) break
    const next = oldest.ts - 1
    if (cursor != null && next >= cursor) break
    cursor = next
  }

  const byTs = new Map<number, RawBar>()
  for (const bar of collected) {
    const t = barTimestampSec(bar)
    if (t == null) continue
    byTs.set(t, bar)
  }

  return [...byTs.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, bar]) => bar)
    .slice(-targetCount)
}
