import http from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeChipDistribution, type ChipBar } from '../../src/index.js'
import {
  fetchDailyBars,
  loadDotEnv,
  toChipBar,
  toOhlcBar,
  type InstrumentKind,
} from '../shared/klineshare.js'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const ROOT = resolve(__dirname, '../..')
const WEB_ROOT = __dirname
const DIST_ROOT = join(ROOT, 'dist')
const PORT = Number(process.env.PORT || 5173)

loadDotEnv(ROOT)

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(data)
}

function serveFile(file: string, res: http.ServerResponse) {
  if (!existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end('Not found')
    return
  }
  const type = MIME[extname(file)] || 'application/octet-stream'
  res.writeHead(200, { 'Content-Type': type })
  res.end(readFileSync(file))
}

function serveStatic(reqPath: string, res: http.ServerResponse) {
  let rel = reqPath === '/' ? '/index.html' : reqPath
  rel = rel.split('?')[0]
  if (rel.includes('..')) {
    res.writeHead(403).end('Forbidden')
    return
  }

  // 浏览器侧动态重算筹码用
  if (rel.startsWith('/lib/')) {
    serveFile(join(DIST_ROOT, rel.slice('/lib/'.length)), res)
    return
  }

  serveFile(join(WEB_ROOT, rel), res)
}

async function handleKline(url: URL, res: http.ServerResponse) {
  const symbol = (url.searchParams.get('symbol') || '').trim()
  const count = Math.min(500, Math.max(20, Number(url.searchParams.get('count') || 120) || 120))
  const kind = (url.searchParams.get('kind') || 'stock') as InstrumentKind
  const mode = url.searchParams.get('mode') === 'uniform' ? 'uniform' : 'triangle'
  const ac = Number(url.searchParams.get('ac') || 1)

  if (!symbol) {
    sendJson(res, 400, { ok: false, message: '缺少 symbol' })
    return
  }
  if (!['stock', 'etf', 'index'].includes(kind)) {
    sendJson(res, 400, { ok: false, message: 'kind 须为 stock | etf | index' })
    return
  }

  try {
    const raw = await fetchDailyBars(symbol, kind, count)
    const ohlc = raw.map(toOhlcBar).filter((b): b is NonNullable<typeof b> => b != null)
    const bars = raw.map(toChipBar).filter((b): b is ChipBar => b != null)

    if (!bars.length) {
      sendJson(res, 404, { ok: false, message: '未拿到有效 K 线' })
      return
    }

    const result = computeChipDistribution(bars, ohlc[ohlc.length - 1]?.close, {
      mode,
      ac: Number.isFinite(ac) ? ac : 1,
    })

    const bins = [...result.bins.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([price, chips]) => ({ price, chips }))

    sendJson(res, 200, {
      ok: true,
      symbol,
      kind,
      mode,
      source: process.env.EXT_KLINE_SOURCE || 'hist',
      bars: ohlc,
      chip: {
        avgCost: result.avgCost,
        profitRatio: result.profitRatio,
        totalChips: result.totalChips,
        priceStep: result.priceStep,
        peaks: result.peaks,
        bins,
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    const status = /缺少 API Key/.test(message) ? 401 : 502
    sendJson(res, status, { ok: false, message })
  }
}

const server = http.createServer((req, res) => {
  const host = req.headers.host || `127.0.0.1:${PORT}`
  const url = new URL(req.url || '/', `http://${host}`)

  if (req.method === 'GET' && url.pathname === '/api/kline') {
    void handleKline(url, res)
    return
  }

  if (req.method === 'GET') {
    serveStatic(url.pathname, res)
    return
  }

  res.writeHead(405).end('Method not allowed')
})

server.listen(PORT, '127.0.0.1', () => {
  const base = process.env.EXT_API_BASE_URL || 'https://klineshare.cn'
  const source = process.env.EXT_KLINE_SOURCE || 'hist'
  console.log(`http://127.0.0.1:${PORT}`)
  console.log(`KlineShare ${base} (source=${source})`)
})
