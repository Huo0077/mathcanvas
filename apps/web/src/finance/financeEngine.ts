/**
 * 财务分析与可视化确定性计算引擎（100% 纯前端精确求解，零外部依赖）：
 * - 利润桥瀑布图（Waterfall Bridge）
 * - 杜邦 5 因子 / 3 因子 ROE 分解树（DuPont Analysis）
 * - 量本利盈亏平衡与敏感度矩阵（CVP / Break-Even）
 * - 自由现金流折现、精确 IRR（二分+牛顿迭代）与 NPV(r) 曲线（DCF）
 * - IBCS 预算 vs 实际偏差分析（Variance Analysis）
 * - 财务收支桑基流向图（Financial Sankey）
 */

import type {
  EbitEpsInput,
  FootballFieldInput,
  MarimekkoInput,
  OptionStrategyInput,
  TrendInput,
  UnifiedStatementInput
} from "./financeAdvancedEngine"
import {
  defaultComboInput,
  defaultFormatConfig,
  defaultPeerScatterInput,
  defaultStackedInput,
  type ComboInput,
  type FinanceFormatConfig,
  type PeerScatterInput,
  type StackedInput
} from "./financeInstitutionalEngine"

export type FinanceChartKind =
  | "combo"
  | "stacked"
  | "scatter"
  | "waterfall"
  | "dupont"
  | "breakeven"
  | "dcf"
  | "variance"
  | "sankey"
  | "football"
  | "ebit-eps"
  | "options"
  | "marimekko"
  | "trend"

export type FinanceAspectRatio = "standard" | "16:9" | "a4"

export type FinanceThemeId = "corporate" | "mckinsey" | "research" | "ibcs" | "print"

export type CurrencyUnit = "¥万" | "¥亿" | "$M" | "¥"

export interface FinancePalette {
  id: FinanceThemeId
  label: string
  primary: string
  primarySoft: string
  positive: string
  positiveSoft: string
  negative: string
  negativeSoft: string
  total: string
  neutral: string
  accent: string
  grid: string
  ink: string
  muted: string
}

export const FINANCE_THEMES: Record<FinanceThemeId, FinancePalette> = {
  corporate: {
    id: "corporate",
    label: "商务蓝",
    primary: "#2563eb",
    primarySoft: "rgba(37, 99, 235, 0.14)",
    positive: "#059669",
    positiveSoft: "rgba(5, 150, 105, 0.14)",
    negative: "#dc2626",
    negativeSoft: "rgba(220, 38, 38, 0.14)",
    total: "#1e3a5f",
    neutral: "#64748b",
    accent: "#0284c7",
    grid: "#e2e8f0",
    ink: "#0f172a",
    muted: "#64748b"
  },
  mckinsey: {
    id: "mckinsey",
    label: "麦肯锡",
    primary: "#003f5c",
    primarySoft: "rgba(0, 63, 92, 0.13)",
    positive: "#2f4b7c",
    positiveSoft: "rgba(47, 75, 124, 0.14)",
    negative: "#d45087",
    negativeSoft: "rgba(212, 80, 135, 0.14)",
    total: "#051c2c",
    neutral: "#66788a",
    accent: "#0077b6",
    grid: "#dde4ec",
    ink: "#0b192c",
    muted: "#52657a"
  },
  research: {
    id: "research",
    label: "研报红灰",
    primary: "#9f1239",
    primarySoft: "rgba(159, 18, 57, 0.12)",
    positive: "#047857",
    positiveSoft: "rgba(4, 120, 87, 0.13)",
    negative: "#be123c",
    negativeSoft: "rgba(190, 18, 60, 0.13)",
    total: "#1e293b",
    neutral: "#64748b",
    accent: "#334155",
    grid: "#e2e8f0",
    ink: "#0f172a",
    muted: "#475569"
  },
  ibcs: {
    id: "ibcs",
    label: "IBCS 专业",
    primary: "#262626",
    primarySoft: "rgba(38, 38, 38, 0.10)",
    positive: "#16a34a",
    positiveSoft: "rgba(22, 163, 74, 0.14)",
    negative: "#e11d48",
    negativeSoft: "rgba(225, 29, 72, 0.14)",
    total: "#171717",
    neutral: "#737373",
    accent: "#404040",
    grid: "#e5e5e5",
    ink: "#171717",
    muted: "#525252"
  },
  print: {
    id: "print",
    label: "黑白打印",
    primary: "#18181b",
    primarySoft: "rgba(24, 24, 27, 0.09)",
    positive: "#3f3f46",
    positiveSoft: "rgba(63, 63, 70, 0.12)",
    negative: "#71717a",
    negativeSoft: "rgba(113, 113, 122, 0.15)",
    total: "#09090b",
    neutral: "#71717a",
    accent: "#52525b",
    grid: "#d4d4d8",
    ink: "#09090b",
    muted: "#52525b"
  }
}

// ---------------------------------------------------------------------------
// 1. 数据模型定义
// ---------------------------------------------------------------------------

export interface WaterfallItem {
  id: string
  label: string
  amount: number
  kind: "start" | "delta" | "subtotal" | "total"
}

export interface DupontInput {
  revenue: number
  ebit: number
  ebt: number
  netIncome: number
  totalAssets: number
  equity: number
}

export interface BreakevenInput {
  fixedCost: number
  unitPrice: number
  unitVariableCost: number
  currentUnits: number
  maxUnits?: number
}

export interface DcfInput {
  /** 初始投资（正数表示投入金额，如 500 表示第 0 期 -500） */
  initialInvestment: number
  /** 第 1..N 期自由现金流 */
  cashFlows: number[]
  /** 折现率 WACC（百分比，如 10 表示 10%） */
  discountRatePct: number
  /** 永续增长率 g（百分比，0 表示不计永续终值） */
  terminalGrowthPct: number
}

export interface VarianceRow {
  id: string
  label: string
  budget: number
  actual: number
  /** "higher" 表示实际高于预算为有利（收入/利润）；"lower" 表示低于预算为有利（成本/费用） */
  favorableDirection?: "higher" | "lower"
}

export interface SankeyInput {
  sources: { id: string; label: string; amount: number }[]
  cogsLabel: string
  cogsAmount: number
  expenses: { id: string; label: string; amount: number }[]
}

export interface FinanceModelState {
  activeChart: FinanceChartKind
  theme: FinanceThemeId
  unit: CurrencyUnit
  aspectRatio?: FinanceAspectRatio
  title: string
  subtitle: string
  actionTitle?: string
  showActionTitle?: boolean
  unifiedLink?: boolean
  unifiedStatement?: UnifiedStatementInput
  waterfallShowArrows?: boolean
  dupontCompare?: boolean
  dupontPriorLabel?: string
  dupontPrior?: DupontInput
  formatConfig?: FinanceFormatConfig
  combo?: ComboInput
  stacked?: StackedInput
  scatter?: PeerScatterInput
  waterfall: WaterfallItem[]
  dupont: DupontInput
  breakeven: BreakevenInput
  dcf: DcfInput
  variance: VarianceRow[]
  sankey: SankeyInput
  football: FootballFieldInput
  ebitEps: EbitEpsInput
  options: OptionStrategyInput
  marimekko: MarimekkoInput
  trend: TrendInput
}

// ---------------------------------------------------------------------------
// 2. 格式化工具
// ---------------------------------------------------------------------------

export function formatMoney(
  value: number,
  unit: CurrencyUnit,
  compact = false,
  options?: { negativeStyle?: "minus" | "parens"; decimals?: "auto" | 0 | 1 | 2; thousandsSep?: boolean }
): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  const negStyle = options?.negativeStyle ?? "minus"
  const decimals =
    options?.decimals === undefined || options.decimals === "auto"
      ? abs >= 100 || Math.abs(abs - Math.round(abs)) < 0.005
        ? 0
        : abs >= 10
          ? 1
          : 2
      : options.decimals
  const numStr =
    options?.thousandsSep === false
      ? abs.toFixed(decimals)
      : abs.toLocaleString("en-US", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals
        })
  let body = numStr
  if (!compact) {
    if (unit === "$M") body = `$${numStr}M`
    else if (unit === "¥") body = `¥${numStr}`
    else if (unit === "¥万") body = `¥${numStr}万`
    else body = `¥${numStr}亿`
  }
  if (value < -1e-9) {
    return negStyle === "parens" ? `(${body})` : `−${body}`
  }
  return body
}

export function formatPct(ratio: number | null, digits = 1): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—"
  return `${(ratio * 100).toFixed(digits)}%`
}

export function formatSignedPct(ratio: number | null, digits = 1): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—"
  const pct = ratio * 100
  return `${pct >= 0 ? "+" : ""}${pct.toFixed(digits)}%`
}

export function formatMultiple(val: number | null, suffix = "×", digits = 2): string {
  if (val === null || !Number.isFinite(val)) return "—"
  return `${val.toFixed(digits)}${suffix}`
}

// ---------------------------------------------------------------------------
// 3. 利润桥瀑布图计算
// ---------------------------------------------------------------------------

export interface WaterfallComputedBar {
  id: string
  label: string
  kind: WaterfallItem["kind"]
  displayValue: number
  y0: number
  y1: number
  runningAfter: number
  pctOfStart: number | null
}

export interface WaterfallAnalysis {
  bars: WaterfallComputedBar[]
  startValue: number
  finalValue: number
  minY: number
  maxY: number
  grossProfit: number | null
  grossMargin: number | null
  netMargin: number | null
}

export function computeWaterfall(items: readonly WaterfallItem[]): WaterfallAnalysis {
  let running = 0
  let startValue = 0
  let grossProfit: number | null = null
  const bars: WaterfallComputedBar[] = []

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (item.kind === "start") {
      running = item.amount
      startValue = item.amount
      bars.push({
        id: item.id,
        label: item.label,
        kind: item.kind,
        displayValue: item.amount,
        y0: 0,
        y1: item.amount,
        runningAfter: running,
        pctOfStart: startValue !== 0 ? item.amount / Math.abs(startValue) : null
      })
    } else if (item.kind === "subtotal" || item.kind === "total") {
      const val = running
      if (item.kind === "subtotal" && /毛利|gross/i.test(item.label)) {
        grossProfit = val
      }
      bars.push({
        id: item.id,
        label: item.label,
        kind: item.kind,
        displayValue: val,
        y0: 0,
        y1: val,
        runningAfter: running,
        pctOfStart: startValue !== 0 ? val / Math.abs(startValue) : null
      })
    } else {
      const y0 = running
      const y1 = running + item.amount
      running = y1
      bars.push({
        id: item.id,
        label: item.label,
        kind: "delta",
        displayValue: item.amount,
        y0,
        y1,
        runningAfter: running,
        pctOfStart: startValue !== 0 ? item.amount / Math.abs(startValue) : null
      })
    }
  }

  let minY = 0
  let maxY = 0
  for (const b of bars) {
    minY = Math.min(minY, b.y0, b.y1)
    maxY = Math.max(maxY, b.y0, b.y1)
  }
  if (minY === maxY) maxY = minY + 100

  const finalValue = bars.length > 0 ? bars[bars.length - 1].runningAfter : 0
  return {
    bars,
    startValue,
    finalValue,
    minY,
    maxY,
    grossProfit,
    grossMargin: grossProfit !== null && startValue > 0 ? grossProfit / startValue : null,
    netMargin: startValue > 0 ? finalValue / startValue : null
  }
}

// ---------------------------------------------------------------------------
// 4. 杜邦 5 因子 / 3 因子 ROE 分解计算
// ---------------------------------------------------------------------------

export interface DupontAnalysis {
  roe: number
  roa: number
  netProfitMargin: number
  assetTurnover: number
  equityMultiplier: number
  taxBurden: number
  interestBurden: number
  ebitMargin: number
  debtToAssetRatio: number
  debtToEquityRatio: number
  /** 五因子乘积校验残差 */
  identityResidual: number
}

export function computeDupont(input: DupontInput): DupontAnalysis {
  const safeDiv = (num: number, den: number) => (Math.abs(den) > 1e-9 ? num / den : 0)
  const roe = safeDiv(input.netIncome, input.equity)
  const roa = safeDiv(input.netIncome, input.totalAssets)
  const netProfitMargin = safeDiv(input.netIncome, input.revenue)
  const assetTurnover = safeDiv(input.revenue, input.totalAssets)
  const equityMultiplier = safeDiv(input.totalAssets, input.equity)
  const taxBurden = safeDiv(input.netIncome, input.ebt)
  const interestBurden = safeDiv(input.ebt, input.ebit)
  const ebitMargin = safeDiv(input.ebit, input.revenue)
  const totalDebt = Math.max(0, input.totalAssets - input.equity)
  const debtToAssetRatio = safeDiv(totalDebt, input.totalAssets)
  const debtToEquityRatio = safeDiv(totalDebt, input.equity)

  const product5 = taxBurden * interestBurden * ebitMargin * assetTurnover * equityMultiplier
  return {
    roe,
    roa,
    netProfitMargin,
    assetTurnover,
    equityMultiplier,
    taxBurden,
    interestBurden,
    ebitMargin,
    debtToAssetRatio,
    debtToEquityRatio,
    identityResidual: Math.abs(roe - product5)
  }
}

// ---------------------------------------------------------------------------
// 5. 量本利盈亏平衡（CVP）与 5×5 敏感度矩阵
// ---------------------------------------------------------------------------

export interface BreakevenSensitivity {
  prices: number[]
  varCosts: number[]
  /** matrix[varCostIdx][priceIdx] = { beq, profit } */
  cells: { beq: number | null; profit: number }[][]
}

export interface BreakevenAnalysis {
  contributionMargin: number
  contributionMarginRatio: number
  breakevenUnits: number | null
  breakevenRevenue: number | null
  currentRevenue: number
  currentTotalCost: number
  currentProfit: number
  marginOfSafetyUnits: number | null
  marginOfSafetyPct: number | null
  operatingLeverage: number | null
  chartMaxUnits: number
  chartMaxAmount: number
  sensitivity: BreakevenSensitivity
}

export function computeBreakeven(input: BreakevenInput): BreakevenAnalysis {
  const cm = input.unitPrice - input.unitVariableCost
  const cmRatio = input.unitPrice > 1e-9 ? cm / input.unitPrice : 0
  const beq = cm > 1e-9 ? input.fixedCost / cm : null
  const ber = beq !== null ? beq * input.unitPrice : null

  const currentRevenue = input.currentUnits * input.unitPrice
  const currentTotalCost = input.fixedCost + input.currentUnits * input.unitVariableCost
  const currentProfit = currentRevenue - currentTotalCost

  const mosUnits = beq !== null ? input.currentUnits - beq : null
  const mosPct =
    mosUnits !== null && input.currentUnits > 1e-9 ? mosUnits / input.currentUnits : null

  const totalCm = input.currentUnits * cm
  const dol = Math.abs(currentProfit) > 1e-6 && currentProfit > 0 ? totalCm / currentProfit : null

  const autoMaxUnits = Math.max(
    10,
    Math.ceil(Math.max(input.currentUnits * 1.45, (beq ?? 100) * 1.8) / 10) * 10
  )
  const chartMaxUnits = Math.max(10, input.maxUnits ?? autoMaxUnits)
  const chartMaxAmount = Math.max(
    input.fixedCost * 1.4,
    chartMaxUnits * input.unitPrice * 1.08,
    (input.fixedCost + chartMaxUnits * input.unitVariableCost) * 1.08
  )

  // 5×5 敏感度：售价 ±10%, ±5%, 0 × 单位变动成本 -10%, -5%, 0, +5%, +10%
  const steps = [-0.1, -0.05, 0, 0.05, 0.1]
  const prices = steps.map((d) => Number((input.unitPrice * (1 + d)).toFixed(2)))
  const varCosts = steps.map((d) => Number((input.unitVariableCost * (1 + d)).toFixed(2)))
  const cells = varCosts.map((vc) =>
    prices.map((p) => {
      const c = p - vc
      const b = c > 1e-9 ? input.fixedCost / c : null
      const prof = input.currentUnits * c - input.fixedCost
      return { beq: b, profit: prof }
    })
  )

  return {
    contributionMargin: cm,
    contributionMarginRatio: cmRatio,
    breakevenUnits: beq,
    breakevenRevenue: ber,
    currentRevenue,
    currentTotalCost,
    currentProfit,
    marginOfSafetyUnits: mosUnits,
    marginOfSafetyPct: mosPct,
    operatingLeverage: dol,
    chartMaxUnits,
    chartMaxAmount,
    sensitivity: { prices, varCosts, cells }
  }
}

// ---------------------------------------------------------------------------
// 6. 自由现金流折现（DCF）、精确 IRR 与 NPV(r) 曲线
// ---------------------------------------------------------------------------

export interface DcfPeriodRow {
  period: number
  label: string
  cashFlow: number
  terminalValue: number
  discountFactor: number
  presentValue: number
  cumulativePv: number
}

export interface DcfSensitivity {
  waccs: number[]
  growths: number[]
  /** npvMatrix[growthIdx][waccIdx] */
  npvMatrix: (number | null)[][]
}

export interface DcfAnalysis {
  periods: DcfPeriodRow[]
  npv: number
  irr: number | null
  staticPayback: number | null
  discountedPayback: number | null
  profitabilityIndex: number | null
  terminalValue: number
  pvOfTerminalValue: number
  enterpriseValue: number
  npvProfile: { ratePct: number; npv: number }[]
  sensitivity: DcfSensitivity
}

export function evaluateNpvAtRate(
  initialInvestment: number,
  cashFlows: readonly number[],
  rateDecimal: number,
  terminalGrowthDecimal: number
): { npv: number; terminalValue: number; pvOfTerminalValue: number } {
  const i0 = Math.abs(initialInvestment)
  let pvSum = 0
  const n = cashFlows.length
  for (let t = 1; t <= n; t++) {
    pvSum += cashFlows[t - 1] / Math.pow(1 + rateDecimal, t)
  }
  let tv = 0
  let pvTv = 0
  if (n > 0 && terminalGrowthDecimal > 0 && rateDecimal > terminalGrowthDecimal + 1e-4) {
    tv = (cashFlows[n - 1] * (1 + terminalGrowthDecimal)) / (rateDecimal - terminalGrowthDecimal)
    pvTv = tv / Math.pow(1 + rateDecimal, n)
  }
  return { npv: pvSum + pvTv - i0, terminalValue: tv, pvOfTerminalValue: pvTv }
}

/** 精确求解内部收益率 IRR（先区间扫描定位变号根，再 60 步二分法精确到 1e-9） */
export function solveIrr(
  initialInvestment: number,
  cashFlows: readonly number[],
  terminalGrowthDecimal = 0
): number | null {
  const i0 = Math.abs(initialInvestment)
  if (i0 <= 1e-9 || cashFlows.length === 0) return null
  const f = (r: number) => evaluateNpvAtRate(i0, cashFlows, r, terminalGrowthDecimal).npv

  const minRate = terminalGrowthDecimal > 0 ? terminalGrowthDecimal + 0.002 : -0.95
  const grid: number[] = []
  for (let r = minRate; r <= 3.0; r += 0.02) grid.push(r)
  grid.push(5.0, 10.0)

  let lo: number | null = null
  let hi: number | null = null
  let prevR = grid[0]
  let prevV = f(prevR)
  if (Math.abs(prevV) < 1e-9) return prevR

  for (let i = 1; i < grid.length; i++) {
    const r = grid[i]
    const v = f(r)
    if (Math.abs(v) < 1e-9) return r
    if (prevV * v < 0) {
      lo = prevR
      hi = r
      break
    }
    prevR = r
    prevV = v
  }
  if (lo === null || hi === null) return null

  let left: number = lo
  let right: number = hi
  let fLo = f(left)
  for (let iter = 0; iter < 64; iter++) {
    const mid = 0.5 * (left + right)
    const fMid = f(mid)
    if (Math.abs(fMid) < 1e-9 || right - left < 1e-9) return mid
    if (fLo * fMid <= 0) {
      right = mid
    } else {
      left = mid
      fLo = fMid
    }
  }
  return 0.5 * (left + right)
}

export function computeDcf(input: DcfInput): DcfAnalysis {
  const i0 = Math.abs(input.initialInvestment)
  const wacc = input.discountRatePct / 100
  const g = input.terminalGrowthPct / 100
  const n = input.cashFlows.length

  const { npv, terminalValue, pvOfTerminalValue } = evaluateNpvAtRate(i0, input.cashFlows, wacc, g)
  const irr = solveIrr(i0, input.cashFlows, g)

  const periods: DcfPeriodRow[] = []
  let cumPv = -i0
  let cumStatic = -i0
  let staticPayback: number | null = null
  let discountedPayback: number | null = null

  periods.push({
    period: 0,
    label: "T0 投入",
    cashFlow: -i0,
    terminalValue: 0,
    discountFactor: 1,
    presentValue: -i0,
    cumulativePv: -i0
  })

  for (let t = 1; t <= n; t++) {
    const cf = input.cashFlows[t - 1]
    const tvHere = t === n ? terminalValue : 0
    const df = 1 / Math.pow(1 + wacc, t)
    const pv = (cf + tvHere) * df

    const prevStatic = cumStatic
    cumStatic += cf
    if (staticPayback === null && cumStatic >= 0 && cf > 1e-9) {
      staticPayback = t - 1 + Math.abs(prevStatic) / cf
    }

    const prevPv = cumPv
    cumPv += pv
    if (discountedPayback === null && cumPv >= 0 && pv > 1e-9) {
      discountedPayback = t - 1 + Math.abs(prevPv) / pv
    }

    periods.push({
      period: t,
      label: `Y${t}`,
      cashFlow: cf,
      terminalValue: tvHere,
      discountFactor: df,
      presentValue: pv,
      cumulativePv: cumPv
    })
  }

  const enterpriseValue = npv + i0
  const profitabilityIndex = i0 > 1e-9 ? enterpriseValue / i0 : null

  const maxRatePct = Math.max(30, irr !== null && irr > 0 ? Math.min(60, Math.ceil(irr * 150 / 5) * 5) : 30)
  const minProfileRate = Math.max(0, input.terminalGrowthPct > 0 ? input.terminalGrowthPct + 1 : 0)
  const steps = 40
  const npvProfile: { ratePct: number; npv: number }[] = []
  for (let i = 0; i <= steps; i++) {
    const rPct = minProfileRate + ((maxRatePct - minProfileRate) * i) / steps
    npvProfile.push({
      ratePct: Number(rPct.toFixed(2)),
      npv: evaluateNpvAtRate(i0, input.cashFlows, rPct / 100, g).npv
    })
  }

  // 5×5 WACC × g 估值敏感度矩阵
  const waccs = [-2, -1, 0, 1, 2].map((d) => Number(Math.max(1, input.discountRatePct + d).toFixed(1)))
  const baseG = input.terminalGrowthPct
  const growths =
    baseG > 0
      ? [-1, -0.5, 0, 0.5, 1].map((d) => Number(Math.max(0, baseG + d).toFixed(1)))
      : [0, 1, 2, 3, 4]
  const npvMatrix = growths.map((gr) =>
    waccs.map((w) => {
      if (gr > 0 && w <= gr + 0.2) return null
      return evaluateNpvAtRate(i0, input.cashFlows, w / 100, gr / 100).npv
    })
  )

  return {
    periods,
    npv,
    irr,
    staticPayback,
    discountedPayback,
    profitabilityIndex,
    terminalValue,
    pvOfTerminalValue,
    enterpriseValue,
    npvProfile,
    sensitivity: { waccs, growths, npvMatrix }
  }
}

// ---------------------------------------------------------------------------
// 7. IBCS 预算 vs 实际偏差分析
// ---------------------------------------------------------------------------

export interface VarianceComputedRow {
  id: string
  label: string
  budget: number
  actual: number
  diff: number
  diffPct: number | null
  favorableDirection: "higher" | "lower"
  favorable: boolean
}

export interface VarianceAnalysis {
  rows: VarianceComputedRow[]
  totalBudget: number
  totalActual: number
  totalDiff: number
  totalDiffPct: number | null
  favorableCount: number
}

function inferFavorableDirection(label: string): "higher" | "lower" {
  return /成本|费用|支出|开销|税|折旧|cost|expense|opex|capex/i.test(label) ? "lower" : "higher"
}

export function computeVariance(rows: readonly VarianceRow[]): VarianceAnalysis {
  const computed: VarianceComputedRow[] = rows.map((row) => {
    const dir = row.favorableDirection ?? inferFavorableDirection(row.label)
    const diff = row.actual - row.budget
    const diffPct = Math.abs(row.budget) > 1e-9 ? diff / Math.abs(row.budget) : null
    const favorable = dir === "higher" ? diff >= 0 : diff <= 0
    return {
      id: row.id,
      label: row.label,
      budget: row.budget,
      actual: row.actual,
      diff,
      diffPct,
      favorableDirection: dir,
      favorable
    }
  })

  const totalBudget = computed.reduce((s, r) => s + r.budget, 0)
  const totalActual = computed.reduce((s, r) => s + r.actual, 0)
  const totalDiff = totalActual - totalBudget
  return {
    rows: computed,
    totalBudget,
    totalActual,
    totalDiff,
    totalDiffPct: Math.abs(totalBudget) > 1e-9 ? totalDiff / Math.abs(totalBudget) : null,
    favorableCount: computed.filter((r) => r.favorable).length
  }
}

// ---------------------------------------------------------------------------
// 8. 财务收支桑基流向图（4 列零重叠确定性布局）
// ---------------------------------------------------------------------------

export interface SankeyNodeLayout {
  id: string
  label: string
  amount: number
  pctOfRevenue: number
  column: 0 | 1 | 2 | 3
  tone: "primary" | "positive" | "negative" | "neutral"
  x: number
  y: number
  width: number
  height: number
}

export interface SankeyLinkLayout {
  id: string
  fromId: string
  toId: string
  label: string
  amount: number
  pctOfRevenue: number
  tone: "primary" | "positive" | "negative" | "neutral"
  x0: number
  y0: number
  x1: number
  y1: number
  thickness: number
}

export interface SankeyAnalysis {
  totalRevenue: number
  cogsAmount: number
  grossProfit: number
  totalExpenses: number
  netIncome: number
  grossMargin: number
  netMargin: number
  nodes: SankeyNodeLayout[]
  links: SankeyLinkLayout[]
  viewWidth: number
  viewHeight: number
}

export function computeSankey(input: SankeyInput): SankeyAnalysis {
  const sources = input.sources.filter((s) => s.amount > 0)
  const totalRevenue = Math.max(
    1,
    sources.reduce((s, item) => s + item.amount, 0)
  )
  const cogsAmount = Math.max(0, Math.min(totalRevenue, input.cogsAmount))
  const grossProfit = Math.max(0, totalRevenue - cogsAmount)
  const expenses = input.expenses.filter((e) => e.amount > 0)
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0)
  const netIncome = grossProfit - totalExpenses

  const viewWidth = 860
  const viewHeight = 460
  const padTop = 52
  const padBottom = 38
  const usableH = viewHeight - padTop - padBottom
  const nodeW = 18
  const colX: [number, number, number, number] = [148, 344, 540, 712]
  const gap = 14

  // 统一比例尺：确保任意一列所有节点 + 间距都不溢出 usableH（兼容亏损企业）
  const col3Items: { id: string; label: string; amount: number; tone: "positive" | "negative" }[] = []
  if (netIncome > 0) {
    col3Items.push({ id: "net-income", label: "净利润", amount: netIncome, tone: "positive" })
  } else if (netIncome < -1e-6) {
    col3Items.push({ id: "net-loss", label: "净亏损（缺口）", amount: Math.abs(netIncome), tone: "negative" })
  }
  for (const exp of expenses) {
    col3Items.push({ id: `exp-${exp.id}`, label: exp.label, amount: exp.amount, tone: "negative" })
  }
  const col3Total = col3Items.reduce((s, i) => s + i.amount, 0)

  const maxColAmount = Math.max(totalRevenue, col3Total)
  const maxGapTotal = Math.max(
    Math.max(0, sources.length - 1) * gap,
    gap,
    Math.max(0, col3Items.length - 1) * gap
  )
  const scale = Math.max(0.01, (usableH - maxGapTotal) / Math.max(1, maxColAmount))

  const nodes: SankeyNodeLayout[] = []
  const links: SankeyLinkLayout[] = []

  // 列 0：收入来源
  const col0Height = sources.reduce((s, x) => s + x.amount * scale, 0) + Math.max(0, sources.length - 1) * gap
  let y0Cursor = padTop + (usableH - col0Height) / 2
  const sourceNodes: SankeyNodeLayout[] = []
  for (const src of sources) {
    const h = Math.max(6, src.amount * scale)
    const node: SankeyNodeLayout = {
      id: `src-${src.id}`,
      label: src.label,
      amount: src.amount,
      pctOfRevenue: src.amount / totalRevenue,
      column: 0,
      tone: "primary",
      x: colX[0],
      y: y0Cursor,
      width: nodeW,
      height: h
    }
    sourceNodes.push(node)
    nodes.push(node)
    y0Cursor += h + gap
  }

  // 列 1：总营收
  const revH = Math.max(12, totalRevenue * scale)
  const revNode: SankeyNodeLayout = {
    id: "total-revenue",
    label: "总营收",
    amount: totalRevenue,
    pctOfRevenue: 1,
    column: 1,
    tone: "primary",
    x: colX[1],
    y: padTop + (usableH - revH) / 2,
    width: nodeW,
    height: revH
  }
  nodes.push(revNode)

  // 连线：列 0 -> 列 1
  let revInCursor = revNode.y
  for (const sn of sourceNodes) {
    const thick = sn.amount * scale
    links.push({
      id: `link-${sn.id}-rev`,
      fromId: sn.id,
      toId: revNode.id,
      label: `${sn.label} → 总营收`,
      amount: sn.amount,
      pctOfRevenue: sn.pctOfRevenue,
      tone: "primary",
      x0: sn.x + sn.width,
      y0: sn.y + sn.height / 2,
      x1: revNode.x,
      y1: revInCursor + thick / 2,
      thickness: Math.max(3, thick)
    })
    revInCursor += thick
  }

  // 列 2：毛利 + 营业成本
  const gpH = grossProfit > 0 ? Math.max(8, grossProfit * scale) : 0
  const cogsH = cogsAmount > 0 ? Math.max(8, cogsAmount * scale) : 0
  const col2TotalH = gpH + cogsH + (gpH > 0 && cogsH > 0 ? gap * 1.5 : 0)
  let y2Cursor = padTop + (usableH - col2TotalH) / 2

  let gpNode: SankeyNodeLayout | null = null
  if (grossProfit > 0) {
    gpNode = {
      id: "gross-profit",
      label: "毛利",
      amount: grossProfit,
      pctOfRevenue: grossProfit / totalRevenue,
      column: 2,
      tone: "positive",
      x: colX[2],
      y: y2Cursor,
      width: nodeW,
      height: gpH
    }
    nodes.push(gpNode)
    y2Cursor += gpH + gap * 1.5
  }

  let cogsNode: SankeyNodeLayout | null = null
  if (cogsAmount > 0) {
    cogsNode = {
      id: "cogs",
      label: input.cogsLabel || "营业成本",
      amount: cogsAmount,
      pctOfRevenue: cogsAmount / totalRevenue,
      column: 2,
      tone: "negative",
      x: colX[2],
      y: y2Cursor,
      width: nodeW,
      height: cogsH
    }
    nodes.push(cogsNode)
  }

  // 连线：列 1 -> 列 2
  let revOutCursor = revNode.y
  if (gpNode) {
    const thick = grossProfit * scale
    links.push({
      id: "link-rev-gp",
      fromId: revNode.id,
      toId: gpNode.id,
      label: "总营收 → 毛利",
      amount: grossProfit,
      pctOfRevenue: grossProfit / totalRevenue,
      tone: "positive",
      x0: revNode.x + revNode.width,
      y0: revOutCursor + thick / 2,
      x1: gpNode.x,
      y1: gpNode.y + gpNode.height / 2,
      thickness: Math.max(3, thick)
    })
    revOutCursor += thick
  }
  if (cogsNode) {
    const thick = cogsAmount * scale
    links.push({
      id: "link-rev-cogs",
      fromId: revNode.id,
      toId: cogsNode.id,
      label: `总营收 → ${cogsNode.label}`,
      amount: cogsAmount,
      pctOfRevenue: cogsAmount / totalRevenue,
      tone: "negative",
      x0: revNode.x + revNode.width,
      y0: revOutCursor + thick / 2,
      x1: cogsNode.x,
      y1: cogsNode.y + cogsNode.height / 2,
      thickness: Math.max(3, thick)
    })
  }

  // 列 3：净利润 + 各项费用（由毛利流出）
  if (gpNode && col3Items.length > 0) {
    const col3Heights = col3Items.map((it) => Math.max(6, it.amount * scale))
    const col3TotalH = col3Heights.reduce((s, h) => s + h, 0) + Math.max(0, col3Items.length - 1) * gap
    let y3Cursor = Math.max(padTop, gpNode.y + gpNode.height / 2 - col3TotalH / 2)
    if (y3Cursor + col3TotalH > viewHeight - padBottom) {
      y3Cursor = Math.max(padTop, viewHeight - padBottom - col3TotalH)
    }

    const gpScale = col3Total > 1e-9 ? gpNode.height / col3Total : scale
    let gpOutCursor = gpNode.y
    col3Items.forEach((it, idx) => {
      const h = col3Heights[idx]
      const node: SankeyNodeLayout = {
        id: it.id,
        label: it.label,
        amount: it.amount,
        pctOfRevenue: it.amount / totalRevenue,
        column: 3,
        tone: it.tone,
        x: colX[3],
        y: y3Cursor,
        width: nodeW,
        height: h
      }
      nodes.push(node)

      const outThick = it.amount * gpScale
      links.push({
        id: `link-gp-${it.id}`,
        fromId: gpNode!.id,
        toId: node.id,
        label: `毛利 → ${it.label}`,
        amount: it.amount,
        pctOfRevenue: it.amount / totalRevenue,
        tone: it.tone,
        x0: gpNode!.x + gpNode!.width,
        y0: gpOutCursor + outThick / 2,
        x1: node.x,
        y1: node.y + node.height / 2,
        thickness: Math.max(3, Math.min(h, outThick))
      })
      gpOutCursor += outThick
      y3Cursor += h + gap
    })
  }

  return {
    totalRevenue,
    cogsAmount,
    grossProfit,
    totalExpenses,
    netIncome,
    grossMargin: grossProfit / totalRevenue,
    netMargin: netIncome / totalRevenue,
    nodes,
    links,
    viewWidth,
    viewHeight
  }
}

// ---------------------------------------------------------------------------
// 9. CSV / TSV 快速粘贴解析器
// ---------------------------------------------------------------------------

export function parseCsvTable(text: string): { label: string; values: number[] }[] {
  const rows: { label: string; values: number[] }[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const cols = line.split(/[\t,，;；]+/).map((c) => c.trim()).filter(Boolean)
    if (cols.length < 2) continue
    const label = cols[0]
    const values = cols
      .slice(1)
      .map((token) => Number(token.replace(/[¥$,%\s万亿]/g, "")))
      .filter((v) => Number.isFinite(v))
    if (values.length > 0) {
      rows.push({ label, values })
    }
  }
  return rows
}

// ---------------------------------------------------------------------------
// 10. 内置 7 套真实感经典财务与金融案例预设
// ---------------------------------------------------------------------------

export interface FinancePreset {
  id: string
  name: string
  summary: string
  build: () => FinanceModelState
}

function defaultFootball(): FootballFieldInput {
  return {
    currentPrice: 46.5,
    targetPrice: 56.0,
    metricUnit: "¥/股",
    rows: [
      { id: "fb1", label: "DCF 现金流折现", min: 44, midLow: 51, median: 56.5, midHigh: 62, max: 69 },
      { id: "fb2", label: "可比公司 PE (18–26×)", min: 42, midLow: 48, median: 53.0, midHigh: 59, max: 65 },
      { id: "fb3", label: "EV/EBITDA (11–16×)", min: 45, midLow: 50, median: 55.0, midHigh: 60, max: 66 },
      { id: "fb4", label: "先例并购交易", min: 49, midLow: 54, median: 59.5, midHigh: 65, max: 72 },
      { id: "fb5", label: "52 周股价区间", min: 36, midLow: 41, median: 47.0, midHigh: 52, max: 57 }
    ]
  }
}

function defaultEbitEps(): EbitEpsInput {
  return {
    taxRatePct: 25,
    expectedEbit: 4200,
    debtPlan: { label: "发行债券融资", interest: 1120, preferredDividend: 0, shares: 1000 },
    equityPlan: { label: "增发普通股融资", interest: 400, preferredDividend: 0, shares: 1400 }
  }
}

function defaultOptions(): OptionStrategyInput {
  return {
    spotPrice: 100,
    riskFreePct: 3,
    volatilityPct: 28,
    daysToExpiry: 45,
    showBsmCurve: true,
    legs: [
      { id: "leg-1", type: "call", side: "long", strike: 95, premium: 8.4, quantity: 1 },
      { id: "leg-2", type: "call", side: "short", strike: 110, premium: 2.6, quantity: 1 }
    ]
  }
}

function defaultMarimekko(): MarimekkoInput {
  return {
    columns: [
      {
        id: "mk1",
        label: "SaaS 订阅",
        segments: [
          { id: "ms1", label: "毛利贡献", amount: 6980 },
          { id: "ms2", label: "云与交付成本", amount: 1980 }
        ]
      },
      {
        id: "mk2",
        label: "企业私有化",
        segments: [
          { id: "ms3", label: "毛利贡献", amount: 1580 },
          { id: "ms4", label: "云与交付成本", amount: 1060 }
        ]
      },
      {
        id: "mk3",
        label: "AI API 增值",
        segments: [
          { id: "ms5", label: "毛利贡献", amount: 920 },
          { id: "ms6", label: "云与交付成本", amount: 280 }
        ]
      }
    ]
  }
}

function defaultTrend(): TrendInput {
  return {
    mode: "cagr",
    metricLabel: "营业收入",
    points: [
      { id: "t1", label: "FY23", value: 7600, scenario: "PY" },
      { id: "t2", label: "FY24", value: 9400, scenario: "PY" },
      { id: "t3", label: "FY25", value: 11200, scenario: "PY" },
      { id: "t4", label: "FY26 AC", value: 12800, scenario: "AC" },
      { id: "t5", label: "FY27 FC", value: 15200, scenario: "FC" },
      { id: "t6", label: "FY28 FC", value: 17900, scenario: "FC" }
    ],
    bridgeItems: [
      { id: "b1", label: "预算净利润", amount: 2350, kind: "start" },
      { id: "b2", label: "订阅销量增长", amount: 520, kind: "delta" },
      { id: "b3", label: "客单价提升", amount: 240, kind: "delta" },
      { id: "b4", label: "云主机超支", amount: -220, kind: "delta" },
      { id: "b5", label: "销售扩张费用", amount: -170, kind: "delta" },
      { id: "b6", label: "研发降本增效", amount: 50, kind: "delta" },
      { id: "b7", label: "税负及其他", amount: -110, kind: "delta" },
      { id: "b8", label: "实际净利润", amount: 0, kind: "total" }
    ]
  }
}

export const FINANCE_PRESETS: readonly FinancePreset[] = [
  {
    id: "saas-growth",
    name: "SaaS 科技年度财报",
    summary: "高毛利 74% · 利润桥/桑基/杜邦全套",
    build: () => ({
      activeChart: "waterfall",
      theme: "corporate",
      unit: "¥万",
      aspectRatio: "standard",
      showActionTitle: true,
      waterfallShowArrows: true,
      unifiedLink: false,
      unifiedStatement: {
        revenue: 12800,
        cogs: 3320,
        rdExpense: 2850,
        salesExpense: 2420,
        adminExpense: 1080,
        interestExpense: 0,
        taxExpense: 470,
        totalAssets: 16400,
        equity: 10200,
        budgetRevenue: 12000,
        budgetCogs: 3100,
        budgetOpex: 6150
      },
      title: "云智科技 FY2026 利润桥与经营分析",
      subtitle: "营业收入 12,800 万 → 净利润 2,660 万（净利率 20.8%）",
      waterfall: [
        { id: "w1", label: "营业收入", amount: 12800, kind: "start" },
        { id: "w2", label: "云基础设施与成本", amount: -3320, kind: "delta" },
        { id: "w3", label: "毛利", amount: 0, kind: "subtotal" },
        { id: "w4", label: "研发费用", amount: -2850, kind: "delta" },
        { id: "w5", label: "销售与市场", amount: -2420, kind: "delta" },
        { id: "w6", label: "管理费用", amount: -1080, kind: "delta" },
        { id: "w7", label: "所得税费", amount: -470, kind: "delta" },
        { id: "w8", label: "净利润", amount: 0, kind: "total" }
      ],
      dupont: {
        revenue: 12800,
        ebit: 3130,
        ebt: 3130,
        netIncome: 2660,
        totalAssets: 16400,
        equity: 10200
      },
      dupontCompare: false,
      dupontPriorLabel: "FY2025",
      dupontPrior: {
        revenue: 11200,
        ebit: 2480,
        ebt: 2480,
        netIncome: 2080,
        totalAssets: 15200,
        equity: 9600
      },
      breakeven: {
        fixedCost: 6350,
        unitPrice: 12.8,
        unitVariableCost: 3.32,
        currentUnits: 1000
      },
      dcf: {
        initialInvestment: 4500,
        cashFlows: [1100, 1480, 1920, 2350, 2760],
        discountRatePct: 10,
        terminalGrowthPct: 3
      },
      variance: [
        { id: "v1", label: "订阅收入", budget: 8200, actual: 8960, favorableDirection: "higher" },
        { id: "v2", label: "企业定制", budget: 2800, actual: 2640, favorableDirection: "higher" },
        { id: "v3", label: "云主机成本", budget: 3100, actual: 3320, favorableDirection: "lower" },
        { id: "v4", label: "研发费用", budget: 2900, actual: 2850, favorableDirection: "lower" },
        { id: "v5", label: "销售费用", budget: 2250, actual: 2420, favorableDirection: "lower" },
        { id: "v6", label: "净利润", budget: 2350, actual: 2660, favorableDirection: "higher" }
      ],
      sankey: {
        sources: [
          { id: "s1", label: "SaaS 订阅", amount: 8960 },
          { id: "s2", label: "企业私有化", amount: 2640 },
          { id: "s3", label: "增值与API", amount: 1200 }
        ],
        cogsLabel: "营业成本",
        cogsAmount: 3320,
        expenses: [
          { id: "e1", label: "研发费用", amount: 2850 },
          { id: "e2", label: "销售费用", amount: 2420 },
          { id: "e3", label: "管理费用", amount: 1080 },
          { id: "e4", label: "所得税费", amount: 470 }
        ]
      },
      football: defaultFootball(),
      ebitEps: defaultEbitEps(),
      options: defaultOptions(),
      marimekko: defaultMarimekko(),
      trend: defaultTrend(),
      formatConfig: defaultFormatConfig(),
      combo: defaultComboInput(),
      stacked: defaultStackedInput(),
      scatter: defaultPeerScatterInput()
    })
  },
  {
    id: "manufacturing",
    name: "高端制造盈亏平衡",
    summary: "量本利 CVP · 杜邦杠杆分析",
    build: () => ({
      activeChart: "breakeven",
      theme: "mckinsey",
      unit: "¥万",
      aspectRatio: "standard",
      showActionTitle: true,
      waterfallShowArrows: true,
      unifiedLink: false,
      unifiedStatement: {
        revenue: 6750,
        cogs: 4050,
        rdExpense: 420,
        salesExpense: 730,
        adminExpense: 650,
        interestExpense: 80,
        taxExpense: 100,
        totalAssets: 8400,
        equity: 3600,
        budgetRevenue: 6700,
        budgetCogs: 4000,
        budgetOpex: 1750
      },
      title: "精工装备核心产线量本利与杜邦分析",
      subtitle: "固定成本 1,800 万 · 单价 15 万 · 单位变动成本 9 万",
      waterfall: [
        { id: "w1", label: "产品营收", amount: 6750, kind: "start" },
        { id: "w2", label: "直接材料与制造", amount: -4050, kind: "delta" },
        { id: "w3", label: "毛利", amount: 0, kind: "subtotal" },
        { id: "w4", label: "固定折旧与运维", amount: -1150, kind: "delta" },
        { id: "w5", label: "销管研费用", amount: -650, kind: "delta" },
        { id: "w6", label: "财务与税费", amount: -180, kind: "delta" },
        { id: "w7", label: "净利润", amount: 0, kind: "total" }
      ],
      dupont: {
        revenue: 6750,
        ebit: 900,
        ebt: 820,
        netIncome: 720,
        totalAssets: 8400,
        equity: 3600
      },
      dupontCompare: false,
      dupontPriorLabel: "上年同期",
      dupontPrior: {
        revenue: 6100,
        ebit: 760,
        ebt: 690,
        netIncome: 595,
        totalAssets: 8100,
        equity: 3500
      },
      breakeven: {
        fixedCost: 1800,
        unitPrice: 15,
        unitVariableCost: 9,
        currentUnits: 450
      },
      dcf: {
        initialInvestment: 2600,
        cashFlows: [650, 780, 860, 920, 980],
        discountRatePct: 9,
        terminalGrowthPct: 2
      },
      variance: [
        { id: "v1", label: "Q1 产值", budget: 1500, actual: 1460, favorableDirection: "higher" },
        { id: "v2", label: "Q2 产值", budget: 1650, actual: 1720, favorableDirection: "higher" },
        { id: "v3", label: "Q3 产值", budget: 1750, actual: 1680, favorableDirection: "higher" },
        { id: "v4", label: "Q4 产值", budget: 1800, actual: 1890, favorableDirection: "higher" }
      ],
      sankey: {
        sources: [
          { id: "s1", label: "工业机器人", amount: 4200 },
          { id: "s2", label: "数控机床", amount: 2550 }
        ],
        cogsLabel: "直接制造成本",
        cogsAmount: 4050,
        expenses: [
          { id: "e1", label: "产线折旧", amount: 1150 },
          { id: "e2", label: "销管研费用", amount: 650 },
          { id: "e3", label: "利息与税费", amount: 180 }
        ]
      },
      football: defaultFootball(),
      ebitEps: defaultEbitEps(),
      options: defaultOptions(),
      marimekko: defaultMarimekko(),
      trend: defaultTrend(),
      formatConfig: defaultFormatConfig(),
      combo: defaultComboInput(),
      stacked: defaultStackedInput(),
      scatter: defaultPeerScatterInput()
    })
  },
  {
    id: "smart-factory-dcf",
    name: "产线投资 DCF / IRR",
    summary: "5 年期现金流折现与敏感度热图",
    build: () => ({
      activeChart: "dcf",
      theme: "corporate",
      unit: "¥万",
      aspectRatio: "standard",
      showActionTitle: true,
      waterfallShowArrows: true,
      unifiedLink: false,
      unifiedStatement: {
        revenue: 960,
        cogs: 420,
        rdExpense: 80,
        salesExpense: 90,
        adminExpense: 70,
        interestExpense: 20,
        taxExpense: 40,
        totalAssets: 1200,
        equity: 750,
        budgetRevenue: 900,
        budgetCogs: 410,
        budgetOpex: 240
      },
      title: "新能源智能产线 5 年期投资估值测算",
      subtitle: "期初投入 500 万 · WACC = 10% · 永续增长率 g = 2.5%",
      waterfall: [
        { id: "w1", label: "达产年收入", amount: 960, kind: "start" },
        { id: "w2", label: "变动生产成本", amount: -420, kind: "delta" },
        { id: "w3", label: "毛利", amount: 0, kind: "subtotal" },
        { id: "w4", label: "固定运营费用", amount: -240, kind: "delta" },
        { id: "w5", label: "税费", amount: -60, kind: "delta" },
        { id: "w6", label: "年净现金流", amount: 0, kind: "total" }
      ],
      dupont: {
        revenue: 960,
        ebit: 300,
        ebt: 280,
        netIncome: 240,
        totalAssets: 1200,
        equity: 750
      },
      dupontCompare: false,
      dupontPriorLabel: "行业均值",
      dupontPrior: {
        revenue: 900,
        ebit: 250,
        ebt: 230,
        netIncome: 195,
        totalAssets: 1250,
        equity: 780
      },
      breakeven: {
        fixedCost: 240,
        unitPrice: 2.4,
        unitVariableCost: 1.05,
        currentUnits: 400
      },
      dcf: {
        initialInvestment: 500,
        cashFlows: [120, 155, 185, 210, 230],
        discountRatePct: 10,
        terminalGrowthPct: 2.5
      },
      variance: [
        { id: "v1", label: "设备采购", budget: 320, actual: 305, favorableDirection: "lower" },
        { id: "v2", label: "厂房改造", budget: 120, actual: 132, favorableDirection: "lower" },
        { id: "v3", label: "首年回款", budget: 110, actual: 120, favorableDirection: "higher" }
      ],
      sankey: {
        sources: [
          { id: "s1", label: "核心电芯模组", amount: 680 },
          { id: "s2", label: "配套储能包", amount: 280 }
        ],
        cogsLabel: "变动成本",
        cogsAmount: 420,
        expenses: [
          { id: "e1", label: "固定运维", amount: 240 },
          { id: "e2", label: "所得税", amount: 60 }
        ]
      },
      football: defaultFootball(),
      ebitEps: defaultEbitEps(),
      options: defaultOptions(),
      marimekko: defaultMarimekko(),
      trend: defaultTrend(),
      formatConfig: defaultFormatConfig(),
      combo: defaultComboInput(),
      stacked: defaultStackedInput(),
      scatter: defaultPeerScatterInput()
    })
  },
  {
    id: "retail-variance",
    name: "零售季度预算偏差",
    summary: "IBCS 双轨规范实际 vs 预算偏差",
    build: () => ({
      activeChart: "variance",
      theme: "ibcs",
      unit: "¥万",
      aspectRatio: "standard",
      showActionTitle: true,
      waterfallShowArrows: true,
      unifiedLink: false,
      unifiedStatement: {
        revenue: 8400,
        cogs: 5280,
        rdExpense: 0,
        salesExpense: 1760,
        adminExpense: 620,
        interestExpense: 0,
        taxExpense: 185,
        totalAssets: 4200,
        equity: 2100,
        budgetRevenue: 8000,
        budgetCogs: 5100,
        budgetOpex: 2400
      },
      title: "星河零售 FY2026 各大区预算达成偏差分析",
      subtitle: "IBCS 双轨规范：空心预算 + 实心实际 + 绝对差柱 Δ + 相对差针 Δ%",
      waterfall: [
        { id: "w1", label: "总销售额", amount: 8400, kind: "start" },
        { id: "w2", label: "商品采购成本", amount: -5280, kind: "delta" },
        { id: "w3", label: "毛利", amount: 0, kind: "subtotal" },
        { id: "w4", label: "门店租金与人力", amount: -1760, kind: "delta" },
        { id: "w5", label: "物流与营销", amount: -620, kind: "delta" },
        { id: "w6", label: "所得税", amount: -185, kind: "delta" },
        { id: "w7", label: "净利润", amount: 0, kind: "total" }
      ],
      dupont: {
        revenue: 8400,
        ebit: 740,
        ebt: 740,
        netIncome: 555,
        totalAssets: 4200,
        equity: 2100
      },
      dupontCompare: false,
      dupontPriorLabel: "FY2025",
      dupontPrior: {
        revenue: 7900,
        ebit: 640,
        ebt: 640,
        netIncome: 480,
        totalAssets: 4100,
        equity: 2050
      },
      breakeven: {
        fixedCost: 1760,
        unitPrice: 0.28,
        unitVariableCost: 0.176,
        currentUnits: 30000
      },
      dcf: {
        initialInvestment: 1200,
        cashFlows: [340, 390, 440, 480, 510],
        discountRatePct: 8.5,
        terminalGrowthPct: 2
      },
      variance: [
        { id: "v1", label: "华东区", budget: 2600, actual: 2890, favorableDirection: "higher" },
        { id: "v2", label: "华南区", budget: 2100, actual: 2240, favorableDirection: "higher" },
        { id: "v3", label: "华北区", budget: 1850, actual: 1690, favorableDirection: "higher" },
        { id: "v4", label: "西南区", budget: 1450, actual: 1580, favorableDirection: "higher" },
        { id: "v5", label: "履约物流费", budget: 580, actual: 620, favorableDirection: "lower" },
        { id: "v6", label: "门店人力费", budget: 1820, actual: 1760, favorableDirection: "lower" }
      ],
      sankey: {
        sources: [
          { id: "s1", label: "华东/华南门店", amount: 5130 },
          { id: "s2", label: "华北/西南门店", amount: 3270 }
        ],
        cogsLabel: "采购成本",
        cogsAmount: 5280,
        expenses: [
          { id: "e1", label: "门店租金人力", amount: 1760 },
          { id: "e2", label: "物流营销", amount: 620 },
          { id: "e3", label: "所得税", amount: 185 }
        ]
      },
      football: defaultFootball(),
      ebitEps: defaultEbitEps(),
      options: defaultOptions(),
      marimekko: {
        columns: [
          {
            id: "mk1",
            label: "华东大区",
            segments: [
              { id: "ms1", label: "生鲜标品", amount: 1560 },
              { id: "ms2", label: "自有品牌", amount: 890 },
              { id: "ms3", label: "日百家居", amount: 440 }
            ]
          },
          {
            id: "mk2",
            label: "华南大区",
            segments: [
              { id: "ms4", label: "生鲜标品", amount: 1120 },
              { id: "ms5", label: "自有品牌", amount: 720 },
              { id: "ms6", label: "日百家居", amount: 400 }
            ]
          },
          {
            id: "mk3",
            label: "华北大区",
            segments: [
              { id: "ms7", label: "生鲜标品", amount: 940 },
              { id: "ms8", label: "自有品牌", amount: 430 },
              { id: "ms9", label: "日百家居", amount: 320 }
            ]
          },
          {
            id: "mk4",
            label: "西南大区",
            segments: [
              { id: "ms10", label: "生鲜标品", amount: 860 },
              { id: "ms11", label: "自有品牌", amount: 460 },
              { id: "ms12", label: "日百家居", amount: 260 }
            ]
          }
        ]
      },
      trend: defaultTrend()
    })
  },
  {
    id: "dupont-benchmark",
    name: "双期杜邦 ROE 归因",
    summary: "5 因子拆解 + 连环替代同比归因",
    build: () => ({
      activeChart: "dupont",
      theme: "mckinsey",
      unit: "¥亿",
      aspectRatio: "standard",
      showActionTitle: true,
      waterfallShowArrows: true,
      unifiedLink: false,
      unifiedStatement: {
        revenue: 150,
        cogs: 82,
        rdExpense: 10,
        salesExpense: 16,
        adminExpense: 8,
        interestExpense: 4,
        taxExpense: 6,
        totalAssets: 200,
        equity: 100,
        budgetRevenue: 145,
        budgetCogs: 80,
        budgetOpex: 34
      },
      title: "消费龙头企业双期杜邦 ROE 分解与连环替代归因",
      subtitle: "ROE = 24.0%（较上年 19.6% 提升 +4.4pp）",
      waterfall: [
        { id: "w1", label: "营业收入", amount: 150, kind: "start" },
        { id: "w2", label: "营业成本", amount: -82, kind: "delta" },
        { id: "w3", label: "毛利", amount: 0, kind: "subtotal" },
        { id: "w4", label: "期间费用", amount: -34, kind: "delta" },
        { id: "w5", label: "利息净支出", amount: -4, kind: "delta" },
        { id: "w6", label: "所得税", amount: -6, kind: "delta" },
        { id: "w7", label: "净利润", amount: 0, kind: "total" }
      ],
      dupont: {
        revenue: 150,
        ebit: 34,
        ebt: 30,
        netIncome: 24,
        totalAssets: 200,
        equity: 100
      },
      dupontCompare: true,
      dupontPriorLabel: "FY2025",
      dupontPrior: {
        revenue: 132,
        ebit: 27,
        ebt: 23.5,
        netIncome: 18.8,
        totalAssets: 196,
        equity: 96
      },
      breakeven: {
        fixedCost: 34,
        unitPrice: 1.5,
        unitVariableCost: 0.82,
        currentUnits: 100
      },
      dcf: {
        initialInvestment: 80,
        cashFlows: [22, 25, 28, 31, 34],
        discountRatePct: 9,
        terminalGrowthPct: 3
      },
      variance: [
        { id: "v1", label: "主品牌", budget: 105, actual: 112, favorableDirection: "higher" },
        { id: "v2", label: "子品牌", budget: 40, actual: 38, favorableDirection: "higher" },
        { id: "v3", label: "净利润", budget: 22, actual: 24, favorableDirection: "higher" }
      ],
      sankey: {
        sources: [
          { id: "s1", label: "核心主品牌", amount: 112 },
          { id: "s2", label: "海外及子品牌", amount: 38 }
        ],
        cogsLabel: "营业成本",
        cogsAmount: 82,
        expenses: [
          { id: "e1", label: "期间费用", amount: 34 },
          { id: "e2", label: "利息支出", amount: 4 },
          { id: "e3", label: "所得税", amount: 6 }
        ]
      },
      football: defaultFootball(),
      ebitEps: defaultEbitEps(),
      options: defaultOptions(),
      marimekko: defaultMarimekko(),
      trend: defaultTrend(),
      formatConfig: defaultFormatConfig(),
      combo: defaultComboInput(),
      stacked: defaultStackedInput(),
      scatter: defaultPeerScatterInput()
    })
  },
  {
    id: "ib-valuation-football",
    name: "投行估值足球场图",
    summary: "DCF/PE/EV-EBITDA/并购多法估值",
    build: () => ({
      ...FINANCE_PRESETS[0].build(),
      activeChart: "football",
      theme: "mckinsey",
      unit: "¥亿",
      title: "领航半导体 IPO / 并购多方法估值足球场（Football Field）",
      subtitle: "DCF / 可比公司 / 先例交易 / 52 周股价区间交叉验证",
      football: defaultFootball()
    })
  },
  {
    id: "capital-options",
    name: "资本结构与期权策略",
    summary: "EBIT-EPS 无差别点 · BSM 希腊字母",
    build: () => ({
      ...FINANCE_PRESETS[0].build(),
      activeChart: "options",
      theme: "corporate",
      unit: "¥万",
      title: "牛市看涨价差期权策略（到期损益 + Black-Scholes 现值）",
      subtitle: "Long Call K=95 / Short Call K=110 · 45 天到期 · σ = 28%",
      ebitEps: defaultEbitEps(),
      options: defaultOptions()
    })
  }
]
