# chip-distribution

用日 K（OHLCV，可选换手率 / 均价）近似计算筹码分布：价格直方图、平均成本、获利比例、筹码峰。纯 TypeScript，零运行时依赖。

> 这是概率近似，不是真实股东持仓或交易所筹码数据。

示例里用 [KlineShare](https://klineshare.cn/) 拉 A 股日 K（含换手、均价）。默认走历史源 `hist`，clone 就能跑；要实时 K 线把 `EXT_KLINE_SOURCE` 设成 `live`（需自有 Key）。

Inspired by [2892211452/ChipDistribution](https://github.com/2892211452/ChipDistribution)。

## 安装

```bash
npm install chip-distribution
# 或
pnpm add chip-distribution
```

## 快速使用

```ts
import { computeChipDistribution, type ChipBar } from 'chip-distribution'

const bars: ChipBar[] = [
  { high: 11, low: 10, close: 10.5, volume: 1_000_000, turnover_ratio: 0.05, avg_px: 10.5 },
  { high: 11.2, low: 10.2, close: 11, volume: 1_200_000, turnover_ratio: 0.06 },
]

const result = computeChipDistribution(bars, /* currentPrice */ 11, {
  mode: 'triangle', // 或 'uniform'
  ac: 1,            // 衰减系数，与换手相乘
  minStep: 0.01,    // 价格步长
})

console.log(result.avgCost, result.profitRatio, result.peaks)
```

没有现成日 K 时，看下面的 demo（`pnpm demo` / `pnpm demo:web`）。盘中可以把实时价传给第二个参数 `currentPrice`。

### `ChipBar`

| 字段 | 说明 |
|------|------|
| `high` / `low` / `close` / `volume` | 必填 |
| `turnover_ratio` | 可选；小数（`0.156`）或百分数（`15.6`）均可。缺失时用全样本中位数，并按成交量相对中位数缩放 |
| `avg_px` | 可选成交均价；缺失时用 `turnover / volume`，再不行用 `(H+L+C)/3` |
| `turnover` | 可选成交额，仅用于均价回退 |

### 返回值

- `bins`: `Map<price, chips>`
- `avgCost`: 加权平均成本
- `profitRatio`: 现价以下筹码占比（获利盘近似）
- `peaks`: 平滑后的局部峰（最多 5 个）
- `totalChips` / `priceStep`

## 算法简述

对每一根日 K：

1. **日分布**：在 `[low, high]` 上按 `minStep` 分箱。  
   - `triangle`：以均价为峰的三角密度；  
   - `uniform`：各价位均分当日成交量。
2. **日更新**：`factor = min(0.99, turnover_ratio × ac)`，旧筹码乘 `(1 - factor)`，再叠加上 `当日分布 × factor`。无换手时回退到样本中位数（默认约 3%）。
3. **汇总**：遍历 `bins` 得 `avgCost`、相对现价的 `profitRatio`；三点平滑后找局部峰。

`ac` 用来整体放大或缩小换手带来的衰减。

## 数据源示例（KlineShare）

核心库不依赖行情 API。`examples/` 用 [KlineShare](https://klineshare.cn/) 拉日 K：股票 / ETF / 指数分路由，字段里通常有换手和均价，对一下 [`/docs`](https://klineshare.cn/docs) 即可。支持历史（`hist`）和实时（`live`）。

```bash
cp .env.example .env
pnpm install
pnpm demo -- 600519.SS
pnpm demo -- 510300.SS --etf
pnpm demo -- 000001.SS --index --count 300
```

`.env.example` 里有公开演示 Key（账号「github-仓库使用」），只支持 `hist`。正式用或要实时源，去 [用户中心](https://klineshare.cn/) 签发 Key，并设置：

```bash
EXT_KLINE_SOURCE=live
```

约定（见 `examples/shared/klineshare.ts`）：

- Base：`https://klineshare.cn`（可用 `EXT_API_BASE_URL` 覆盖）
- Header：`X-API-Key: $EXT_API_KEY`（也可用 `KLINESHARE_API_KEY`）
- 默认 `source=hist`；演示 Key 不支持 `live`
- 股票 `GET /v2/kline`；ETF `GET /v2/etf/kline`；指数 `GET /v2/index/kline`（勿混用）
- 更长历史用 `timestamp`（秒）向前翻页；演示 Key 限流较严，翻页会间隔约 5 秒

私人 Key 放本地 `.env`（已在 `.gitignore`）。也可用 KlineShare 的 MCP 查行情，本库只负责算筹码。

## 可视化 Demo

单页 HTML + Canvas：左侧日 K，右侧横向筹码柱，价格轴对齐。本地服务读 `.env` 代理 KlineShare。

```bash
cp .env.example .env   # 若尚未配置；实时请换自有 Key 并设 live
pnpm demo:web
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。十字光标悬停某根 K 线时，按截至该日的 bars 重算筹码；拖拽平移，滚轮缩放。

## 开发

```bash
pnpm install
pnpm test
pnpm build
```

发布物是 `dist/` + 文档；`examples/` 不进 npm 包依赖。

## License

MIT
