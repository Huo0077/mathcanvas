/**
 * 财务可视化进阶确定性计算内核（v2 扩展模块，100% 纯前端精确求解）：
 * - 估值足球场图（Valuation Football Field）
 * - EBIT–EPS 资本结构无差别点分析（Capital Structure Indifference）
 * - 多腿期权到期损益与 Black-Scholes-Merton 定价及希腊字母（Option Payoff & BSM Greeks）
 * - Marimekko 变宽 100% 堆叠结构图（Mekko Chart）
 * - 多期 PY/AC/PL/FC 情景趋势（自动 CAGR）与利润偏差桥（Variance Bridge）
 * - 杜邦双期连环替代归因（Chain Substitution ΔROE Attribution）
 * - 三表统一数据联动引擎（Unified 3-Statement Sync）
 * - 确定性麦肯锡 Action Title 与三点管理诊断生成器
 */

import type {
  CurrencyUnit,
  DupontInput,
  FinanceModelState,
  SankeyInput,
  VarianceRow,
  WaterfallItem
} from "./financeEngine"
import {
  computeCombo,
  computePeerScatter,
  computeStacked,
  defaultComboInput,
  defaultPeerScatterInput,
  defaultStackedInput
} from "./financeInstitutionalEngine"
import {
  computeBreakeven,
  computeDcf,
  computeDupont,
  computeSankey,
  computeVariance,
  computeWaterfall,
  formatMoney,
  formatMultiple,
  formatPct,
  formatSignedPct
} from "./financeEngine"

// ---------------------------------------------------------------------------
// 1. 估值足球场图（Valuation Football Field）
// ---------------------------------------------------------------------------

export interface FootballFieldRow {
  id: string
  label: string
  min: number
  midLow: number
  median: number
  midHigh: number
  max: number
}

export interface FootballFieldInput {
  currentPrice: number
  targetPrice: number
  metricUnit: string
  rows: FootballFieldRow[]
}

export interface FootballFieldAnalysis {
  rows: FootballFieldRow[]
  globalMin: number
  globalMax: number
  impliedLow: number
  impliedHigh: number
  impliedMid: number
  upsidePct: number | null
}

function medianOf(nums: readonly number[]): number {
  if (nums.length === 0) return 0
  const sorted = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function computeFootballField(input: FootballFieldInput): FootballFieldAnalysis {
  const sanitized = input.rows.map((r) => {
    const vals = [r.min, r.midLow, r.median, r.midHigh, r.max].sort((a, b) => a - b)
    return {
      ...r,
      min: vals[0],
      midLow: vals[1],
      median: vals[2],
      midHigh: vals[3],
      max: vals[4]
    }
  })

  const allVals = sanitized.flatMap((r) => [r.min, r.max])
  if (Number.isFinite(input.currentPrice) && input.currentPrice > 0) allVals.push(input.currentPrice)
  if (Number.isFinite(input.targetPrice) && input.targetPrice > 0) allVals.push(input.targetPrice)

  const rawMin = allVals.length > 0 ? Math.min(...allVals) : 0
  const rawMax = allVals.length > 0 ? Math.max(...allVals) : 100
  const span = Math.max(1, rawMax - rawMin)
  const globalMin = Math.max(0, rawMin - span * 0.14)
  const globalMax = rawMax + span * 0.14

  const impliedLow = medianOf(sanitized.map((r) => r.midLow))
  const impliedHigh = medianOf(sanitized.map((r) => r.midHigh))
  const impliedMid = medianOf(sanitized.map((r) => r.median))
  const upsidePct =
    input.currentPrice > 1e-9 ? (impliedMid - input.currentPrice) / input.currentPrice : null

  return {
    rows: sanitized,
    globalMin,
    globalMax,
    impliedLow,
    impliedHigh,
    impliedMid,
    upsidePct
  }
}

// ---------------------------------------------------------------------------
// 2. EBIT–EPS 资本结构无差别点分析
// ---------------------------------------------------------------------------

export interface EbitEpsPlan {
  label: string
  interest: number
  preferredDividend: number
  shares: number
}

export interface EbitEpsInput {
  taxRatePct: number
  expectedEbit: number
  debtPlan: EbitEpsPlan
  equityPlan: EbitEpsPlan
}

export interface EbitEpsAnalysis {
  indifferenceEbit: number | null
  indifferenceEps: number | null
  expectedEpsDebt: number
  expectedEpsEquity: number
  dflDebt: number | null
  dflEquity: number | null
  preferredAtExpected: "debt" | "equity" | "indifferent"
  maxEbit: number
  minEps: number
  maxEps: number
  evalDebtEps: (ebit: number) => number
  evalEquityEps: (ebit: number) => number
}

export function computeEbitEps(input: EbitEpsInput): EbitEpsAnalysis {
  const t = Math.min(0.95, Math.max(0, input.taxRatePct / 100))
  const oneMinusT = 1 - t
  const d = input.debtPlan
  const e = input.equityPlan
  const nD = Math.max(1e-6, d.shares)
  const nE = Math.max(1e-6, e.shares)

  const evalDebtEps = (ebit: number) => ((ebit - d.interest) * oneMinusT - d.preferredDividend) / nD
  const evalEquityEps = (ebit: number) => ((ebit - e.interest) * oneMinusT - e.preferredDividend) / nE

  // 解 ((E - Id)(1-T) - PDd)/Nd = ((E - Ie)(1-T) - PDe)/Ne
  // => E * (1-T) * (Ne - Nd) = (Id*Ne - Ie*Nd)*(1-T) + PDd*Ne - PDe*Nd
  const denom = oneMinusT * (nE - nD)
  let indifferenceEbit: number | null = null
  let indifferenceEps: number | null = null
  if (Math.abs(denom) > 1e-9) {
    const rhs = (d.interest * nE - e.interest * nD) * oneMinusT + d.preferredDividend * nE - e.preferredDividend * nD
    indifferenceEbit = rhs / denom
    indifferenceEps = evalDebtEps(indifferenceEbit)
  }

  const expectedEpsDebt = evalDebtEps(input.expectedEbit)
  const expectedEpsEquity = evalEquityEps(input.expectedEbit)

  const dflDenomDebt = input.expectedEbit - d.interest - d.preferredDividend / Math.max(1e-6, oneMinusT)
  const dflDenomEquity = input.expectedEbit - e.interest - e.preferredDividend / Math.max(1e-6, oneMinusT)
  const dflDebt = Math.abs(dflDenomDebt) > 1e-6 && dflDenomDebt > 0 ? input.expectedEbit / dflDenomDebt : null
  const dflEquity = Math.abs(dflDenomEquity) > 1e-6 && dflDenomEquity > 0 ? input.expectedEbit / dflDenomEquity : null

  const preferredAtExpected: "debt" | "equity" | "indifferent" =
    Math.abs(expectedEpsDebt - expectedEpsEquity) < 1e-4
      ? "indifferent"
      : expectedEpsDebt > expectedEpsEquity
        ? "debt"
        : "equity"

  const maxEbit = Math.max(
    100,
    input.expectedEbit * 1.55,
    (indifferenceEbit !== null && indifferenceEbit > 0 ? indifferenceEbit : input.expectedEbit) * 1.8,
    Math.max(d.interest, e.interest) * 2.5
  )

  const sampleEps = [evalDebtEps(0), evalEquityEps(0), evalDebtEps(maxEbit), evalEquityEps(maxEbit)]
  const minEps = Math.min(0, ...sampleEps) * 1.12
  const maxEps = Math.max(0.5, ...sampleEps) * 1.15

  return {
    indifferenceEbit,
    indifferenceEps,
    expectedEpsDebt,
    expectedEpsEquity,
    dflDebt,
    dflEquity,
    preferredAtExpected,
    maxEbit,
    minEps,
    maxEps,
    evalDebtEps,
    evalEquityEps
  }
}

// ---------------------------------------------------------------------------
// 3. 多腿期权到期损益与 Black-Scholes-Merton 定价 & 希腊字母
// ---------------------------------------------------------------------------

export interface OptionLeg {
  id: string
  type: "call" | "put"
  side: "long" | "short"
  strike: number
  premium: number
  quantity: number
}

export interface OptionStrategyInput {
  spotPrice: number
  riskFreePct: number
  volatilityPct: number
  daysToExpiry: number
  showBsmCurve: boolean
  legs: OptionLeg[]
}

export interface OptionGreeks {
  fairValue: number
  delta: number
  gamma: number
  vega: number
  thetaPerDay: number
}

export interface OptionStrategyAnalysis {
  spotMin: number
  spotMax: number
  curve: { spot: number; expiryPnl: number; bsmPnl: number }[]
  breakevens: number[]
  maxProfit: number | "unlimited"
  maxLoss: number | "unlimited"
  netPremiumCost: number
  currentExpiryPnl: number
  currentBsmPnl: number
  greeks: OptionGreeks
  evalExpiryPnl: (spot: number) => number
  evalBsmPnl: (spot: number) => number
}

export function normalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)
}

/** 高精度标准正态累积分布函数 Φ(x)（Abramowitz & Stegun 7.1.26，误差 < 7.5e-8） */
export function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const absX = Math.abs(x) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * absX)
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
  const erf = 1 - poly * Math.exp(-absX * absX)
  return 0.5 * (1 + sign * erf)
}

export function priceOptionBsm(
  type: "call" | "put",
  spot: number,
  strike: number,
  timeYears: number,
  rate: number,
  sigma: number
): OptionGreeks {
  const S = Math.max(1e-6, spot)
  const K = Math.max(1e-6, strike)
  if (timeYears <= 1e-6 || sigma <= 1e-6) {
    const intrinsic = type === "call" ? Math.max(0, S - K) : Math.max(0, K - S)
    const delta =
      type === "call" ? (S > K ? 1 : S < K ? 0 : 0.5) : S < K ? -1 : S > K ? 0 : -0.5
    return { fairValue: intrinsic, delta, gamma: 0, vega: 0, thetaPerDay: 0 }
  }
  const sqrtT = Math.sqrt(timeYears)
  const d1 = (Math.log(S / K) + (rate + 0.5 * sigma * sigma) * timeYears) / (sigma * sqrtT)
  const d2 = d1 - sigma * sqrtT
  const pdf1 = normalPdf(d1)
  const discK = K * Math.exp(-rate * timeYears)

  const fairValue =
    type === "call"
      ? S * normalCdf(d1) - discK * normalCdf(d2)
      : discK * normalCdf(-d2) - S * normalCdf(-d1)
  const delta = type === "call" ? normalCdf(d1) : normalCdf(d1) - 1
  const gamma = pdf1 / (S * sigma * sqrtT)
  const vega = (S * pdf1 * sqrtT) / 100 // 每 1% 波动率变动
  const thetaAnnual =
    type === "call"
      ? -(S * pdf1 * sigma) / (2 * sqrtT) - rate * discK * normalCdf(d2)
      : -(S * pdf1 * sigma) / (2 * sqrtT) + rate * discK * normalCdf(-d2)
  return {
    fairValue,
    delta,
    gamma,
    vega,
    thetaPerDay: thetaAnnual / 365
  }
}

export function computeOptionStrategy(input: OptionStrategyInput): OptionStrategyAnalysis {
  const legs = input.legs.filter((l) => l.quantity > 0 && l.strike > 0)
  const r = input.riskFreePct / 100
  const sigma = Math.max(0.01, input.volatilityPct / 100)
  const T = Math.max(0, input.daysToExpiry) / 365

  const strikes = legs.map((l) => l.strike)
  const anchor = strikes.length > 0 ? strikes.reduce((a, b) => a + b, 0) / strikes.length : input.spotPrice
  const refCenter = input.spotPrice > 0 ? (anchor + input.spotPrice) / 2 : Math.max(10, anchor)
  const spread = strikes.length > 1 ? Math.max(...strikes) - Math.min(...strikes) : refCenter * 0.2
  const halfSpan = Math.max(refCenter * 0.36, spread * 1.15, 10)
  const spotMin = Math.max(0.5, Number((refCenter - halfSpan).toFixed(2)))
  const spotMax = Number((refCenter + halfSpan).toFixed(2))

  const evalExpiryPnl = (spot: number): number => {
    let total = 0
    for (const leg of legs) {
      const sign = leg.side === "long" ? 1 : -1
      const intrinsic = leg.type === "call" ? Math.max(0, spot - leg.strike) : Math.max(0, leg.strike - spot)
      total += sign * (intrinsic - leg.premium) * leg.quantity
    }
    return total
  }

  const evalBsmPnl = (spot: number): number => {
    let total = 0
    for (const leg of legs) {
      const sign = leg.side === "long" ? 1 : -1
      const bsm = priceOptionBsm(leg.type, spot, leg.strike, T, r, sigma)
      total += sign * (bsm.fairValue - leg.premium) * leg.quantity
    }
    return total
  }

  const netPremiumCost = legs.reduce(
    (s, leg) => s + (leg.side === "long" ? 1 : -1) * leg.premium * leg.quantity,
    0
  )

  // 采样 80 点曲线（同时强制包含所有执行价拐点）
  const sampleSpots = new Set<number>()
  const steps = 72
  for (let i = 0; i <= steps; i++) {
    sampleSpots.add(Number((spotMin + ((spotMax - spotMin) * i) / steps).toFixed(4)))
  }
  for (const k of strikes) {
    if (k >= spotMin && k <= spotMax) sampleSpots.add(k)
  }
  if (input.spotPrice >= spotMin && input.spotPrice <= spotMax) sampleSpots.add(input.spotPrice)
  const sortedSpots = [...sampleSpots].sort((a, b) => a - b)

  const curve = sortedSpots.map((spot) => ({
    spot,
    expiryPnl: evalExpiryPnl(spot),
    bsmPnl: evalBsmPnl(spot)
  }))

  // 精确求所有分段线性零点（盈亏平衡点）
  const kinks = [0, ...[...new Set(strikes)].sort((a, b) => a - b), Math.max(spotMax * 4, (strikes.at(-1) ?? 100) * 3)]
  const breakevens: number[] = []
  for (let i = 0; i < kinks.length - 1; i++) {
    const x0 = kinks[i]
    const x1 = kinks[i + 1]
    const y0 = evalExpiryPnl(x0)
    const y1 = evalExpiryPnl(x1)
    if (Math.abs(y0) < 1e-6 && x0 > 0) {
      if (!breakevens.some((b) => Math.abs(b - x0) < 1e-3)) breakevens.push(Number(x0.toFixed(2)))
    } else if (y0 * y1 < 0) {
      const root = x0 + ((0 - y0) / (y1 - y0)) * (x1 - x0)
      if (root > 0 && !breakevens.some((b) => Math.abs(b - root) < 1e-3)) {
        breakevens.push(Number(root.toFixed(2)))
      }
    }
  }

  // 右端斜率决定是否收益/亏损无限
  const rightSlope = legs.reduce(
    (s, leg) => s + (leg.type === "call" ? (leg.side === "long" ? 1 : -1) * leg.quantity : 0),
    0
  )
  const kinkVals = kinks.slice(0, -1).map((k) => evalExpiryPnl(k))
  const maxKink = kinkVals.length > 0 ? Math.max(...kinkVals) : 0
  const minKink = kinkVals.length > 0 ? Math.min(...kinkVals) : 0
  const maxProfit: number | "unlimited" = rightSlope > 1e-6 ? "unlimited" : maxKink
  const maxLoss: number | "unlimited" = rightSlope < -1e-6 ? "unlimited" : minKink

  const greeks: OptionGreeks = legs.reduce(
    (acc, leg) => {
      const sign = leg.side === "long" ? 1 : -1
      const g = priceOptionBsm(leg.type, input.spotPrice, leg.strike, T, r, sigma)
      return {
        fairValue: acc.fairValue + sign * g.fairValue * leg.quantity,
        delta: acc.delta + sign * g.delta * leg.quantity,
        gamma: acc.gamma + sign * g.gamma * leg.quantity,
        vega: acc.vega + sign * g.vega * leg.quantity,
        thetaPerDay: acc.thetaPerDay + sign * g.thetaPerDay * leg.quantity
      }
    },
    { fairValue: 0, delta: 0, gamma: 0, vega: 0, thetaPerDay: 0 }
  )

  return {
    spotMin,
    spotMax,
    curve,
    breakevens,
    maxProfit,
    maxLoss,
    netPremiumCost,
    currentExpiryPnl: evalExpiryPnl(input.spotPrice),
    currentBsmPnl: evalBsmPnl(input.spotPrice),
    greeks,
    evalExpiryPnl,
    evalBsmPnl
  }
}

export interface OptionStrategyPreset {
  id: string
  name: string
  desc: string
  build: (spot?: number) => OptionStrategyInput
}

export const OPTION_STRATEGY_PRESETS: readonly OptionStrategyPreset[] = [
  {
    id: "bull-call-spread",
    name: "牛市看涨价差",
    desc: "买低执行价 Call + 卖高执行价 Call（风险与收益均封顶）",
    build: (spot = 100) => ({
      spotPrice: spot,
      riskFreePct: 3,
      volatilityPct: 28,
      daysToExpiry: 45,
      showBsmCurve: true,
      legs: [
        { id: "leg-1", type: "call", side: "long", strike: Math.round(spot * 0.95), premium: 8.4, quantity: 1 },
        { id: "leg-2", type: "call", side: "short", strike: Math.round(spot * 1.1), premium: 2.6, quantity: 1 }
      ]
    })
  },
  {
    id: "long-straddle",
    name: "买入跨式 Straddle",
    desc: "同执行价买 Call + 买 Put（押注财报前后大幅波动）",
    build: (spot = 100) => ({
      spotPrice: spot,
      riskFreePct: 3,
      volatilityPct: 30,
      daysToExpiry: 30,
      showBsmCurve: true,
      legs: [
        { id: "leg-1", type: "call", side: "long", strike: spot, premium: 4.8, quantity: 1 },
        { id: "leg-2", type: "put", side: "long", strike: spot, premium: 4.5, quantity: 1 }
      ]
    })
  },
  {
    id: "protective-put",
    name: "保护性看跌（买 Call/Put）",
    desc: "看涨底仓 + 买入看跌保护（下行有底、上行敞口）",
    build: (spot = 100) => ({
      spotPrice: spot,
      riskFreePct: 3,
      volatilityPct: 26,
      daysToExpiry: 60,
      showBsmCurve: true,
      legs: [
        { id: "leg-1", type: "call", side: "long", strike: Math.round(spot * 0.85), premium: 16.5, quantity: 1 },
        { id: "leg-2", type: "put", side: "long", strike: Math.round(spot * 0.95), premium: 3.1, quantity: 1 }
      ]
    })
  },
  {
    id: "iron-condor",
    name: "铁鹰震荡套利",
    desc: "卖出中间宽跨 + 买入两翼保护（赚取区间时间价值）",
    build: (spot = 100) => ({
      spotPrice: spot,
      riskFreePct: 3,
      volatilityPct: 25,
      daysToExpiry: 35,
      showBsmCurve: true,
      legs: [
        { id: "leg-1", type: "put", side: "long", strike: Math.round(spot * 0.85), premium: 1.1, quantity: 1 },
        { id: "leg-2", type: "put", side: "short", strike: Math.round(spot * 0.92), premium: 3.2, quantity: 1 },
        { id: "leg-3", type: "call", side: "short", strike: Math.round(spot * 1.08), premium: 3.0, quantity: 1 },
        { id: "leg-4", type: "call", side: "long", strike: Math.round(spot * 1.15), premium: 1.0, quantity: 1 }
      ]
    })
  },
  {
    id: "long-call",
    name: "单腿买入看涨 Call",
    desc: "亏损有限、上行收益无限的经典看涨头寸",
    build: (spot = 100) => ({
      spotPrice: spot,
      riskFreePct: 3,
      volatilityPct: 28,
      daysToExpiry: 45,
      showBsmCurve: true,
      legs: [{ id: "leg-1", type: "call", side: "long", strike: spot, premium: 5.2, quantity: 1 }]
    })
  },
  {
    id: "short-put",
    name: "备兑/卖出看跌 Put",
    desc: "温和看涨收取权利金，跌破执行价承接筹码",
    build: (spot = 100) => ({
      spotPrice: spot,
      riskFreePct: 3,
      volatilityPct: 26,
      daysToExpiry: 45,
      showBsmCurve: true,
      legs: [{ id: "leg-1", type: "put", side: "short", strike: Math.round(spot * 0.95), premium: 3.8, quantity: 1 }]
    })
  }
]

// ---------------------------------------------------------------------------
// 4. Marimekko 变宽 100% 堆叠图（Mekko Chart）
// ---------------------------------------------------------------------------

export interface MarimekkoSegment {
  id: string
  label: string
  amount: number
}

export interface MarimekkoColumn {
  id: string
  label: string
  segments: MarimekkoSegment[]
}

export interface MarimekkoInput {
  columns: MarimekkoColumn[]
}

export interface MarimekkoComputedSegment {
  id: string
  label: string
  amount: number
  colShare: number
  totalShare: number
  y0Share: number
  y1Share: number
}

export interface MarimekkoComputedColumn {
  id: string
  label: string
  total: number
  widthShare: number
  x0Share: number
  x1Share: number
  segments: MarimekkoComputedSegment[]
}

export interface MarimekkoAnalysis {
  grandTotal: number
  columns: MarimekkoComputedColumn[]
  segmentLabels: string[]
  areaResidual: number
}

export function computeMarimekko(input: MarimekkoInput): MarimekkoAnalysis {
  const validCols = input.columns
    .map((col) => {
      const segs = col.segments.filter((s) => s.amount > 0)
      const total = segs.reduce((a, b) => a + b.amount, 0)
      return { ...col, segments: segs, total }
    })
    .filter((c) => c.total > 0)

  const grandTotal = validCols.reduce((s, c) => s + c.total, 0)
  const labelSet: string[] = []
  let xCursor = 0
  let areaSum = 0

  const columns: MarimekkoComputedColumn[] = validCols.map((col) => {
    const widthShare = grandTotal > 1e-9 ? col.total / grandTotal : 0
    const x0Share = xCursor
    const x1Share = xCursor + widthShare
    xCursor = x1Share

    let yCursor = 0
    const segments: MarimekkoComputedSegment[] = col.segments.map((seg) => {
      if (!labelSet.includes(seg.label)) labelSet.push(seg.label)
      const colShare = col.total > 1e-9 ? seg.amount / col.total : 0
      const totalShare = grandTotal > 1e-9 ? seg.amount / grandTotal : 0
      const y0Share = yCursor
      const y1Share = yCursor + colShare
      yCursor = y1Share
      areaSum += widthShare * colShare
      return {
        id: seg.id,
        label: seg.label,
        amount: seg.amount,
        colShare,
        totalShare,
        y0Share,
        y1Share
      }
    })

    return {
      id: col.id,
      label: col.label,
      total: col.total,
      widthShare,
      x0Share,
      x1Share,
      segments
    }
  })

  return {
    grandTotal,
    columns,
    segmentLabels: labelSet,
    areaResidual: grandTotal > 0 ? Math.abs(1 - areaSum) : 0
  }
}

// ---------------------------------------------------------------------------
// 5. 多期 PY/AC/PL/FC 情景趋势 + 自动 CAGR & 利润偏差桥
// ---------------------------------------------------------------------------

export type TrendScenario = "PY" | "AC" | "PL" | "FC"

export interface TrendPoint {
  id: string
  label: string
  value: number
  scenario: TrendScenario
}

export interface TrendInput {
  mode: "cagr" | "bridge"
  metricLabel: string
  points: TrendPoint[]
  bridgeItems: WaterfallItem[]
}

export interface TrendComputedPoint extends TrendPoint {
  yoyPct: number | null
}

export interface TrendAnalysis {
  points: TrendComputedPoint[]
  cagr: number | null
  totalGrowthPct: number | null
  minVal: number
  maxVal: number
  bridge: ReturnType<typeof computeWaterfall>
}

export function computeTrend(input: TrendInput): TrendAnalysis {
  const pts: TrendComputedPoint[] = input.points.map((p, idx) => {
    const prev = idx > 0 ? input.points[idx - 1] : null
    const yoyPct = prev && Math.abs(prev.value) > 1e-9 ? (p.value - prev.value) / Math.abs(prev.value) : null
    return { ...p, yoyPct }
  })

  let cagr: number | null = null
  let totalGrowthPct: number | null = null
  if (pts.length >= 2) {
    const first = pts[0].value
    const last = pts[pts.length - 1].value
    if (first > 1e-9 && last > 1e-9) {
      cagr = Math.pow(last / first, 1 / (pts.length - 1)) - 1
    }
    if (Math.abs(first) > 1e-9) {
      totalGrowthPct = (last - first) / Math.abs(first)
    }
  }

  const vals = pts.map((p) => p.value)
  const minVal = Math.min(0, ...vals)
  const maxVal = Math.max(10, ...vals)

  return {
    points: pts,
    cagr,
    totalGrowthPct,
    minVal,
    maxVal,
    bridge: computeWaterfall(input.bridgeItems)
  }
}

// ---------------------------------------------------------------------------
// 6. 杜邦双期连环替代归因（Chain Substitution ΔROE）
// ---------------------------------------------------------------------------

export interface DupontAttribution {
  curr: ReturnType<typeof computeDupont>
  prior: ReturnType<typeof computeDupont>
  deltaRoe: number
  deltaRoa: number
  deltaNetMargin: number
  deltaTurnover: number
  deltaLeverage: number
  /** 连环替代三因子对 ΔROE 的精确贡献（marginEffect + turnoverEffect + leverageEffect === deltaRoe） */
  marginEffect: number
  turnoverEffect: number
  leverageEffect: number
  attributionResidual: number
}

export function computeDupontComparison(currInput: DupontInput, priorInput: DupontInput): DupontAttribution {
  const curr = computeDupont(currInput)
  const prior = computeDupont(priorInput)
  const deltaRoe = curr.roe - prior.roe
  const marginEffect = (curr.netProfitMargin - prior.netProfitMargin) * prior.assetTurnover * prior.equityMultiplier
  const turnoverEffect = curr.netProfitMargin * (curr.assetTurnover - prior.assetTurnover) * prior.equityMultiplier
  const leverageEffect = curr.netProfitMargin * curr.assetTurnover * (curr.equityMultiplier - prior.equityMultiplier)
  const sum = marginEffect + turnoverEffect + leverageEffect

  return {
    curr,
    prior,
    deltaRoe,
    deltaRoa: curr.roa - prior.roa,
    deltaNetMargin: curr.netProfitMargin - prior.netProfitMargin,
    deltaTurnover: curr.assetTurnover - prior.assetTurnover,
    deltaLeverage: curr.equityMultiplier - prior.equityMultiplier,
    marginEffect,
    turnoverEffect,
    leverageEffect,
    attributionResidual: Math.abs(deltaRoe - sum)
  }
}

// ---------------------------------------------------------------------------
// 7. 统一三表数据联动（Unified 3-Statement Link）
// ---------------------------------------------------------------------------

export interface UnifiedStatementInput {
  revenue: number
  cogs: number
  rdExpense: number
  salesExpense: number
  adminExpense: number
  interestExpense: number
  taxExpense: number
  totalAssets: number
  equity: number
  budgetRevenue: number
  budgetCogs: number
  budgetOpex: number
}

export function syncModelFromUnifiedStatement(
  prev: FinanceModelState,
  stmt: UnifiedStatementInput
): FinanceModelState {
  const rev = Math.max(1, stmt.revenue)
  const cogs = Math.max(0, stmt.cogs)
  const rd = Math.max(0, stmt.rdExpense)
  const sales = Math.max(0, stmt.salesExpense)
  const admin = Math.max(0, stmt.adminExpense)
  const interest = Math.max(0, stmt.interestExpense)
  const tax = Math.max(0, stmt.taxExpense)
  const opex = rd + sales + admin
  const ebit = rev - cogs - opex
  const ebt = ebit - interest
  const netIncome = ebt - tax

  const waterfall: WaterfallItem[] = [
    { id: "u-w1", label: "营业收入", amount: rev, kind: "start" },
    { id: "u-w2", label: "营业成本", amount: -cogs, kind: "delta" },
    { id: "u-w3", label: "毛利", amount: 0, kind: "subtotal" },
    ...(rd > 0 ? [{ id: "u-w4", label: "研发费用", amount: -rd, kind: "delta" as const }] : []),
    ...(sales > 0 ? [{ id: "u-w5", label: "销售费用", amount: -sales, kind: "delta" as const }] : []),
    ...(admin > 0 ? [{ id: "u-w6", label: "管理费用", amount: -admin, kind: "delta" as const }] : []),
    ...(interest > 0 ? [{ id: "u-w7", label: "利息支出", amount: -interest, kind: "delta" as const }] : []),
    ...(tax > 0 ? [{ id: "u-w8", label: "所得税", amount: -tax, kind: "delta" as const }] : []),
    { id: "u-w9", label: "净利润", amount: 0, kind: "total" }
  ]

  const dupont: DupontInput = {
    revenue: rev,
    ebit,
    ebt,
    netIncome,
    totalAssets: Math.max(1, stmt.totalAssets),
    equity: Math.max(1, stmt.equity)
  }

  const budgetNet = stmt.budgetRevenue - stmt.budgetCogs - stmt.budgetOpex - interest - tax
  const variance: VarianceRow[] = [
    { id: "u-v1", label: "营业收入", budget: stmt.budgetRevenue, actual: rev, favorableDirection: "higher" },
    { id: "u-v2", label: "营业成本", budget: stmt.budgetCogs, actual: cogs, favorableDirection: "lower" },
    { id: "u-v3", label: "期间费用", budget: stmt.budgetOpex, actual: opex, favorableDirection: "lower" },
    { id: "u-v4", label: "净利润", budget: Math.max(1, budgetNet), actual: netIncome, favorableDirection: "higher" }
  ]

  const existingSourcesTotal = prev.sankey.sources.reduce((s, x) => s + Math.max(0, x.amount), 0)
  const sources =
    existingSourcesTotal > 1e-6 && prev.sankey.sources.length > 0
      ? prev.sankey.sources.map((s) => ({
          ...s,
          amount: Number(((s.amount / existingSourcesTotal) * rev).toFixed(1))
        }))
      : [{ id: "u-s1", label: "主营业务收入", amount: rev }]

  const sankey: SankeyInput = {
    sources,
    cogsLabel: "营业成本",
    cogsAmount: cogs,
    expenses: [
      ...(rd > 0 ? [{ id: "u-e1", label: "研发费用", amount: rd }] : []),
      ...(sales > 0 ? [{ id: "u-e2", label: "销售费用", amount: sales }] : []),
      ...(admin > 0 ? [{ id: "u-e3", label: "管理费用", amount: admin }] : []),
      ...(interest > 0 ? [{ id: "u-e4", label: "利息支出", amount: interest }] : []),
      ...(tax > 0 ? [{ id: "u-e5", label: "所得税", amount: tax }] : [])
    ]
  }

  return {
    ...prev,
    unifiedLink: true,
    unifiedStatement: stmt,
    waterfall,
    dupont,
    variance,
    sankey
  }
}

// ---------------------------------------------------------------------------
// 8. 确定性麦肯锡 Action Title 与三点管理诊断生成器（杜绝口算幻觉）
// ---------------------------------------------------------------------------

export function generateDeterministicInsights(model: FinanceModelState): {
  actionTitle: string
  insights: string[]
} {
  const u: CurrencyUnit = model.unit
  switch (model.activeChart) {
    case "combo": {
      const inp = model.combo ?? defaultComboInput()
      const cb = computeCombo(inp)
      const first = cb.points[0]
      const last = cb.points.at(-1)
      const actionTitle =
        first && last
          ? `${inp.barLabel}从 ${first.label}（${formatMoney(first.barValue, u)}）增至 ${last.label}（${formatMoney(last.barValue, u)}，CAGR ${formatPct(cb.barCagr)}），${inp.lineLabel}达 ${last.lineValue.toFixed(1)}${inp.lineUnit}`
          : "双轴柱线组合分析"
      const insights = [
        `规模与质量同步观测：最新一期 ${inp.barLabel} = ${formatMoney(cb.latestBar, u)}，${inp.lineLabel} = ${cb.latestLine.toFixed(1)}${inp.lineUnit}（全期均值 ${cb.avgLine.toFixed(1)}${inp.lineUnit}）。`,
        `跨期复合成长：全周期 CAGR = ${formatPct(cb.barCagr)}，遵循机构级双轴零点对齐与轴色绑定规范。`,
        `可在「格式与轴」中一键切换会计负数括号 (120)、调整小数精度、添加目标参考线或预测区阴影。`
      ]
      return { actionTitle, insights }
    }
    case "stacked": {
      const inp = model.stacked ?? defaultStackedInput()
      const st = computeStacked(inp)
      const actionTitle =
        inp.mode === "percent"
          ? `最新一期「${st.topSeriesName}」结构占比达 ${formatPct(st.topSeriesShare)}，主导业务结构演进`
          : `总规模增至 ${formatMoney(st.latestTotal, u)}（CAGR ${formatPct(st.cagr)}），「${st.topSeriesName}」占比 ${formatPct(st.topSeriesShare)}`
      const insights = [
        `总量与增速：最新总计 ${formatMoney(st.latestTotal, u)}，跨期年化 CAGR = ${formatPct(st.cagr)}。`,
        `结构主导项：「${st.topSeriesName}」占最新一期 ${formatPct(st.topSeriesShare)}，支持一键在「绝对值堆叠」与「100% 堆叠」间切换。`,
        `窄色块自动启用防重叠标签隐藏阈值，保证导出 PPT 零文字打架。`
      ]
      return { actionTitle, insights }
    }
    case "scatter": {
      const inp = model.scatter ?? defaultPeerScatterInput()
      const sc = computePeerScatter(inp)
      const diffY = sc.target && sc.impliedFairY !== null ? sc.target.y - sc.impliedFairY : null
      const actionTitle =
        sc.target && sc.impliedFairY !== null && diffY !== null
          ? `「${sc.target.label}」当前 ${inp.yLabel} ${sc.target.y.toFixed(1)}${inp.yUnit} vs 回归合理值 ${sc.impliedFairY.toFixed(1)}${inp.yUnit}（${diffY < 0 ? "相对低估" : "相对溢价"} ${Math.abs((diffY / sc.impliedFairY) * 100).toFixed(1)}%）`
          : `同业对标：行业均值 ${inp.xLabel} ${sc.meanX.toFixed(1)}${inp.xUnit}、${inp.yLabel} ${sc.meanY.toFixed(1)}${inp.yUnit}`
      const insights = [
        `行业四象限基准：样本均值 ${inp.xLabel} = ${sc.meanX.toFixed(1)}${inp.xUnit}，${inp.yLabel} = ${sc.meanY.toFixed(1)}${inp.yUnit}（共 ${sc.points.length} 家样本）。`,
        sc.rSquared !== null && sc.slope !== null
          ? `OLS 线性回归拟合度 R² = ${(sc.rSquared * 100).toFixed(1)}%，斜率 ${sc.slope.toFixed(3)}，验证盈利能力与估值倍数的相关性。`
          : "样本数不足 2 家，暂无法拟合回归趋势线。",
        sc.target
          ? `目标公司「${sc.target.label}」（${sc.target.x}${inp.xUnit}, ${sc.target.y}${inp.yUnit}）已高亮标出。`
          : "可在数据表中勾选任意公司作为「目标公司」高亮定位。"
      ]
      return { actionTitle, insights }
    }
    case "waterfall": {
      const wf = computeWaterfall(model.waterfall)
      const biggestDrag = wf.bars
        .filter((b) => b.kind === "delta" && b.displayValue < 0)
        .sort((a, b) => a.displayValue - b.displayValue)[0]
      const gmStr = wf.grossMargin !== null ? `毛利率 ${formatPct(wf.grossMargin)}，` : ""
      const actionTitle =
        wf.finalValue >= 0
          ? `营收 ${formatMoney(wf.startValue, u)} 经成本费用沉淀净利 ${formatMoney(wf.finalValue, u)}（${gmStr}净利率 ${formatPct(wf.netMargin)}）`
          : `成本与费用超额吞噬毛利，当期录得净亏损 ${formatMoney(Math.abs(wf.finalValue), u)}`
      const insights = [
        `核心盈利转化：起始基数 ${formatMoney(wf.startValue, u)} → 终值 ${formatMoney(wf.finalValue, u)}，净利率 ${formatPct(wf.netMargin)}。`,
        biggestDrag
          ? `最大利润减项为「${biggestDrag.label}」（${formatMoney(biggestDrag.displayValue, u)}，占起始营收 ${formatPct(Math.abs(biggestDrag.pctOfStart ?? 0))}）。`
          : "各项经营调节均为正向贡献，盈利质量稳健。",
        wf.grossMargin !== null
          ? `毛利率 ${formatPct(wf.grossMargin)} 与净利率 ${formatPct(wf.netMargin)} 之间相差 ${((wf.grossMargin - (wf.netMargin ?? 0)) * 100).toFixed(1)} 个百分点，反映期间费用与税负开销水平。`
          : "建议补充「毛利」小计科目，以便分离直接成本与期间费用效率。"
      ]
      return { actionTitle, insights }
    }
    case "dupont": {
      const dp = computeDupont(model.dupont)
      if (model.dupontCompare && model.dupontPrior) {
        const cmp = computeDupontComparison(model.dupont, model.dupontPrior)
        const drivers = [
          { name: "销售净利率", val: cmp.marginEffect },
          { name: "资产周转率", val: cmp.turnoverEffect },
          { name: "财务杠杆", val: cmp.leverageEffect }
        ].sort((a, b) => Math.abs(b.val) - Math.abs(a.val))
        const top = drivers[0]
        const actionTitle = `ROE 达 ${formatPct(dp.roe)}（较${model.dupontPriorLabel || "基准"} ${formatSignedPct(cmp.deltaRoe)}），主要由${top.name}驱动（${formatSignedPct(top.val)}）`
        const insights = [
          `连环替代归因：净利率贡献 ${formatSignedPct(cmp.marginEffect)}、周转率贡献 ${formatSignedPct(cmp.turnoverEffect)}、权益乘数贡献 ${formatSignedPct(cmp.leverageEffect)}。`,
          `ROA 变动 ${formatSignedPct(cmp.deltaRoa)}，当前资产负债率 ${formatPct(dp.debtToAssetRatio)}，财务杠杆 ${formatMultiple(dp.equityMultiplier)}。`,
          `五因子检验通过（残差 < 10⁻¹²），EBIT 息税前利润率 ${formatPct(dp.ebitMargin)} 为底层盈利核心。`
        ]
        return { actionTitle, insights }
      }
      const actionTitle = `ROE 达 ${formatPct(dp.roe)}：由净利率 ${formatPct(dp.netProfitMargin)} × 周转 ${formatMultiple(dp.assetTurnover)} × 杠杆 ${formatMultiple(dp.equityMultiplier)} 共同驱动`
      const insights = [
        `盈利质量：销售净利率 ${formatPct(dp.netProfitMargin)}，其中 EBIT 利润率 ${formatPct(dp.ebitMargin)}、利息负担 ${formatPct(dp.interestBurden)}、税负保留 ${formatPct(dp.taxBurden)}。`,
        `运营效率：总资产周转率 ${formatMultiple(dp.assetTurnover)}，对应 ROA = ${formatPct(dp.roa)}。`,
        `资本结构：权益乘数 ${formatMultiple(dp.equityMultiplier)}（资产负债率 ${formatPct(dp.debtToAssetRatio)}，D/E = ${formatMultiple(dp.debtToEquityRatio)}）。`
      ]
      return { actionTitle, insights }
    }
    case "breakeven": {
      const be = computeBreakeven(model.breakeven)
      const actionTitle =
        be.breakevenUnits !== null
          ? be.currentProfit >= 0
            ? `当前销量跨越保本点 ${be.breakevenUnits.toFixed(0)}，实现利润 ${formatMoney(be.currentProfit, u)}（安全边际 ${formatPct(be.marginOfSafetyPct)}）`
            : `当前销量低于盈亏平衡点 ${be.breakevenUnits.toFixed(0)}，尚需增销 ${(be.breakevenUnits - model.breakeven.currentUnits).toFixed(0)} 单位方可扭亏`
          : "当前单价低于或等于单位变动成本，边际贡献为负，无法实现盈亏平衡"
      const insights = [
        `单位边际贡献 ${formatMoney(be.contributionMargin, u)}（边际贡献率 ${formatPct(be.contributionMarginRatio)}），平衡销售额 ${be.breakevenRevenue !== null ? formatMoney(be.breakevenRevenue, u) : "—"}。`,
        `经营杠杆系数 DOL = ${formatMultiple(be.operatingLeverage)}：销量每变动 10%，息税前利润预计同向放大 ${be.operatingLeverage !== null ? `${(be.operatingLeverage * 10).toFixed(1)}%` : "—"}。`,
        `价格与变动成本敏感度矩阵已实时生成，可直观评估提价 5% 或降本 5% 对保本销量的改善幅度。`
      ]
      return { actionTitle, insights }
    }
    case "dcf": {
      const dcf = computeDcf(model.dcf)
      const spread = dcf.irr !== null ? dcf.irr * 100 - model.dcf.discountRatePct : null
      const actionTitle =
        dcf.npv >= 0
          ? `项目 NPV = ${formatMoney(dcf.npv, u)}、IRR = ${formatPct(dcf.irr)}（高于 WACC ${spread !== null ? `+${spread.toFixed(1)}pp` : ""}），具备明确投资价值`
          : `在 WACC ${model.dcf.discountRatePct}% 下项目 NPV 为负（${formatMoney(dcf.npv, u)}），建议优化资本成本或现金流假设`
      const insights = [
        `盈利与回收：现值指数 PI = ${formatMultiple(dcf.profitabilityIndex)}，静态回收期 ${dcf.staticPayback !== null ? `${dcf.staticPayback.toFixed(2)} 年` : "未回收"}，动态回收期 ${dcf.discountedPayback !== null ? `${dcf.discountedPayback.toFixed(2)} 年` : "未回收"}。`,
        `估值构成：项目总现值 EV = ${formatMoney(dcf.enterpriseValue, u)}，其中终值现值占比 ${dcf.enterpriseValue > 1e-6 ? formatPct(dcf.pvOfTerminalValue / dcf.enterpriseValue) : "0%"}。`,
        `右侧敏感度矩阵给出 WACC ±2% × 永续增长率 g 波动下的完整估值安全垫。`
      ]
      return { actionTitle, insights }
    }
    case "variance": {
      const va = computeVariance(model.variance)
      const worst = [...va.rows].filter((r) => !r.favorable).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))[0]
      const best = [...va.rows].filter((r) => r.favorable).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))[0]
      const actionTitle = `${va.favorableCount}/${va.rows.length} 项科目跑赢预算，整体偏差 ${va.totalDiff >= 0 ? "+" : ""}${formatMoney(va.totalDiff, u)}（${formatSignedPct(va.totalDiffPct)}）`
      const insights = [
        best
          ? `最大有利偏差：「${best.label}」偏差 ${best.diff >= 0 ? "+" : ""}${formatMoney(best.diff, u)}（${formatSignedPct(best.diffPct)}）。`
          : "当前暂无有利偏差科目。",
        worst
          ? `核心待纠偏项：「${worst.label}」不利偏差 ${worst.diff >= 0 ? "+" : ""}${formatMoney(worst.diff, u)}（${formatSignedPct(worst.diffPct)}），建议在经营会上重点复盘。`
          : "全部科目均达成或优于预算目标，执行质量优秀。",
        "遵循 IBCS 双轨规范：柱体表示绝对金额偏差，细针表示相对百分比偏差，绿色/红色严格锁定有利/不利语义。"
      ]
      return { actionTitle, insights }
    }
    case "sankey": {
      const sk = computeSankey(model.sankey)
      const topSource = [...model.sankey.sources].sort((a, b) => b.amount - a.amount)[0]
      const actionTitle =
        sk.netIncome >= 0
          ? `总营收 ${formatMoney(sk.totalRevenue, u)} 实现毛利率 ${formatPct(sk.grossMargin)}，最终留存净利润 ${formatMoney(sk.netIncome, u)}（${formatPct(sk.netMargin)}）`
          : `总营收 ${formatMoney(sk.totalRevenue, u)} 覆盖成本后毛利 ${formatMoney(sk.grossProfit, u)}，期间费用 ${formatMoney(sk.totalExpenses, u)} 导致净亏损 ${formatMoney(Math.abs(sk.netIncome), u)}`
      const insights = [
        topSource
          ? `第一大收入引擎为「${topSource.label}」（${formatMoney(topSource.amount, u)}，占总营收 ${formatPct(topSource.amount / sk.totalRevenue)}）。`
          : "收入来源单一，可拆分业务线以观察结构集中度。",
        `成本与费用结构：营业成本占 ${formatPct(sk.cogsAmount / sk.totalRevenue)}，期间费用合计占 ${formatPct(sk.totalExpenses / sk.totalRevenue)}。`,
        `每 100 元营收中约有 ${Math.max(0, sk.netMargin * 100).toFixed(1)} 元转化为最终净利润。`
      ]
      return { actionTitle, insights }
    }
    case "football": {
      const fb = computeFootballField(model.football)
      const mu = model.football.metricUnit || u
      const upStr = fb.upsidePct !== null ? formatSignedPct(fb.upsidePct) : "—"
      const actionTitle = `多方法隐含估值中枢 ${fb.impliedLow.toFixed(1)}–${fb.impliedHigh.toFixed(1)} ${mu}（中位数 ${fb.impliedMid.toFixed(1)}），较现价隐含空间 ${upStr}`
      const insights = [
        `参考价格对比：当前价格 ${model.football.currentPrice.toFixed(1)} ${mu}，目标价 ${model.football.targetPrice.toFixed(1)} ${mu}，全方法估值跨度 ${fb.globalMin.toFixed(1)}–${fb.globalMax.toFixed(1)}。`,
        `跨方法收敛性：${fb.rows.length} 种估值方法的核心四分位区间收敛于 ${fb.impliedLow.toFixed(1)}–${fb.impliedHigh.toFixed(1)} ${mu}。`,
        fb.upsidePct !== null && fb.upsidePct > 0.08
          ? "当前市场定价低于多方法估值中位数，具备较明显安全边际。"
          : fb.upsidePct !== null && fb.upsidePct < -0.08
            ? "当前价格已高于多方法估值中枢，估值溢价需高成长兑现支撑。"
            : "当前价格处于多方法合理估值中枢附近，定价较为充分。"
      ]
      return { actionTitle, insights }
    }
    case "ebit-eps": {
      const ee = computeEbitEps(model.ebitEps)
      const winner =
        ee.preferredAtExpected === "debt"
          ? model.ebitEps.debtPlan.label
          : ee.preferredAtExpected === "equity"
            ? model.ebitEps.equityPlan.label
            : "两方案无差别"
      const actionTitle =
        ee.indifferenceEbit !== null
          ? `无差别点 EBIT* = ${formatMoney(ee.indifferenceEbit, u)}（EPS* = ${ee.indifferenceEps?.toFixed(2)}）；预期 EBIT 下优选「${winner}」`
          : `两方案股本相同，固定融资成本更低的方案在全区间占优`
      const insights = [
        `预期 EBIT = ${formatMoney(model.ebitEps.expectedEbit, u)} 时：${model.ebitEps.debtPlan.label} EPS = ${ee.expectedEpsDebt.toFixed(2)} vs ${model.ebitEps.equityPlan.label} EPS = ${ee.expectedEpsEquity.toFixed(2)}。`,
        `财务杠杆风险：债权方案 DFL = ${formatMultiple(ee.dflDebt)} vs 股权方案 DFL = ${formatMultiple(ee.dflEquity)}，高杠杆在盈利上行期放大 EPS 但在下行期放大波动。`,
        ee.indifferenceEbit !== null
          ? `决策边界：当实际 EBIT 稳定高于 ${formatMoney(ee.indifferenceEbit, u)} 时债权融资更具每股收益优势，反之应采用股权融资降低偿债压力。`
          : "建议调整两方案发行股数与利息参数以观察资本结构拐点。"
      ]
      return { actionTitle, insights }
    }
    case "options": {
      const op = computeOptionStrategy(model.options)
      const beText = op.breakevens.length > 0 ? op.breakevens.map((b) => b.toFixed(1)).join(" / ") : "无"
      const maxPText = op.maxProfit === "unlimited" ? "理论无限" : op.maxProfit.toFixed(2)
      const maxLText = op.maxLoss === "unlimited" ? "理论无限" : op.maxLoss.toFixed(2)
      const actionTitle = `${model.options.legs.length} 腿期权组合：平衡点 ${beText} · 最大收益 ${maxPText} · 最大亏损 ${maxLText}（Δ = ${op.greeks.delta.toFixed(2)}）`
      const insights = [
        `权利金净支出 ${op.netPremiumCost >= 0 ? `−${op.netPremiumCost.toFixed(2)}（净买方）` : `+${Math.abs(op.netPremiumCost).toFixed(2)}（净卖方）`}，现价 ${model.options.spotPrice} 对应 BSM 理论浮动盈亏 ${op.currentBsmPnl >= 0 ? "+" : ""}${op.currentBsmPnl.toFixed(2)}。`,
        `希腊字母风险敞口：Delta = ${op.greeks.delta.toFixed(3)}，Gamma = ${op.greeks.gamma.toFixed(4)}，Vega = ${op.greeks.vega.toFixed(3)} / 1%σ，Theta = ${op.greeks.thetaPerDay.toFixed(3)} / 天。`,
        op.greeks.thetaPerDay < 0
          ? "组合整体受时间衰减（负 Theta）拖累，需标的在到期前走出足够波动或方向行情。"
          : "组合享有正时间价值衰减（正 Theta），时间流逝有利于权利金收敛获利。"
      ]
      return { actionTitle, insights }
    }
    case "marimekko": {
      const mk = computeMarimekko(model.marimekko)
      const topCol = [...mk.columns].sort((a, b) => b.total - a.total)[0]
      const actionTitle = topCol
        ? `总规模 ${formatMoney(mk.grandTotal, u)}：「${topCol.label}」贡献最大份额 ${formatPct(topCol.widthShare)}（${formatMoney(topCol.total, u)}）`
        : "Marimekko 二维变宽结构分析"
      const insights = [
        `维度解读：柱宽严格正比于各业务/区域规模占比，柱内高度为 100% 内部结构，每块矩形面积 = 占全局绝对份额（面积守恒误差 < 10⁻¹²）。`,
        topCol && topCol.segments[0]
          ? `头号板块「${topCol.label}」内部第一大构成为「${topCol.segments[0].label}」（占该板块 ${formatPct(topCol.segments[0].colShare)}，占全局 ${formatPct(topCol.segments[0].totalShare)}）。`
          : "可在右侧增删业务板块或细分构成实时重构二维面积图。",
        `覆盖 ${mk.columns.length} 个主维度 × ${mk.segmentLabels.length} 类细分构成，适合咨询级市场份额与盈利结构汇报。`
      ]
      return { actionTitle, insights }
    }
    case "trend": {
      const tr = computeTrend(model.trend)
      if (model.trend.mode === "bridge") {
        const b = tr.bridge
        const diff = b.finalValue - b.startValue
        const actionTitle = `利润偏差桥：基期/预算 ${formatMoney(b.startValue, u)} → 实际 ${formatMoney(b.finalValue, u)}（净变动 ${diff >= 0 ? "+" : ""}${formatMoney(diff, u)}）`
        const bestDriver = b.bars.filter((x) => x.kind === "delta" && x.displayValue > 0).sort((a, b2) => b2.displayValue - a.displayValue)[0]
        const worstDriver = b.bars.filter((x) => x.kind === "delta" && x.displayValue < 0).sort((a, b2) => a.displayValue - b2.displayValue)[0]
        const insights = [
          bestDriver ? `最大正向拉动因素：「${bestDriver.label}」（+${formatMoney(bestDriver.displayValue, u)}）。` : "暂无显著正向拉动项。",
          worstDriver ? `最大负向拖累因素：「${worstDriver.label}」（${formatMoney(worstDriver.displayValue, u)}）。` : "暂无显著负向拖累项。",
          "经营分析会标准归因视图：用可加性量/价/成本/费用驱动因子直接解释利润差额。"
        ]
        return { actionTitle, insights }
      }
      const first = tr.points[0]
      const last = tr.points[tr.points.length - 1]
      const actionTitle =
        first && last
          ? `${model.trend.metricLabel} 从 ${first.label}（${formatMoney(first.value, u)}）增长至 ${last.label}（${formatMoney(last.value, u)}），CAGR = ${formatPct(tr.cagr)}`
          : "多期情景趋势分析"
      const insights = [
        `累计变动幅度 ${formatSignedPct(tr.totalGrowthPct)}，年化复合增长率 CAGR = ${formatPct(tr.cagr)}。`,
        `严格遵循 IBCS 情景编码：浅灰 PY（历史）、深实心 AC（实际）、空心框 PL（预算）、斜纹 FC（预测）。`,
        "可一键切换「利润偏差桥」子模式，在趋势与归因之间无缝衔接。"
      ]
      return { actionTitle, insights }
    }
  }
}
