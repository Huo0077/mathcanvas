/**
 * 机构级财务作图核心引擎（对标 think-cell / Macabacus / 券商研报 / IBCS）：
 * - 双轴柱线组合图（Dual-Axis Combo：零点强制对齐 + 轴色随系列 + PY/AC/FC 情景编码）
 * - 多期堆叠 / 100% 堆叠柱状图（Stacked & 100% Stacked Column + 自动顶合计 + CAGR）
 * - 同业估值散点四象限图（Peer Scatter：行业均值四象限 + OLS 线性回归 R² + 目标公司高亮）
 * - 统一会计级数字格式化器（负数括号 (120)、小数精度、千分位、正号显式）
 * - 画布标注层模型（水平参考线 / 预测区阴影带 / 业务批注）
 */

import type { CurrencyUnit } from "./financeEngine"
import type { TrendScenario } from "./financeAdvancedEngine"

// ---------------------------------------------------------------------------
// 1. 会计级数字格式与机构出版框配置
// ---------------------------------------------------------------------------

export interface FinanceNumberFormat {
  negativeStyle: "minus" | "parens"
  decimals: "auto" | 0 | 1 | 2
  thousandsSep: boolean
}

export type FinanceAnnotation =
  | {
      id: string
      kind: "refline"
      value: number
      label: string
      axis?: "left" | "right"
    }
  | {
      id: string
      kind: "band"
      startIndex: number
      endIndex: number
      label: string
    }
  | {
      id: string
      kind: "callout"
      targetIndex: number
      text: string
    }

export interface FinanceFormatConfig {
  numberFormat: FinanceNumberFormat
  labelMode: "all" | "key" | "none"
  showGridlines: boolean
  yAxisMin: number | null
  yAxisMax: number | null
  yAxisBreak: boolean
  sourceNote: string
  footnote: string
  transparentExport: boolean
  annotations: FinanceAnnotation[]
}

export function defaultFormatConfig(): FinanceFormatConfig {
  return {
    numberFormat: {
      negativeStyle: "parens",
      decimals: "auto",
      thousandsSep: true
    },
    labelMode: "all",
    showGridlines: true,
    yAxisMin: null,
    yAxisMax: null,
    yAxisBreak: false,
    sourceNote: "资料来源：公司公告，MathCanvas 财务测算",
    footnote: "",
    transparentExport: false,
    annotations: []
  }
}

/** 机构级会计数字格式化：支持负数括号 (120)、指定小数位、千分位与显式正号 */
export function formatAccountingNumber(
  value: number,
  fmt: FinanceNumberFormat = defaultFormatConfig().numberFormat,
  options?: { signed?: boolean; unit?: CurrencyUnit; compact?: boolean; suffix?: string }
): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  const decimals =
    fmt.decimals === "auto"
      ? abs >= 100 || Math.abs(abs - Math.round(abs)) < 0.005
        ? 0
        : abs >= 10
          ? 1
          : 2
      : fmt.decimals

  const core = fmt.thousandsSep
    ? abs.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : abs.toFixed(decimals)

  const compact = options?.compact ?? true
  const unit = options?.unit
  let body = core
  if (!compact && unit) {
    if (unit === "$M") body = `$${core}M`
    else if (unit === "¥") body = `¥${core}`
    else if (unit === "¥万") body = `¥${core}万`
    else body = `¥${core}亿`
  }
  if (options?.suffix) body = `${body}${options.suffix}`

  if (value < -1e-9) {
    return fmt.negativeStyle === "parens" ? `(${body})` : `−${body}`
  }
  if (options?.signed && value > 1e-9) {
    return `+${body}`
  }
  return body
}

// ---------------------------------------------------------------------------
// 2. 双轴柱线组合图（Dual-Axis Combo — 财报/研报第一高频图）
// ---------------------------------------------------------------------------

export interface ComboPoint {
  id: string
  label: string
  barValue: number
  lineValue: number
  scenario: TrendScenario
}

export interface ComboInput {
  barLabel: string
  lineLabel: string
  lineUnit: "%" | "×" | ""
  alignZero: boolean
  points: ComboPoint[]
}

export interface ComboAnalysis {
  points: (ComboPoint & { yoyPct: number | null })[]
  barMin: number
  barMax: number
  lineMin: number
  lineMax: number
  barCagr: number | null
  latestBar: number
  latestLine: number
  avgLine: number
}

export function defaultComboInput(): ComboInput {
  return {
    barLabel: "营业收入",
    lineLabel: "毛利率",
    lineUnit: "%",
    alignZero: true,
    points: [
      { id: "c1", label: "2022", barValue: 64.5, lineValue: 48.2, scenario: "PY" },
      { id: "c2", label: "2023", barValue: 81.2, lineValue: 50.6, scenario: "PY" },
      { id: "c3", label: "2024", barValue: 102.8, lineValue: 52.8, scenario: "PY" },
      { id: "c4", label: "2025A", barValue: 128.0, lineValue: 55.0, scenario: "AC" },
      { id: "c5", label: "2026E", barValue: 156.5, lineValue: 56.4, scenario: "FC" },
      { id: "c6", label: "2027E", barValue: 189.0, lineValue: 57.8, scenario: "FC" }
    ]
  }
}

export function computeCombo(
  input: ComboInput,
  yOverride?: { min: number | null; max: number | null }
): ComboAnalysis {
  const pts = input.points.map((p, idx) => {
    const prev = idx > 0 ? input.points[idx - 1] : null
    const yoyPct = prev && Math.abs(prev.barValue) > 1e-9 ? (p.barValue - prev.barValue) / Math.abs(prev.barValue) : null
    return { ...p, yoyPct }
  })

  const barVals = pts.map((p) => p.barValue)
  const lineVals = pts.map((p) => p.lineValue)

  let barMin = yOverride?.min ?? Math.min(0, ...barVals) * 1.15
  let barMax = yOverride?.max ?? Math.max(10, ...barVals) * 1.22
  if (barMax <= barMin) barMax = barMin + 10

  let lineMin = Math.min(0, ...lineVals)
  let lineMax = Math.max(10, ...lineVals) * 1.18
  if (lineMin < 0) lineMin = lineMin * 1.18
  if (lineMax <= lineMin) lineMax = lineMin + 10

  // 机构硬规范：当左右双轴都包含负值或开启零点对齐时，强制零点位于完全同一水平比例处
  if (input.alignZero && barMin < 0 && lineMin >= 0) {
    const negFrac = Math.abs(barMin) / (barMax - barMin)
    lineMin = -(negFrac / Math.max(0.05, 1 - negFrac)) * lineMax
  } else if (input.alignZero && lineMin < 0 && barMin >= 0) {
    const negFrac = Math.abs(lineMin) / (lineMax - lineMin)
    barMin = -(negFrac / Math.max(0.05, 1 - negFrac)) * barMax
  } else if (input.alignZero && barMin < 0 && lineMin < 0) {
    const rBar = Math.abs(barMin) / Math.max(1e-6, barMax)
    const rLine = Math.abs(lineMin) / Math.max(1e-6, lineMax)
    const targetRatio = Math.max(rBar, rLine)
    barMin = -targetRatio * barMax
    lineMin = -targetRatio * lineMax
  }

  let barCagr: number | null = null
  if (pts.length >= 2 && pts[0].barValue > 1e-9 && pts[pts.length - 1].barValue > 1e-9) {
    barCagr = Math.pow(pts[pts.length - 1].barValue / pts[0].barValue, 1 / (pts.length - 1)) - 1
  }

  const avgLine = lineVals.length > 0 ? lineVals.reduce((a, b) => a + b, 0) / lineVals.length : 0

  return {
    points: pts,
    barMin,
    barMax,
    lineMin,
    lineMax,
    barCagr,
    latestBar: pts.at(-1)?.barValue ?? 0,
    latestLine: pts.at(-1)?.lineValue ?? 0,
    avgLine
  }
}

// ---------------------------------------------------------------------------
// 3. 多期堆叠 / 100% 堆叠柱状图（Stacked & 100% Stacked Column）
// ---------------------------------------------------------------------------

export interface StackedPeriodRow {
  id: string
  label: string
  scenario: TrendScenario
  values: number[]
}

export interface StackedInput {
  mode: "absolute" | "percent"
  seriesNames: string[]
  rows: StackedPeriodRow[]
}

export interface StackedComputedRow {
  id: string
  label: string
  scenario: TrendScenario
  total: number
  segments: { name: string; value: number; share: number; y0: number; y1: number }[]
}

export interface StackedAnalysis {
  rows: StackedComputedRow[]
  maxTotal: number
  cagr: number | null
  latestTotal: number
  topSeriesName: string
  topSeriesShare: number
}

export function defaultStackedInput(): StackedInput {
  return {
    mode: "absolute",
    seriesNames: ["核心云订阅", "企业私有化", "AI 增值服务"],
    rows: [
      { id: "sk1", label: "2023", scenario: "PY", values: [52, 22, 7.2] },
      { id: "sk2", label: "2024", scenario: "PY", values: [68, 25, 9.8] },
      { id: "sk3", label: "2025A", scenario: "AC", values: [89.6, 26.4, 12.0] },
      { id: "sk4", label: "2026E", scenario: "FC", values: [112, 28, 16.5] },
      { id: "sk5", label: "2027E", scenario: "FC", values: [138, 29, 22.0] }
    ]
  }
}

export function computeStacked(input: StackedInput): StackedAnalysis {
  const rows: StackedComputedRow[] = input.rows.map((r) => {
    const cleanVals = input.seriesNames.map((_, idx) => Math.max(0, r.values[idx] ?? 0))
    const total = cleanVals.reduce((a, b) => a + b, 0)
    let cursor = 0
    const segments = cleanVals.map((val, idx) => {
      const share = total > 1e-9 ? val / total : 0
      const span = input.mode === "percent" ? share * 100 : val
      const y0 = cursor
      const y1 = cursor + span
      cursor = y1
      return { name: input.seriesNames[idx] ?? `系列${idx + 1}`, value: val, share, y0, y1 }
    })
    return { id: r.id, label: r.label, scenario: r.scenario, total, segments }
  })

  const maxTotal = input.mode === "percent" ? 100 : Math.max(10, ...rows.map((r) => r.total)) * 1.18
  let cagr: number | null = null
  if (rows.length >= 2 && rows[0].total > 1e-9 && rows[rows.length - 1].total > 1e-9) {
    cagr = Math.pow(rows[rows.length - 1].total / rows[0].total, 1 / (rows.length - 1)) - 1
  }

  const latest = rows.at(-1)
  const topSeg = latest ? [...latest.segments].sort((a, b) => b.value - a.value)[0] : null

  return {
    rows,
    maxTotal,
    cagr,
    latestTotal: latest?.total ?? 0,
    topSeriesName: topSeg?.name ?? "—",
    topSeriesShare: topSeg?.share ?? 0
  }
}

// ---------------------------------------------------------------------------
// 4. 同业估值散点四象限图（Peer Valuation Scatter + OLS 回归线）
// ---------------------------------------------------------------------------

export interface PeerScatterPoint {
  id: string
  label: string
  x: number
  y: number
  size?: number
  isTarget?: boolean
}

export interface PeerScatterInput {
  xLabel: string
  yLabel: string
  xUnit: string
  yUnit: string
  showRegression: boolean
  points: PeerScatterPoint[]
}

export interface PeerScatterAnalysis {
  points: PeerScatterPoint[]
  meanX: number
  meanY: number
  minX: number
  maxX: number
  minY: number
  maxY: number
  slope: number | null
  intercept: number | null
  rSquared: number | null
  target: PeerScatterPoint | null
  impliedFairY: number | null
}

export function defaultPeerScatterInput(): PeerScatterInput {
  return {
    xLabel: "ROE（净资产收益率）",
    yLabel: "市净率 P/B",
    xUnit: "%",
    yUnit: "×",
    showRegression: true,
    points: [
      { id: "p1", label: "目标公司", x: 22.5, y: 4.1, size: 12, isTarget: true },
      { id: "p2", label: "龙头 A", x: 26.0, y: 5.8, size: 15 },
      { id: "p3", label: "同行 B", x: 18.5, y: 4.4, size: 10 },
      { id: "p4", label: "同行 C", x: 14.2, y: 2.9, size: 9 },
      { id: "p5", label: "同行 D", x: 11.0, y: 2.1, size: 8 },
      { id: "p6", label: "海外龙头 E", x: 24.8, y: 5.2, size: 14 },
      { id: "p7", label: "成长型 F", x: 16.5, y: 3.8, size: 9 }
    ]
  }
}

export function computePeerScatter(input: PeerScatterInput): PeerScatterAnalysis {
  const pts = input.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  const n = pts.length
  const meanX = n > 0 ? pts.reduce((s, p) => s + p.x, 0) / n : 0
  const meanY = n > 0 ? pts.reduce((s, p) => s + p.y, 0) / n : 0

  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const p of pts) {
    const dx = p.x - meanX
    const dy = p.y - meanY
    sxx += dx * dx
    sxy += dx * dy
    syy += dy * dy
  }

  let slope: number | null = null
  let intercept: number | null = null
  let rSquared: number | null = null
  if (n >= 2 && sxx > 1e-9) {
    slope = sxy / sxx
    intercept = meanY - slope * meanX
    rSquared = syy > 1e-9 ? Math.min(1, Math.max(0, (sxy * sxy) / (sxx * syy))) : 1
  }

  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const rawMinX = xs.length > 0 ? Math.min(...xs) : 0
  const rawMaxX = xs.length > 0 ? Math.max(...xs) : 30
  const rawMinY = ys.length > 0 ? Math.min(...ys) : 0
  const rawMaxY = ys.length > 0 ? Math.max(...ys) : 6
  const spanX = Math.max(2, rawMaxX - rawMinX)
  const spanY = Math.max(1, rawMaxY - rawMinY)

  const target = pts.find((p) => p.isTarget) ?? null
  const impliedFairY = target && slope !== null && intercept !== null ? slope * target.x + intercept : null

  return {
    points: pts,
    meanX,
    meanY,
    minX: Math.max(0, rawMinX - spanX * 0.18),
    maxX: rawMaxX + spanX * 0.18,
    minY: Math.max(0, rawMinY - spanY * 0.2),
    maxY: rawMaxY + spanY * 0.2,
    slope,
    intercept,
    rSquared,
    target,
    impliedFairY
  }
}
