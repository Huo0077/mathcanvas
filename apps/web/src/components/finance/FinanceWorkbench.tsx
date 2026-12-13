import "../../styles/finance.css"
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent
} from "react"

import {
  computeEbitEps,
  computeFootballField,
  computeMarimekko,
  computeOptionStrategy,
  computeTrend
} from "../../finance/financeAdvancedEngine"
import {
  computeBreakeven,
  computeDcf,
  computeDupont,
  computeSankey,
  computeVariance,
  computeWaterfall,
  FINANCE_THEMES,
  formatMoney,
  formatMultiple,
  formatPct,
  formatSignedPct,
  type CurrencyUnit,
  type FinanceAspectRatio,
  type FinanceChartKind,
  type FinanceThemeId
} from "../../finance/financeEngine"
import {
  computeCombo,
  computePeerScatter,
  computeStacked,
  defaultComboInput,
  defaultFormatConfig,
  defaultPeerScatterInput,
  defaultStackedInput
} from "../../finance/financeInstitutionalEngine"
import { useFinanceStore } from "../../financeStore"
import { FinanceChartSvg } from "./FinanceChartsSvg"
import { FinanceRightInspector } from "./FinanceRightInspector"

export interface FinanceWorkbenchProps {
  copilotOpen?: boolean
  onToggleCopilot?: () => void
  copilotDrawer?: ReactNode
}

const CHART_GROUPS: {
  title: string
  items: { kind: FinanceChartKind; label: string; badge: string }[]
}[] = [
  {
    title: "财报与趋势",
    items: [
      { kind: "combo", label: "双轴组合", badge: "CMB" },
      { kind: "stacked", label: "堆叠柱图", badge: "STK" },
      { kind: "trend", label: "多期 CAGR", badge: "TRD" }
    ]
  },
  {
    title: "利润与资金",
    items: [
      { kind: "waterfall", label: "利润桥瀑布", badge: "P&L" },
      { kind: "variance", label: "预算偏差", badge: "IBCS" },
      { kind: "sankey", label: "收支桑基图", badge: "FLOW" }
    ]
  },
  {
    title: "估值与对标",
    items: [
      { kind: "scatter", label: "同业散点", badge: "SCT" },
      { kind: "football", label: "估值足球场", badge: "VAL" },
      { kind: "dcf", label: "DCF / IRR", badge: "NPV" }
    ]
  },
  {
    title: "分析模型",
    items: [
      { kind: "dupont", label: "杜邦 ROE 树", badge: "ROE" },
      { kind: "breakeven", label: "盈亏平衡", badge: "CVP" },
      { kind: "ebit-eps", label: "EBIT-EPS", badge: "CAP" },
      { kind: "options", label: "期权 BSM", badge: "OPT" },
      { kind: "marimekko", label: "Marimekko", badge: "MKO" }
    ]
  }
]

const CHART_SHORT_LABEL: Record<FinanceChartKind, string> = {
  combo: "双轴组合",
  stacked: "堆叠柱图",
  scatter: "同业散点",
  waterfall: "利润桥",
  dupont: "杜邦 ROE",
  breakeven: "盈亏平衡",
  dcf: "DCF/IRR",
  variance: "预算偏差",
  sankey: "收支桑基",
  football: "估值足球场",
  "ebit-eps": "EBIT-EPS",
  options: "期权 BSM",
  marimekko: "Marimekko",
  trend: "多期趋势"
}

const UNIT_OPTIONS: CurrencyUnit[] = ["¥亿", "¥万", "$M", "¥"]
const THEME_OPTIONS: FinanceThemeId[] = ["corporate", "mckinsey", "research", "ibcs", "print"]
const ASPECT_OPTIONS: { id: FinanceAspectRatio; label: string }[] = [
  { id: "standard", label: "标准" },
  { id: "16:9", label: "16:9" },
  { id: "a4", label: "A4" }
]

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function serializeSvgElement(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(clone)}`
}

function renderSvgToPngBlob(svg: SVGSVGElement, scale = 3, transparent = false): Promise<Blob | null> {
  return new Promise((resolve) => {
    const xml = serializeSvgElement(svg)
    const vb = svg.viewBox.baseVal
    const width = vb?.width || 880
    const height = vb?.height || 470
    const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement("canvas")
      canvas.width = width * scale
      canvas.height = height * scale
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        URL.revokeObjectURL(url)
        resolve(null)
        return
      }
      ctx.scale(scale, scale)
      if (!transparent) {
        ctx.fillStyle = "#ffffff"
        ctx.fillRect(0, 0, width, height)
      }
      ctx.drawImage(img, 0, 0, width, height)
      canvas.toBlob((png) => {
        URL.revokeObjectURL(url)
        resolve(png)
      }, "image/png")
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}

export function FinanceWorkbench({
  copilotOpen = false,
  onToggleCopilot,
  copilotDrawer
}: FinanceWorkbenchProps = {}) {
  const idPrefix = useId()
  const model = useFinanceStore((s) => s.model)
  const history = useFinanceStore((s) => s.history)
  const future = useFinanceStore((s) => s.future)
  const agentNotice = useFinanceStore((s) => s.agentNotice)
  const updateModel = useFinanceStore((s) => s.updateModel)
  const setActiveChart = useFinanceStore((s) => s.setActiveChart)
  const setTheme = useFinanceStore((s) => s.setTheme)
  const setUnit = useFinanceStore((s) => s.setUnit)
  const setAspectRatio = useFinanceStore((s) => s.setAspectRatio)
  const toggleActionTitle = useFinanceStore((s) => s.toggleActionTitle)
  const setActionTitle = useFinanceStore((s) => s.setActionTitle)
  const toggleUnifiedLink = useFinanceStore((s) => s.toggleUnifiedLink)
  const updateUnifiedStatement = useFinanceStore((s) => s.updateUnifiedStatement)
  const updateFormatConfig = useFinanceStore((s) => s.updateFormatConfig)
  const addAnnotation = useFinanceStore((s) => s.addAnnotation)
  const removeAnnotation = useFinanceStore((s) => s.removeAnnotation)
  const loadSampleForActiveChart = useFinanceStore((s) => s.loadSampleForActiveChart)
  const clearActiveChartData = useFinanceStore((s) => s.clearActiveChartData)
  const handleUndo = useFinanceStore((s) => s.undo)
  const handleRedo = useFinanceStore((s) => s.redo)
  const clearAgentNotice = useFinanceStore((s) => s.clearAgentNotice)

  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [zoom, setZoom] = useState<number>(1)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null)
  const dragOriginRef = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const annSeqRef = useRef(1)

  const fc = model.formatConfig ?? defaultFormatConfig()
  const negOpt = useMemo(
    () => ({
      negativeStyle: fc.numberFormat.negativeStyle,
      decimals: fc.numberFormat.decimals,
      thousandsSep: fc.numberFormat.thousandsSep
    }),
    [fc.numberFormat.decimals, fc.numberFormat.negativeStyle, fc.numberFormat.thousandsSep]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const editingText =
        target !== null &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)
      if (editingText) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault()
        if (event.shiftKey) handleRedo()
        else handleUndo()
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault()
        handleRedo()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [handleRedo, handleUndo])

  const cb = useMemo(() => computeCombo(model.combo ?? defaultComboInput()), [model.combo])
  const st = useMemo(() => computeStacked(model.stacked ?? defaultStackedInput()), [model.stacked])
  const sc = useMemo(() => computePeerScatter(model.scatter ?? defaultPeerScatterInput()), [model.scatter])
  const wf = useMemo(() => computeWaterfall(model.waterfall), [model.waterfall])
  const dp = useMemo(() => computeDupont(model.dupont), [model.dupont])
  const be = useMemo(() => computeBreakeven(model.breakeven), [model.breakeven])
  const dcf = useMemo(() => computeDcf(model.dcf), [model.dcf])
  const va = useMemo(() => computeVariance(model.variance), [model.variance])
  const sk = useMemo(() => computeSankey(model.sankey), [model.sankey])
  const fb = useMemo(() => computeFootballField(model.football), [model.football])
  const ee = useMemo(() => computeEbitEps(model.ebitEps), [model.ebitEps])
  const op = useMemo(() => computeOptionStrategy(model.options), [model.options])
  const mk = useMemo(() => computeMarimekko(model.marimekko), [model.marimekko])
  const tr = useMemo(() => computeTrend(model.trend), [model.trend])

  const kpiCards = useMemo(() => {
    const u = model.unit
    switch (model.activeChart) {
      case "combo": {
        const inp = model.combo ?? defaultComboInput()
        return [
          { label: `最新 ${inp.barLabel}`, value: formatMoney(cb.latestBar, u, false, negOpt), tone: "primary" },
          { label: `最新 ${inp.lineLabel}`, value: `${cb.latestLine.toFixed(1)}${inp.lineUnit}`, tone: "positive" },
          { label: "复合年增长 CAGR", value: formatPct(cb.barCagr), tone: (cb.barCagr ?? 0) >= 0 ? "positive" : "negative" },
          { label: `全期平均 ${inp.lineLabel}`, value: `${cb.avgLine.toFixed(1)}${inp.lineUnit}`, tone: "neutral" }
        ]
      }
      case "stacked":
        return [
          { label: "最新总规模", value: formatMoney(st.latestTotal, u, false, negOpt), tone: "primary" },
          { label: "复合年增长 CAGR", value: formatPct(st.cagr), tone: (st.cagr ?? 0) >= 0 ? "positive" : "negative" },
          { label: "核心主导项", value: st.topSeriesName, tone: "positive" },
          { label: "主导项占比", value: formatPct(st.topSeriesShare), tone: "neutral" }
        ]
      case "scatter": {
        const inp = model.scatter ?? defaultPeerScatterInput()
        return [
          { label: `行业均值 ${inp.xLabel.slice(0, 6)}`, value: `${sc.meanX.toFixed(1)}${inp.xUnit}`, tone: "neutral" },
          { label: `行业均值 ${inp.yLabel.slice(0, 6)}`, value: `${sc.meanY.toFixed(2)}${inp.yUnit}`, tone: "primary" },
          { label: "回归拟合 R²", value: sc.rSquared !== null ? `${(sc.rSquared * 100).toFixed(1)}%` : "—", tone: "positive" },
          { label: "目标隐含合理值", value: sc.impliedFairY !== null ? `${sc.impliedFairY.toFixed(2)}${inp.yUnit}` : "—", tone: "primary" }
        ]
      }
      case "waterfall":
        return [
          { label: "起始营收", value: formatMoney(wf.startValue, u, false, negOpt), tone: "primary" },
          { label: "毛利率", value: formatPct(wf.grossMargin), tone: "neutral" },
          { label: "最终净利", value: formatMoney(wf.finalValue, u, false, negOpt), tone: wf.finalValue >= 0 ? "positive" : "negative" },
          { label: "净利率", value: formatPct(wf.netMargin), tone: (wf.netMargin ?? 0) >= 0 ? "positive" : "negative" }
        ]
      case "dupont":
        return [
          { label: "净资产收益率 ROE", value: formatPct(dp.roe), tone: "positive" },
          { label: "销售净利率", value: formatPct(dp.netProfitMargin), tone: "primary" },
          { label: "总资产周转率", value: formatMultiple(dp.assetTurnover), tone: "neutral" },
          { label: "权益乘数", value: formatMultiple(dp.equityMultiplier), tone: "neutral" }
        ]
      case "breakeven":
        return [
          { label: "盈亏平衡点 BEQ", value: be.breakevenUnits !== null ? `${be.breakevenUnits.toFixed(1)}` : "无法平衡", tone: "primary" },
          { label: "平衡销售额", value: be.breakevenRevenue !== null ? formatMoney(be.breakevenRevenue, u, false, negOpt) : "—", tone: "neutral" },
          { label: "当前经营利润", value: formatMoney(be.currentProfit, u, false, negOpt), tone: be.currentProfit >= 0 ? "positive" : "negative" },
          { label: "安全边际率", value: formatPct(be.marginOfSafetyPct), tone: (be.marginOfSafetyPct ?? -1) >= 0 ? "positive" : "negative" }
        ]
      case "dcf":
        return [
          { label: "净现值 NPV", value: formatMoney(dcf.npv, u, false, negOpt), tone: dcf.npv >= 0 ? "positive" : "negative" },
          { label: "内部收益率 IRR", value: formatPct(dcf.irr), tone: (dcf.irr ?? 0) * 100 >= model.dcf.discountRatePct ? "positive" : "negative" },
          { label: "静态回收期", value: dcf.staticPayback !== null ? `${dcf.staticPayback.toFixed(2)} 年` : "未回收", tone: "neutral" },
          { label: "现值指数 PI", value: formatMultiple(dcf.profitabilityIndex), tone: (dcf.profitabilityIndex ?? 0) >= 1 ? "positive" : "negative" }
        ]
      case "variance":
        return [
          { label: "预算合计", value: formatMoney(va.totalBudget, u, false, negOpt), tone: "neutral" },
          { label: "实际合计", value: formatMoney(va.totalActual, u, false, negOpt), tone: "primary" },
          { label: "总偏差 Δ", value: `${va.totalDiff >= 0 ? "+" : ""}${formatMoney(va.totalDiff, u, false, negOpt)}`, tone: va.totalDiff >= 0 ? "positive" : "negative" },
          { label: "有利科目", value: `${va.favorableCount} / ${va.rows.length}`, tone: "positive" }
        ]
      case "sankey":
        return [
          { label: "总营收", value: formatMoney(sk.totalRevenue, u, false, negOpt), tone: "primary" },
          { label: "毛利", value: `${formatMoney(sk.grossProfit, u, false, negOpt)} (${formatPct(sk.grossMargin)})`, tone: "positive" },
          { label: "期间费用合计", value: formatMoney(sk.totalExpenses, u, false, negOpt), tone: "negative" },
          { label: sk.netIncome >= 0 ? "净利润" : "净亏损", value: `${formatMoney(Math.abs(sk.netIncome), u, false, negOpt)} (${formatPct(sk.netMargin)})`, tone: sk.netIncome >= 0 ? "positive" : "negative" }
        ]
      case "football":
        return [
          { label: "估值共识区间", value: `${fb.impliedLow.toFixed(1)}–${fb.impliedHigh.toFixed(1)}`, tone: "primary" },
          { label: "多法中位数", value: `${fb.impliedMid.toFixed(1)} ${model.football.metricUnit}`, tone: "positive" },
          { label: "当前参考价", value: `${model.football.currentPrice.toFixed(1)} ${model.football.metricUnit}`, tone: "neutral" },
          { label: "隐含空间", value: formatSignedPct(fb.upsidePct), tone: (fb.upsidePct ?? 0) >= 0 ? "positive" : "negative" }
        ]
      case "ebit-eps":
        return [
          { label: "无差别点 EBIT*", value: ee.indifferenceEbit !== null ? formatMoney(ee.indifferenceEbit, u, false, negOpt) : "—", tone: "primary" },
          { label: "无差别点 EPS*", value: ee.indifferenceEps !== null ? ee.indifferenceEps.toFixed(2) : "—", tone: "neutral" },
          { label: "预期债权 EPS", value: ee.expectedEpsDebt.toFixed(2), tone: ee.preferredAtExpected === "debt" ? "positive" : "neutral" },
          { label: "预期股权 EPS", value: ee.expectedEpsEquity.toFixed(2), tone: ee.preferredAtExpected === "equity" ? "positive" : "neutral" }
        ]
      case "options":
        return [
          { label: "盈亏平衡点", value: op.breakevens.length > 0 ? op.breakevens.map((b) => b.toFixed(1)).join(" / ") : "—", tone: "primary" },
          { label: "最大收益", value: op.maxProfit === "unlimited" ? "理论无限" : op.maxProfit.toFixed(2), tone: "positive" },
          { label: "最大亏损", value: op.maxLoss === "unlimited" ? "理论无限" : op.maxLoss.toFixed(2), tone: "negative" },
          { label: "组合 Delta / Theta", value: `${op.greeks.delta.toFixed(2)} / ${op.greeks.thetaPerDay.toFixed(2)}`, tone: "neutral" }
        ]
      case "marimekko": {
        const top = [...mk.columns].sort((a, b) => b.total - a.total)[0]
        return [
          { label: "全局总规模", value: formatMoney(mk.grandTotal, u, false, negOpt), tone: "primary" },
          { label: "头号板块", value: top ? top.label : "—", tone: "positive" },
          { label: "头号份额", value: top ? formatPct(top.widthShare) : "—", tone: "positive" },
          { label: "维度覆盖", value: `${mk.columns.length} × ${mk.segmentLabels.length}`, tone: "neutral" }
        ]
      }
      case "trend":
        return model.trend.mode === "bridge"
          ? [
              { label: "基期/预算", value: formatMoney(tr.bridge.startValue, u, false, negOpt), tone: "neutral" },
              { label: "实际终值", value: formatMoney(tr.bridge.finalValue, u, false, negOpt), tone: "primary" },
              {
                label: "净变动 Δ",
                value: `${tr.bridge.finalValue - tr.bridge.startValue >= 0 ? "+" : ""}${formatMoney(tr.bridge.finalValue - tr.bridge.startValue, u, false, negOpt)}`,
                tone: tr.bridge.finalValue >= tr.bridge.startValue ? "positive" : "negative"
              },
              { label: "驱动项数量", value: `${tr.bridge.bars.filter((b) => b.kind === "delta").length} 项`, tone: "neutral" }
            ]
          : [
              { label: "复合年增长率 CAGR", value: formatPct(tr.cagr), tone: (tr.cagr ?? 0) >= 0 ? "positive" : "negative" },
              { label: "累计增长幅度", value: formatSignedPct(tr.totalGrowthPct), tone: (tr.totalGrowthPct ?? 0) >= 0 ? "positive" : "negative" },
              { label: "起始期数值", value: tr.points[0] ? formatMoney(tr.points[0].value, u, false, negOpt) : "—", tone: "neutral" },
              { label: "最新/预测终值", value: tr.points.at(-1) ? formatMoney(tr.points.at(-1)!.value, u, false, negOpt) : "—", tone: "primary" }
            ]
    }
  }, [be, cb, dcf, dp, ee, fb, mk, model.activeChart, model.combo, model.dcf.discountRatePct, model.football.currentPrice, model.football.metricUnit, model.scatter, model.trend.mode, model.unit, negOpt, op, sc, sk, st, tr, va, wf])

  const handleExportSvg = () => {
    if (!svgRef.current) return
    const xml = serializeSvgElement(svgRef.current)
    downloadBlob(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }), `finance-${model.activeChart}.svg`)
  }

  const handleExportPng = async () => {
    if (!svgRef.current) return
    const png = await renderSvgToPngBlob(svgRef.current, 3, fc.transparentExport)
    if (png) downloadBlob(png, `finance-${model.activeChart}.png`)
  }

  const handleCopyPngToClipboard = async () => {
    if (!svgRef.current) return
    const png = await renderSvgToPngBlob(svgRef.current, 3, fc.transparentExport)
    if (!png) return
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": png })])
        setCopyFeedback(fc.transparentExport ? "已复制透明底 3x 图，可直接贴入 PPT" : "已复制 3x 高清图，可直接 Ctrl+V 贴入 PPT")
      } else {
        downloadBlob(png, `finance-${model.activeChart}-3x.png`)
        setCopyFeedback("已下载 3x 高清 PNG")
      }
    } catch {
      downloadBlob(png, `finance-${model.activeChart}-3x.png`)
      setCopyFeedback("已回退下载 3x 高清 PNG")
    }
    setTimeout(() => setCopyFeedback(null), 2600)
  }

  const handleQuickAddRefLine = () => {
    const isCombo = model.activeChart === "combo"
    addAnnotation({
      id: `ann-ref-${annSeqRef.current++}`,
      kind: "refline",
      value: isCombo ? Number(cb.avgLine.toFixed(1)) : Math.round(wf.startValue * 0.5),
      label: isCombo ? `均值 ${cb.avgLine.toFixed(1)}%` : "目标参考线",
      axis: isCombo ? "right" : "left"
    })
  }

  const handleQuickAddForecastBand = () => {
    const count =
      model.activeChart === "combo"
        ? (model.combo ?? defaultComboInput()).points.length
        : model.activeChart === "stacked"
          ? (model.stacked ?? defaultStackedInput()).rows.length
          : model.waterfall.length
    addAnnotation({
      id: `ann-band-${annSeqRef.current++}`,
      kind: "band",
      startIndex: Math.max(0, count - 2),
      endIndex: Math.max(0, count - 1),
      label: "E 预测区"
    })
  }

  const handleQuickAddCallout = () => {
    addAnnotation({
      id: `ann-note-${annSeqRef.current++}`,
      kind: "callout",
      targetIndex: 2,
      text: "关键业务拐点"
    })
  }

  const handleWheelZoom = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const delta = event.deltaY < 0 ? 0.1 : -0.1
    setZoom((z) => Math.min(1.8, Math.max(0.65, Number((z + delta).toFixed(2)))))
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 1 && !(event.button === 0 && event.shiftKey)) return
    dragOriginRef.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const orig = dragOriginRef.current
    if (!orig) return
    setPan({ x: orig.px + (event.clientX - orig.x), y: orig.py + (event.clientY - orig.y) })
  }

  const handlePointerUp = () => {
    dragOriginRef.current = null
  }

  const resetView = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }

  return (
    <div
      className="fin-shell"
      data-workspace="finance"
      data-copilot-open={copilotOpen && Boolean(copilotDrawer) ? "true" : "false"}
    >
      {/* ① 左侧纯作图工具栏（无案例库占位）：图表类型 + 画布标注工具 */}
      <aside className="fin-sidebar" aria-label="财务图表与标注工具">
        {CHART_GROUPS.map((group) => (
          <div key={group.title} className="fin-side-section">
            <h2 className="fin-side-title">{group.title}</h2>
            <div className="fin-chart-grid">
              {group.items.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  className="fin-chart-btn"
                  aria-pressed={model.activeChart === item.kind}
                  onClick={() => setActiveChart(item.kind)}
                >
                  <span className="fin-chart-badge">{item.badge}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        <div className="fin-side-section">
          <h2 className="fin-side-title">画布标注层</h2>
          <div className="fin-ann-toolbar">
            <button type="button" className="fin-ann-btn" onClick={handleQuickAddRefLine}>
              + 参考线
            </button>
            <button type="button" className="fin-ann-btn" onClick={handleQuickAddForecastBand}>
              + 预测阴影区
            </button>
            <button type="button" className="fin-ann-btn" onClick={handleQuickAddCallout}>
              + 业务批注
            </button>
          </div>
        </div>
      </aside>

      {/* ② 中央宽阔财务作图舞台 */}
      <main className="fin-stage-col" aria-label="财务可视化画布">
        <div className="fin-stage-bar">
          <div className="fin-title-wrap">
            <input
              type="text"
              className="fin-title-input"
              aria-label="图表标题"
              value={model.title}
              onChange={(e) => updateModel((prev) => ({ ...prev, title: e.target.value }))}
            />
          </div>

          <div className="fin-stage-actions">
            <button type="button" className="fin-ghost-btn" disabled={history.length === 0} onClick={handleUndo} title="撤销 (Ctrl+Z)">
              撤销
            </button>
            <button type="button" className="fin-ghost-btn" disabled={future.length === 0} onClick={handleRedo} title="重做 (Ctrl+Y)">
              重做
            </button>

            <div className="fin-seg" role="group" aria-label="货币单位">
              {UNIT_OPTIONS.map((u) => (
                <button key={u} type="button" aria-pressed={model.unit === u} onClick={() => setUnit(u)}>
                  {u}
                </button>
              ))}
            </div>

            <div className="fin-seg" role="group" aria-label="机构配色风格">
              {THEME_OPTIONS.map((t) => (
                <button key={t} type="button" aria-pressed={model.theme === t} onClick={() => setTheme(t)}>
                  {FINANCE_THEMES[t].label}
                </button>
              ))}
            </div>

            <div className="fin-seg" role="group" aria-label="画幅比例">
              {ASPECT_OPTIONS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  aria-pressed={(model.aspectRatio ?? "standard") === a.id}
                  onClick={() => setAspectRatio(a.id)}
                >
                  {a.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="fin-link-btn"
              aria-pressed={Boolean(model.unifiedLink)}
              onClick={toggleUnifiedLink}
              title="开启后修改统一财报主表将同步更新利润桥、杜邦树、桑基图与预算偏差 4 张图"
            >
              {model.unifiedLink ? "🔗 三表已联动" : "三表联动"}
            </button>

            <button
              type="button"
              className="fin-ghost-btn"
              onClick={() => { void handleCopyPngToClipboard() }}
              title="复制 3x 高清图到剪贴板，直接 Ctrl+V 贴入 PPT / Word / 飞书"
            >
              复制图
            </button>
            <button type="button" className="fin-ghost-btn" onClick={handleExportSvg}>
              SVG
            </button>
            <button type="button" className="fin-ghost-btn" onClick={() => { void handleExportPng() }}>
              PNG
            </button>

            {onToggleCopilot && (
              <button
                type="button"
                className="fin-ai-btn"
                aria-expanded={copilotOpen}
                onClick={onToggleCopilot}
                title={copilotOpen ? "收起同屏 AI 助手" : "展开同屏 AI 助手（自然语言财务作图与测算）"}
              >
                ✨ AI 助手
              </button>
            )}
          </div>
        </div>

        <div
          className="fin-canvas-stage"
          onWheel={handleWheelZoom}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <div className="fin-zoom-controls" role="toolbar" aria-label="图表缩放控制">
            <button type="button" aria-label="缩小图表" onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}>
              −
            </button>
            <span className="fin-zoom-pct">{Math.round(zoom * 100)}%</span>
            <button type="button" aria-label="放大图表" onClick={() => setZoom((z) => Math.min(1.8, Number((z + 0.1).toFixed(2))))}>
              +
            </button>
            <button type="button" onClick={resetView}>
              适应
            </button>
          </div>

          <div className="fin-svg-scroll">
            <div
              className="fin-svg-frame"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center"
              }}
            >
              <FinanceChartSvg
                model={model}
                svgRef={svgRef}
                highlightedId={highlightedId}
                onSelectItem={setHighlightedId}
              />
            </div>
          </div>

          {copyFeedback && (
            <div className="fin-copy-toast" role="status" aria-live="polite">
              ✓ {copyFeedback}
            </div>
          )}

          {agentNotice && (
            <div className="fin-agent-toast" role="status" aria-live="polite">
              <span className="fin-agent-toast-text">✨ {agentNotice.summary}</span>
              {agentNotice.linkedCharts && agentNotice.linkedCharts.length > 1 && (
                <div className="fin-agent-pills">
                  {agentNotice.linkedCharts.map((ck) => (
                    <button
                      key={ck}
                      type="button"
                      className="fin-agent-pill"
                      aria-pressed={model.activeChart === ck}
                      onClick={() => setActiveChart(ck)}
                    >
                      {CHART_SHORT_LABEL[ck]}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="fin-agent-toast-undo"
                disabled={history.length === 0}
                onClick={handleUndo}
              >
                撤销
              </button>
              <button
                type="button"
                className="fin-agent-toast-close"
                aria-label="关闭提示"
                onClick={clearAgentNotice}
              >
                ×
              </button>
            </div>
          )}
        </div>

        {/* 底部紧凑精确 KPI 栏 */}
        <footer className="fin-kpi-bar" aria-label="核心财务指标">
          {kpiCards.map((kpi) => (
            <div key={kpi.label} className="fin-kpi-item" data-tone={kpi.tone}>
              <span className="fin-kpi-label">{kpi.label}</span>
              <strong className="fin-kpi-val">{kpi.value}</strong>
            </div>
          ))}
        </footer>
      </main>

      {/* ③ 右侧三标签检查器（数据 / 格式与轴 / 诊断） */}
      <FinanceRightInspector
        idPrefix={idPrefix}
        model={model}
        highlightedId={highlightedId}
        updateModel={updateModel}
        updateUnifiedStatement={updateUnifiedStatement}
        updateFormatConfig={updateFormatConfig}
        removeAnnotation={removeAnnotation}
        loadSampleForActiveChart={loadSampleForActiveChart}
        clearActiveChartData={clearActiveChartData}
        toggleActionTitle={toggleActionTitle}
        setActionTitle={setActionTitle}
      />

      {/* ④ 可选同屏 AI 助手抽屉 */}
      {copilotDrawer}
    </div>
  )
}
