/** 单根日 K，供筹码计算 */
export interface ChipBar {
  high: number
  low: number
  close: number
  volume: number
  /**
   * 换手率。接受小数（0.156）或百分数（15.6）。
   * 缺失时用全样本中位数，并按成交量相对中位数缩放。
   */
  turnover_ratio?: number
  /** 成交均价；缺省用 turnover/volume，再不行用 (H+L+C)/3 */
  avg_px?: number
  /** 成交额；仅用于均价回退 */
  turnover?: number
}

export interface ChipPeak {
  price: number
  chips: number
  ratio: number
}

export interface ChipDistributionResult {
  bins: Map<number, number>
  peaks: ChipPeak[]
  avgCost: number
  profitRatio: number
  totalChips: number
  priceStep: number
}

export interface ChipDistributionOptions {
  /** triangle（默认）或 uniform */
  mode?: 'triangle' | 'uniform'
  /** 与换手率相乘，得到当日更新比例，默认 1 */
  ac?: number
  /** 价格步长，默认 0.01 */
  minStep?: number
}
