import { useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react"

import {
  computeEbitEps,
  computeFootballField,
  computeMarimekko,
  computeOptionStrategy,
  computeTrend,
  generateDeterministicInsights
} from "../../finance/financeAdvancedEngine"
import {
  formatMoney,
  formatMultiple,
  formatPct,
  formatSignedPct,
  type FinanceModelState,
  type FinancePalette
} from "../../finance/financeEngine"
import {
  getChartDimensions,
  getHeaderHeight,
  niceTicks,
  truncateLabel
} from "./financeSvgLayout"
import {
  ChartHeader,
  IbcsDefs,
  SvgTooltipBox
} from "./FinanceSvgPrimitives"

interface AdvancedChartProps {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
  highlightedId?: string | null
  onSelectItem?: (id: string | null) => void
}

function getSvgMouseCoords(event: ReactMouseEvent<SVGSVGElement>, W: number, H: number): { x: number; y: number } | null {
  const rect = event.currentTarget.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return {
    x: ((event.clientX - rect.left) / rect.width) * W,
    y: ((event.clientY - rect.top) / rect.height) * H
  }
}

// ---------------------------------------------------------------------------
// 7. 估值足球场图（Valuation Football Field）
// ---------------------------------------------------------------------------

export function FootballFieldSvg({ model, palette, svgRef, highlightedId, onSelectItem }: AdvancedChartProps) {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const fb = computeFootballField(model.football)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 178
  const padR = 44
  const padT = headH + 30
  const padB = 54
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const mapX = (v: number) => padL + ((v - fb.globalMin) / Math.max(1e-6, fb.globalMax - fb.globalMin)) * plotW
  const xTicks = niceTicks(fb.globalMin, fb.globalMax, 6)
  const rowSlot = plotH / Math.max(1, fb.rows.length)
  const barH = Math.min(30, Math.max(18, rowSlot * 0.48))
  const curX = mapX(model.football.currentPrice)
  const tgtX = mapX(model.football.targetPrice)
  const impLowX = mapX(fb.impliedLow)
  const impHighX = mapX(fb.impliedHigh)
  const mu = model.football.metricUnit || model.unit
  const active = hoverId ?? highlightedId ?? null

  return (
    <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="多方法估值足球场图">
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "多方法估值足球场图（Valuation Football Field）"}
        subtitle={`估值中枢 ${fb.impliedLow.toFixed(1)}–${fb.impliedHigh.toFixed(1)} ${mu} · 中位数 ${fb.impliedMid.toFixed(1)} ${mu} · 现价 ${model.football.currentPrice.toFixed(1)} ${mu} (${formatSignedPct(fb.upsidePct)})`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 隐含估值中枢阴影带 */}
      <rect
        x={impLowX}
        y={padT - 8}
        width={Math.max(2, impHighX - impLowX)}
        height={plotH + 8}
        fill={palette.primarySoft}
        opacity={0.72}
      />
      <text x={(impLowX + impHighX) / 2} y={padT - 13} textAnchor="middle" fontSize={10} fontWeight={700} fill={palette.primary}>
        共识中枢 {fb.impliedLow.toFixed(1)}–{fb.impliedHigh.toFixed(1)}
      </text>

      {/* X 轴网格 */}
      {xTicks.map((t) => {
        const x = mapX(t)
        if (x < padL - 2 || x > W - padR + 2) return null
        return (
          <g key={t}>
            <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke={palette.grid} strokeDasharray="3 3" />
            <text x={x} y={padT + plotH + 18} textAnchor="middle" fontSize={10.5} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {t}
            </text>
          </g>
        )
      })}
      <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.2} />
      <text x={padL + plotW / 2} y={H - 12} textAnchor="middle" fontSize={10.5} fill={palette.muted}>
        隐含估值区间（{mu}）
      </text>

      {/* 各估值方法浮动条 */}
      {fb.rows.map((row, idx) => {
        const cy = padT + idx * rowSlot + rowSlot / 2
        const xMin = mapX(row.min)
        const xLow = mapX(row.midLow)
        const xMed = mapX(row.median)
        const xHigh = mapX(row.midHigh)
        const xMax = mapX(row.max)
        const focused = active === row.id

        return (
          <g
            key={row.id}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverId(row.id)}
            onMouseLeave={() => setHoverId(null)}
            onClick={() => onSelectItem?.(row.id)}
          >
            <text x={padL - 12} y={cy + 4} textAnchor="end" fontSize={11.5} fontWeight={focused ? 700 : 600} fill={palette.ink}>
              {truncateLabel(row.label, 14)}
            </text>
            {/* 外全区间（浅色） */}
            <rect
              x={xMin}
              y={cy - barH / 2}
              width={Math.max(4, xMax - xMin)}
              height={barH}
              rx={4}
              fill={palette.primarySoft}
              stroke={focused ? palette.ink : palette.primary}
              strokeWidth={focused ? 1.6 : 0.9}
            />
            {/* 核心区间 Q25–Q75（实心深色） */}
            <rect
              x={xLow}
              y={cy - barH / 2 + 2}
              width={Math.max(4, xHigh - xLow)}
              height={Math.max(4, barH - 4)}
              rx={3}
              fill={palette.primary}
              opacity={active && !focused ? 0.65 : 0.92}
            />
            {/* 中位数竖白线 */}
            <line x1={xMed} y1={cy - barH / 2 + 1} x2={xMed} y2={cy + barH / 2 - 1} stroke="#ffffff" strokeWidth={2.2} />
            {/* 端点数值 */}
            <text x={xMin - 5} y={cy + 3.5} textAnchor="end" fontSize={9.5} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {row.min.toFixed(1)}
            </text>
            <text x={xMax + 5} y={cy + 3.5} textAnchor="start" fontSize={9.5} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {row.max.toFixed(1)}
            </text>
            <text x={xMed} y={cy - barH / 2 - 5} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={palette.total}>
              {row.median.toFixed(1)}
            </text>
          </g>
        )
      })}

      {/* 当前股价参考线 */}
      {model.football.currentPrice > 0 && (
        <g>
          <line x1={curX} y1={padT - 4} x2={curX} y2={padT + plotH} stroke={palette.negative} strokeWidth={1.8} strokeDasharray="5 3" />
          <rect x={curX - 38} y={padT + plotH + 22} width={76} height={18} rx={4} fill={palette.negative} />
          <text x={curX} y={padT + plotH + 34} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#ffffff">
            现价 {model.football.currentPrice.toFixed(1)}
          </text>
        </g>
      )}

      {/* 目标价参考线 */}
      {model.football.targetPrice > 0 && (
        <g>
          <line x1={tgtX} y1={padT - 4} x2={tgtX} y2={padT + plotH} stroke={palette.positive} strokeWidth={1.6} strokeDasharray="3 3" />
          <rect x={tgtX - 38} y={padT - 26} width={76} height={17} rx={4} fill={palette.positive} />
          <text x={tgtX} y={padT - 14} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#ffffff">
            目标 {model.football.targetPrice.toFixed(1)}
          </text>
        </g>
      )}
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 8. EBIT–EPS 资本结构无差别点分析图
// ---------------------------------------------------------------------------

export function EbitEpsChartSvg({ model, palette, svgRef }: AdvancedChartProps) {
  const [hoverEbit, setHoverEbit] = useState<number | null>(null)
  const ee = computeEbitEps(model.ebitEps)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 74
  const padR = 40
  const padT = headH + 24
  const padB = 56
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const mapX = (e: number) => padL + (e / ee.maxEbit) * plotW
  const mapY = (eps: number) => padT + ((ee.maxEps - eps) / Math.max(1e-6, ee.maxEps - ee.minEps)) * plotH
  const zeroY = mapY(0)
  const xTicks = niceTicks(0, ee.maxEbit, 6)
  const yTicks = niceTicks(ee.minEps, ee.maxEps, 5)

  const indX = ee.indifferenceEbit !== null ? mapX(ee.indifferenceEbit) : null
  const indY = ee.indifferenceEps !== null ? mapY(ee.indifferenceEps) : null
  const indInPlot =
    ee.indifferenceEbit !== null &&
    ee.indifferenceEbit >= 0 &&
    ee.indifferenceEbit <= ee.maxEbit &&
    indX !== null &&
    indY !== null

  const expX = mapX(Math.min(ee.maxEbit, Math.max(0, model.ebitEps.expectedEbit)))
  const expDebtY = mapY(ee.expectedEpsDebt)
  const expEqY = mapY(ee.expectedEpsEquity)

  const handleMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const pt = getSvgMouseCoords(event, W, H)
    if (!pt || pt.x < padL || pt.x > padL + plotW || pt.y < padT || pt.y > padT + plotH) {
      setHoverEbit(null)
      return
    }
    const ebit = ((pt.x - padL) / plotW) * ee.maxEbit
    setHoverEbit(Math.max(0, Math.min(ee.maxEbit, ebit)))
  }

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="EBIT-EPS 资本结构无差别点分析图"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverEbit(null)}
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "EBIT–EPS 资本结构无差别点分析"}
        subtitle={
          ee.indifferenceEbit !== null && ee.indifferenceEps !== null
            ? `无差别点 EBIT* = ${formatMoney(ee.indifferenceEbit, model.unit)} · EPS* = ${ee.indifferenceEps.toFixed(2)} · 债权 DFL = ${formatMultiple(ee.dflDebt)} vs 股权 DFL = ${formatMultiple(ee.dflEquity)}`
            : "两方案股本规模相同，不存在交点"
        }
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 最优融资区间阴影 */}
      {indInPlot && indX !== null && (
        <>
          <rect x={padL} y={padT} width={Math.max(0, indX - padL)} height={plotH} fill={palette.primarySoft} opacity={0.45} />
          <rect x={indX} y={padT} width={Math.max(0, padL + plotW - indX)} height={plotH} fill={palette.positiveSoft} opacity={0.45} />
          <text x={(padL + indX) / 2} y={padT + 16} textAnchor="middle" fontSize={10} fontWeight={600} fill={palette.primary}>
            股权融资占优区
          </text>
          <text x={(indX + padL + plotW) / 2} y={padT + 16} textAnchor="middle" fontSize={10} fontWeight={600} fill={palette.positive}>
            债权融资占优区（财务杠杆放大）
          </text>
        </>
      )}

      {/* 网格 */}
      {yTicks.map((t) => {
        const y = mapY(t)
        if (y < padT - 2 || y > padT + plotH + 2) return null
        return (
          <g key={`ey-${t}`}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke={t === 0 ? palette.ink : palette.grid}
              strokeDasharray={t === 0 ? undefined : "3 3"}
              opacity={t === 0 ? 0.6 : 0.85}
            />
            <text x={padL - 10} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {t.toFixed(1)}
            </text>
          </g>
        )
      })}
      {xTicks.map((xVal) => {
        const x = mapX(xVal)
        return (
          <g key={`ex-${xVal}`}>
            <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke={palette.grid} strokeOpacity={0.55} />
            <text x={x} y={padT + plotH + 18} textAnchor="middle" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(xVal, model.unit, true)}
            </text>
          </g>
        )
      })}

      {/* 两条融资直线 */}
      <line
        x1={mapX(0)}
        y1={mapY(ee.evalEquityEps(0))}
        x2={mapX(ee.maxEbit)}
        y2={mapY(ee.evalEquityEps(ee.maxEbit))}
        stroke={palette.primary}
        strokeWidth={2.4}
      />
      <line
        x1={mapX(0)}
        y1={mapY(ee.evalDebtEps(0))}
        x2={mapX(ee.maxEbit)}
        y2={mapY(ee.evalDebtEps(ee.maxEbit))}
        stroke={palette.positive}
        strokeWidth={2.5}
      />

      {/* 无差别交点 */}
      {indInPlot && indX !== null && indY !== null && ee.indifferenceEbit !== null && ee.indifferenceEps !== null && (
        <g>
          <line x1={indX} y1={indY} x2={indX} y2={padT + plotH} stroke={palette.total} strokeDasharray="4 3" strokeWidth={1.3} />
          <line x1={padL} y1={indY} x2={indX} y2={indY} stroke={palette.total} strokeDasharray="4 3" strokeWidth={1.3} />
          <circle cx={indX} cy={indY} r={5.5} fill="#ffffff" stroke={palette.total} strokeWidth={2.4} />
          <rect x={Math.max(padL + 4, indX - 74)} y={Math.max(padT + 24, indY - 38)} width={148} height={26} rx={5} fill={palette.total} />
          <text x={Math.max(padL + 78, indX)} y={Math.max(padT + 41, indY - 21)} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff">
            EBIT* {formatMoney(ee.indifferenceEbit, model.unit, true)} · EPS* {ee.indifferenceEps.toFixed(2)}
          </text>
        </g>
      )}

      {/* 预期 EBIT 垂直探针 */}
      <g>
        <line x1={expX} y1={padT + 22} x2={expX} y2={padT + plotH} stroke={palette.accent} strokeWidth={1.5} strokeDasharray="3 3" />
        <circle cx={expX} cy={expDebtY} r={4.5} fill={palette.positive} stroke="#ffffff" strokeWidth={1.5} />
        <circle cx={expX} cy={expEqY} r={4.5} fill={palette.primary} stroke="#ffffff" strokeWidth={1.5} />
        <text x={Math.min(W - padR - 4, expX + 7)} y={Math.min(expDebtY, expEqY) - 6} fontSize={10} fontWeight={700} fill={palette.accent}>
          预期 EBIT ({formatMoney(model.ebitEps.expectedEbit, model.unit, true)})
        </text>
      </g>

      {/* 交互悬停十字准星 */}
      {hoverEbit !== null && (
        <g>
          <line x1={mapX(hoverEbit)} y1={padT} x2={mapX(hoverEbit)} y2={padT + plotH} stroke={palette.ink} strokeOpacity={0.35} strokeDasharray="2 2" />
          <circle cx={mapX(hoverEbit)} cy={mapY(ee.evalDebtEps(hoverEbit))} r={4} fill={palette.positive} />
          <circle cx={mapX(hoverEbit)} cy={mapY(ee.evalEquityEps(hoverEbit))} r={4} fill={palette.primary} />
          <SvgTooltipBox
            x={mapX(hoverEbit)}
            y={(mapY(ee.evalDebtEps(hoverEbit)) + mapY(ee.evalEquityEps(hoverEbit))) / 2}
            chartWidth={W}
            minY={padT + 6}
            palette={palette}
            lines={[
              { text: `EBIT = ${formatMoney(hoverEbit, model.unit)}`, bold: true },
              { text: `${model.ebitEps.debtPlan.label}: EPS ${ee.evalDebtEps(hoverEbit).toFixed(2)}`, color: palette.positive },
              { text: `${model.ebitEps.equityPlan.label}: EPS ${ee.evalEquityEps(hoverEbit).toFixed(2)}`, color: palette.primary }
            ]}
          />
        </g>
      )}

      {/* 坐标轴与图例 */}
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.2} />
      <line x1={padL} y1={zeroY >= padT && zeroY <= padT + plotH ? zeroY : padT + plotH} x2={W - padR} y2={zeroY >= padT && zeroY <= padT + plotH ? zeroY : padT + plotH} stroke={palette.ink} strokeWidth={1.1} opacity={0.65} />
      <text x={padL + plotW / 2} y={H - 12} textAnchor="middle" fontSize={10.5} fill={palette.muted}>
        息税前利润 EBIT（{model.unit}） · 企业所得税率 {model.ebitEps.taxRatePct}%
      </text>
      <g transform={`translate(${W - 270}, ${headH + 15})`} fontSize={10.5} fill={palette.muted}>
        <line x1={0} y1={-3} x2={16} y2={-3} stroke={palette.positive} strokeWidth={2.5} />
        <text x={20} y={1}>{truncateLabel(model.ebitEps.debtPlan.label, 8)}</text>
        <line x1={122} y1={-3} x2={138} y2={-3} stroke={palette.primary} strokeWidth={2.4} />
        <text x={142} y={1}>{truncateLabel(model.ebitEps.equityPlan.label, 8)}</text>
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 9. 期权到期损益与 Black-Scholes-Merton 实时现值图
// ---------------------------------------------------------------------------

export function OptionPayoffChartSvg({ model, palette, svgRef }: AdvancedChartProps) {
  const [hoverSpot, setHoverSpot] = useState<number | null>(null)
  const op = computeOptionStrategy(model.options)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 72
  const padR = 36
  const padT = headH + 24
  const padB = 56
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const allY = op.curve.flatMap((c) => (model.options.showBsmCurve ? [c.expiryPnl, c.bsmPnl] : [c.expiryPnl]))
  const minY = Math.min(-2, ...allY) * 1.18
  const maxY = Math.max(2, ...allY) * 1.18
  const mapX = (s: number) => padL + ((s - op.spotMin) / Math.max(1e-6, op.spotMax - op.spotMin)) * plotW
  const mapY = (v: number) => padT + ((maxY - v) / Math.max(1e-6, maxY - minY)) * plotH
  const zeroY = mapY(0)

  const expiryPath = op.curve.map((p, i) => `${i === 0 ? "M" : "L"} ${mapX(p.spot)} ${mapY(p.expiryPnl)}`).join(" ")
  const bsmPath = op.curve.map((p, i) => `${i === 0 ? "M" : "L"} ${mapX(p.spot)} ${mapY(p.bsmPnl)}`).join(" ")

  // 正负区域路径
  const posArea =
    `M ${mapX(op.curve[0]?.spot ?? op.spotMin)} ${zeroY} ` +
    op.curve.map((p) => `L ${mapX(p.spot)} ${mapY(Math.max(0, p.expiryPnl))}`).join(" ") +
    ` L ${mapX(op.curve[op.curve.length - 1]?.spot ?? op.spotMax)} ${zeroY} Z`

  const negArea =
    `M ${mapX(op.curve[0]?.spot ?? op.spotMin)} ${zeroY} ` +
    op.curve.map((p) => `L ${mapX(p.spot)} ${mapY(Math.min(0, p.expiryPnl))}`).join(" ") +
    ` L ${mapX(op.curve[op.curve.length - 1]?.spot ?? op.spotMax)} ${zeroY} Z`

  const spotX = mapX(Math.min(op.spotMax, Math.max(op.spotMin, model.options.spotPrice)))

  const handleMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const pt = getSvgMouseCoords(event, W, H)
    if (!pt || pt.x < padL || pt.x > padL + plotW || pt.y < padT || pt.y > padT + plotH) {
      setHoverSpot(null)
      return
    }
    const spot = op.spotMin + ((pt.x - padL) / plotW) * (op.spotMax - op.spotMin)
    setHoverSpot(Math.max(op.spotMin, Math.min(op.spotMax, spot)))
  }

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="期权组合到期损益与 BSM 曲线图"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverSpot(null)}
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "多腿期权到期损益与 Black-Scholes-Merton 定价"}
        subtitle={`现价 S=${model.options.spotPrice} · 波动率 σ=${model.options.volatilityPct}% · 剩余 ${model.options.daysToExpiry} 天 · Δ=${op.greeks.delta.toFixed(2)} Γ=${op.greeks.gamma.toFixed(3)} Θ=${op.greeks.thetaPerDay.toFixed(2)}/日`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 网格 */}
      {niceTicks(minY, maxY, 5).map((t) => {
        const y = mapY(t)
        if (y < padT - 2 || y > padT + plotH + 2) return null
        return (
          <g key={`oy-${t}`}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke={t === 0 ? palette.ink : palette.grid}
              strokeWidth={t === 0 ? 1.3 : 1}
              strokeDasharray={t === 0 ? undefined : "3 3"}
              opacity={t === 0 ? 0.65 : 0.85}
            />
            <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {t >= 0 ? `+${t.toFixed(1)}` : t.toFixed(1)}
            </text>
          </g>
        )
      })}
      {niceTicks(op.spotMin, op.spotMax, 6).map((s) => {
        const x = mapX(s)
        return (
          <g key={`ox-${s}`}>
            <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke={palette.grid} strokeOpacity={0.5} />
            <text x={x} y={padT + plotH + 18} textAnchor="middle" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {s}
            </text>
          </g>
        )
      })}

      {/* 盈亏填充 */}
      <path d={posArea} fill={palette.positiveSoft} />
      <path d={negArea} fill={palette.negativeSoft} />

      {/* 标的现价竖线 */}
      <line x1={spotX} y1={padT} x2={spotX} y2={padT + plotH} stroke={palette.neutral} strokeDasharray="4 3" strokeWidth={1.3} />
      <text x={spotX + 5} y={padT + 14} fontSize={10} fontWeight={600} fill={palette.neutral}>
        现价 S={model.options.spotPrice}
      </text>

      {/* BSM 未到期平滑曲线 */}
      {model.options.showBsmCurve && (
        <path d={bsmPath} fill="none" stroke={palette.accent} strokeWidth={2.2} strokeDasharray="6 4" />
      )}

      {/* 到期日折线 */}
      <path d={expiryPath} fill="none" stroke={palette.primary} strokeWidth={2.6} />

      {/* 盈亏平衡点菱形标记 */}
      {op.breakevens
        .filter((b) => b >= op.spotMin && b <= op.spotMax)
        .map((be) => {
          const bx = mapX(be)
          return (
            <g key={`be-${be}`}>
              <polygon points={`${bx},${zeroY - 6} ${bx + 6},${zeroY} ${bx},${zeroY + 6} ${bx - 6},${zeroY}`} fill={palette.total} stroke="#ffffff" strokeWidth={1.5} />
              <text x={bx} y={zeroY - 10} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={palette.total}>
                BE {be.toFixed(1)}
              </text>
            </g>
          )
        })}

      {/* 交互悬停十字准星 */}
      {hoverSpot !== null && (
        <g>
          <line x1={mapX(hoverSpot)} y1={padT} x2={mapX(hoverSpot)} y2={padT + plotH} stroke={palette.ink} strokeOpacity={0.35} strokeDasharray="2 2" />
          <circle cx={mapX(hoverSpot)} cy={mapY(op.evalExpiryPnl(hoverSpot))} r={4.5} fill={palette.primary} stroke="#ffffff" strokeWidth={1.5} />
          {model.options.showBsmCurve && (
            <circle cx={mapX(hoverSpot)} cy={mapY(op.evalBsmPnl(hoverSpot))} r={4} fill={palette.accent} />
          )}
          <SvgTooltipBox
            x={mapX(hoverSpot)}
            y={mapY(op.evalExpiryPnl(hoverSpot))}
            chartWidth={W}
            minY={padT + 6}
            palette={palette}
            lines={[
              { text: `标的价格 S = ${hoverSpot.toFixed(1)}`, bold: true },
              {
                text: `到期损益: ${op.evalExpiryPnl(hoverSpot) >= 0 ? "+" : ""}${op.evalExpiryPnl(hoverSpot).toFixed(2)}`,
                color: op.evalExpiryPnl(hoverSpot) >= 0 ? palette.positive : palette.negative
              },
              ...(model.options.showBsmCurve
                ? [
                    {
                      text: `BSM 现值损益: ${op.evalBsmPnl(hoverSpot) >= 0 ? "+" : ""}${op.evalBsmPnl(hoverSpot).toFixed(2)}`,
                      color: palette.accent
                    }
                  ]
                : [])
            ]}
          />
        </g>
      )}

      {/* 坐标轴与图例 */}
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.2} />
      <text x={padL + plotW / 2} y={H - 12} textAnchor="middle" fontSize={10.5} fill={palette.muted}>
        到期日标的资产价格 S_T
      </text>
      <g transform={`translate(${W - 260}, ${headH + 15})`} fontSize={10.5} fill={palette.muted}>
        <line x1={0} y1={-3} x2={16} y2={-3} stroke={palette.primary} strokeWidth={2.5} />
        <text x={20} y={1}>到期损益</text>
        <line x1={84} y1={-3} x2={100} y2={-3} stroke={palette.accent} strokeWidth={2.2} strokeDasharray="5 3" />
        <text x={104} y={1}>BSM 现值</text>
        <rect x={168} y={-8} width={10} height={10} rx={2} fill={palette.positiveSoft} stroke={palette.positive} />
        <text x={182} y={1}>盈利区</text>
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 10. Marimekko 二维变宽 100% 堆叠图（MBB / think-cell 招牌）
// ---------------------------------------------------------------------------

export function MarimekkoChartSvg({ model, palette, svgRef }: AdvancedChartProps) {
  const [hoverCell, setHoverCell] = useState<{ col: string; seg: string; amount: number; colShare: number; totalShare: number; cx: number; cy: number } | null>(null)
  const mk = computeMarimekko(model.marimekko)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 56
  const padR = 32
  const padT = headH + 46
  const padB = 56
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const colGap = 4

  const segColors = [palette.primary, palette.positive, palette.accent, palette.neutral, palette.negative, palette.total]
  const colorOfLabel = (label: string) => {
    const idx = mk.segmentLabels.indexOf(label)
    return segColors[Math.max(0, idx) % segColors.length]
  }

  return (
    <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Marimekko 变宽市场与盈利结构图">
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "Marimekko 二维变宽结构图"}
        subtitle={`总规模 ${formatMoney(mk.grandTotal, model.unit)} · 宽度 = 业务规模占比 · 高度 = 内部结构占比（矩形面积 = 全局贡献）`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* Y 轴百分比刻度 */}
      {[0, 0.25, 0.5, 0.75, 1].map((p) => {
        const y = padT + (1 - p) * plotH
        return (
          <g key={p}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={palette.grid} strokeDasharray="3 3" />
            <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {Math.round(p * 100)}%
            </text>
          </g>
        )
      })}

      {/* 变宽堆叠列 */}
      {mk.columns.map((col, ci) => {
        const totalGaps = Math.max(0, mk.columns.length - 1) * colGap
        const usableW = Math.max(40, plotW - totalGaps)
        const x = padL + col.x0Share * usableW + ci * colGap
        const w = Math.max(8, col.widthShare * usableW)

        return (
          <g key={col.id}>
            {/* 列顶部总额与宽度份额 */}
            <text x={x + w / 2} y={padT - 19} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={palette.ink}>
              {w >= 54 ? formatMoney(col.total, model.unit, true) : ""}
            </text>
            <text x={x + w / 2} y={padT - 6} textAnchor="middle" fontSize={9.5} fill={palette.muted}>
              {w >= 38 ? formatPct(col.widthShare, 0) : ""}
            </text>

            {/* 内部 100% 堆叠块（自底向上） */}
            {col.segments.map((seg) => {
              const yBottom = padT + (1 - seg.y0Share) * plotH
              const yTop = padT + (1 - seg.y1Share) * plotH
              const h = Math.max(2, yBottom - yTop)
              const fill = colorOfLabel(seg.label)
              const isHover = hoverCell?.col === col.label && hoverCell?.seg === seg.label
              return (
                <g
                  key={seg.id}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() =>
                    setHoverCell({
                      col: col.label,
                      seg: seg.label,
                      amount: seg.amount,
                      colShare: seg.colShare,
                      totalShare: seg.totalShare,
                      cx: x + w / 2,
                      cy: yTop + h / 2
                    })
                  }
                  onMouseLeave={() => setHoverCell(null)}
                >
                  <rect
                    x={x}
                    y={yTop}
                    width={w}
                    height={h}
                    fill={fill}
                    fillOpacity={hoverCell && !isHover ? 0.65 : 0.9}
                    stroke="#ffffff"
                    strokeWidth={1.4}
                  />
                  {w >= 58 && h >= 26 && (
                    <text x={x + w / 2} y={yTop + h / 2 + 4} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#ffffff">
                      {`${formatPct(seg.colShare, 0)}`}
                    </text>
                  )}
                </g>
              )
            })}

            {/* 底部板块名 */}
            <text x={x + w / 2} y={padT + plotH + 18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={palette.ink}>
              {w >= 46 ? truncateLabel(col.label, 8) : truncateLabel(col.label, 4)}
            </text>
          </g>
        )
      })}

      {/* 细分图例 */}
      <g transform={`translate(${padL}, ${headH + 16})`} fontSize={10.5} fill={palette.muted}>
        {mk.segmentLabels.slice(0, 6).map((label, i) => (
          <g key={label} transform={`translate(${i * 116}, 0)`}>
            <rect x={0} y={-8} width={10} height={10} rx={2} fill={colorOfLabel(label)} />
            <text x={14} y={1}>{truncateLabel(label, 8)}</text>
          </g>
        ))}
      </g>

      {/* 悬停 Tooltip */}
      {hoverCell && (
        <SvgTooltipBox
          x={hoverCell.cx}
          y={hoverCell.cy}
          chartWidth={W}
          minY={padT}
          palette={palette}
          lines={[
            { text: `${hoverCell.col} · ${hoverCell.seg}`, bold: true },
            { text: `金额: ${formatMoney(hoverCell.amount, model.unit)}` },
            { text: `板块内占比: ${formatPct(hoverCell.colShare)} · 全局占比: ${formatPct(hoverCell.totalShare)}`, color: palette.primary }
          ]}
        />
      )}
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 11. 多期 PY/AC/PL/FC 情景趋势（自动 CAGR 箭头）与利润偏差桥
// ---------------------------------------------------------------------------

export function TrendBridgeChartSvg({ model, palette, svgRef, highlightedId, onSelectItem }: AdvancedChartProps) {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const tr = computeTrend(model.trend)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 74
  const padR = 36
  const padT = headH + 44
  const padB = 64
  const plotW = W - padL - padR
  const plotH = H - padT - padB
  const active = hoverId ?? highlightedId ?? null

  if (model.trend.mode === "bridge") {
    const data = tr.bridge
    const yMin = Math.min(0, data.minY * 1.12)
    const yMax = Math.max(10, data.maxY * 1.18)
    const mapY = (v: number) => padT + ((yMax - v) / Math.max(1e-6, yMax - yMin)) * plotH
    const n = Math.max(1, data.bars.length)
    const slotW = plotW / n
    const barW = Math.min(64, Math.max(24, slotW * 0.56))
    const diff = data.finalValue - data.startValue

    return (
      <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="利润偏差归因桥">
        <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
        <IbcsDefs palette={palette} />
        <ChartHeader
          title={model.title || "预算 → 实际利润偏差归因桥（Variance Bridge）"}
          subtitle={`基期/预算 ${formatMoney(data.startValue, model.unit)} → 实际 ${formatMoney(data.finalValue, model.unit)} · 净变动 ${diff >= 0 ? "+" : ""}${formatMoney(diff, model.unit)}`}
          actionTitle={actionText}
          showActionTitle={model.showActionTitle ?? true}
          palette={palette}
          width={W}
        />

        {niceTicks(yMin, yMax, 5).map((t) => {
          const y = mapY(t)
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={t === 0 ? palette.ink : palette.grid} strokeDasharray={t === 0 ? undefined : "3 3"} />
              <text x={padL - 10} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
                {formatMoney(t, model.unit, true)}
              </text>
            </g>
          )
        })}

        {data.bars.slice(0, -1).map((bar, i) => {
          const x1 = padL + i * slotW + (slotW + barW) / 2
          const x2 = padL + (i + 1) * slotW + (slotW - barW) / 2
          const y = mapY(bar.runningAfter)
          return <line key={`bc-${bar.id}`} x1={x1} y1={y} x2={x2} y2={y} stroke={palette.neutral} strokeDasharray="3 3" opacity={0.7} />
        })}

        {data.bars.map((bar, i) => {
          const cx = padL + i * slotW + slotW / 2
          const topY = Math.min(mapY(bar.y0), mapY(bar.y1))
          const botY = Math.max(mapY(bar.y0), mapY(bar.y1))
          const h = Math.max(3, botY - topY)
          const isStart = bar.kind === "start"
          const isEnd = bar.kind === "total"
          const fill = isStart ? "#ffffff" : isEnd ? palette.total : bar.displayValue >= 0 ? palette.positive : palette.negative
          const stroke = isStart ? palette.ink : active === bar.id ? palette.ink : "none"
          const valText =
            bar.kind === "delta"
              ? `${bar.displayValue >= 0 ? "+" : ""}${formatMoney(bar.displayValue, model.unit, true)}`
              : formatMoney(bar.displayValue, model.unit, true)
          return (
            <g
              key={bar.id}
              style={{ cursor: "pointer" }}
              onMouseEnter={() => setHoverId(bar.id)}
              onMouseLeave={() => setHoverId(null)}
              onClick={() => onSelectItem?.(bar.id)}
            >
              <rect x={cx - barW / 2} y={topY} width={barW} height={h} rx={3} fill={fill} stroke={stroke} strokeWidth={isStart ? 1.8 : 1.4} />
              <text x={cx} y={topY - 7} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={isStart || isEnd ? palette.ink : fill}>
                {valText}
              </text>
              <text x={cx} y={padT + plotH + 20} textAnchor="middle" fontSize={10.5} fontWeight={isStart || isEnd ? 700 : 500} fill={palette.ink}>
                {truncateLabel(bar.label, 8)}
              </text>
            </g>
          )
        })}

        {/* 顶部 think-cell 总差值箭头 */}
        {data.bars.length >= 2 && (() => {
          const x0 = padL + slotW / 2
          const x1 = padL + (data.bars.length - 1) * slotW + slotW / 2
          const yArrow = padT - 14
          return (
            <g>
              <path
                d={`M ${x0} ${Math.min(mapY(data.startValue) - 22, yArrow + 14)} L ${x0} ${yArrow} L ${x1} ${yArrow} L ${x1} ${Math.min(mapY(data.finalValue) - 22, yArrow + 14)}`}
                fill="none"
                stroke={palette.total}
                strokeWidth={1.4}
                markerEnd="url(#fin-arrow-head)"
              />
              <rect x={(x0 + x1) / 2 - 58} y={yArrow - 11} width={116} height={20} rx={10} fill="#ffffff" stroke={palette.total} strokeWidth={1.2} />
              <text x={(x0 + x1) / 2} y={yArrow + 2.5} textAnchor="middle" fontSize={10} fontWeight={700} fill={diff >= 0 ? palette.positive : palette.negative}>
                {`Δ ${diff >= 0 ? "+" : ""}${formatMoney(diff, model.unit, true)} (${formatSignedPct(data.startValue ? diff / Math.abs(data.startValue) : null)})`}
              </text>
            </g>
          )
        })()}
      </svg>
    )
  }

  // 模式 A：多期 PY / AC / PL / FC 情景趋势 + 自动 CAGR 箭头
  const yMin = Math.min(0, tr.minVal * 1.1)
  const yMax = Math.max(10, tr.maxVal * 1.2)
  const mapY = (v: number) => padT + ((yMax - v) / Math.max(1e-6, yMax - yMin)) * plotH
  const zeroY = mapY(0)
  const n = Math.max(1, tr.points.length)
  const slotW = plotW / n
  const barW = Math.min(62, Math.max(24, slotW * 0.52))

  const firstPt = tr.points[0]
  const lastPt = tr.points[tr.points.length - 1]

  return (
    <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="多期情景趋势与 CAGR 增长图">
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || `${model.trend.metricLabel} 多期情景趋势与复合增长率`}
        subtitle={`CAGR = ${formatPct(tr.cagr)} · 累计增长 ${formatSignedPct(tr.totalGrowthPct)} · IBCS 情景编码：PY 历史 / AC 实际 / PL 预算 / FC 预测`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {niceTicks(yMin, yMax, 5).map((t) => {
        const y = mapY(t)
        return (
          <g key={t}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={t === 0 ? palette.ink : palette.grid} strokeDasharray={t === 0 ? undefined : "3 3"} />
            <text x={padL - 10} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(t, model.unit, true)}
            </text>
          </g>
        )
      })}

      {/* 柱体（IBCS 情景编码） */}
      {tr.points.map((pt, i) => {
        const cx = padL + i * slotW + slotW / 2
        const yVal = mapY(pt.value)
        const top = Math.min(zeroY, yVal)
        const h = Math.max(3, Math.abs(yVal - zeroY))
        const fill =
          pt.scenario === "PY"
            ? "#cbd5e1"
            : pt.scenario === "PL"
              ? "#ffffff"
              : pt.scenario === "FC"
                ? "url(#fin-hatch-fc)"
                : palette.primary
        const stroke =
          pt.scenario === "PL" || pt.scenario === "FC"
            ? palette.primary
            : active === pt.id
              ? palette.ink
              : "none"

        return (
          <g
            key={pt.id}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverId(pt.id)}
            onMouseLeave={() => setHoverId(null)}
            onClick={() => onSelectItem?.(pt.id)}
          >
            <rect x={cx - barW / 2} y={top} width={barW} height={h} rx={2.5} fill={fill} stroke={stroke} strokeWidth={pt.scenario === "PL" || pt.scenario === "FC" ? 1.6 : 1.2} />
            <text x={cx} y={top - 7} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={palette.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(pt.value, model.unit, true)}
            </text>
            {pt.yoyPct !== null && (
              <text x={cx} y={top - 20} textAnchor="middle" fontSize={9.5} fontWeight={600} fill={pt.yoyPct >= 0 ? palette.positive : palette.negative}>
                {formatSignedPct(pt.yoyPct, 0)}
              </text>
            )}
            <text x={cx} y={padT + plotH + 18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={palette.ink}>
              {truncateLabel(pt.label, 8)}
            </text>
            <text x={cx} y={padT + plotH + 32} textAnchor="middle" fontSize={9} fill={palette.muted}>
              {pt.scenario}
            </text>
          </g>
        )
      })}

      {/* think-cell 风格顶部 CAGR 箭头 */}
      {firstPt && lastPt && tr.points.length >= 2 && tr.cagr !== null && (() => {
        const x0 = padL + slotW / 2
        const x1 = padL + (tr.points.length - 1) * slotW + slotW / 2
        const y0 = Math.max(padT + 4, mapY(firstPt.value) - 30)
        const y1 = Math.max(padT + 4, mapY(lastPt.value) - 30)
        const topArc = padT - 18
        return (
          <g>
            <path
              d={`M ${x0} ${y0} L ${x0} ${topArc} L ${x1} ${topArc} L ${x1} ${y1}`}
              fill="none"
              stroke={palette.total}
              strokeWidth={1.5}
              markerEnd="url(#fin-arrow-head)"
            />
            <rect x={(x0 + x1) / 2 - 58} y={topArc - 11} width={116} height={21} rx={10.5} fill="#ffffff" stroke={palette.total} strokeWidth={1.3} />
            <text x={(x0 + x1) / 2} y={topArc + 3} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={tr.cagr >= 0 ? palette.positive : palette.negative}>
              {`CAGR ${formatSignedPct(tr.cagr, 1)}`}
            </text>
          </g>
        )
      })()}

      {/* IBCS 情景图例 */}
      <g transform={`translate(${W - 296}, ${headH + 13})`} fontSize={10} fill={palette.muted}>
        <rect x={0} y={-8} width={10} height={10} rx={2} fill="#cbd5e1" />
        <text x={14} y={1}>PY 历史</text>
        <rect x={68} y={-8} width={10} height={10} rx={2} fill={palette.primary} />
        <text x={82} y={1}>AC 实际</text>
        <rect x={136} y={-8} width={10} height={10} rx={2} fill="#ffffff" stroke={palette.primary} strokeWidth={1.4} />
        <text x={150} y={1}>PL 预算</text>
        <rect x={204} y={-8} width={10} height={10} rx={2} fill="url(#fin-hatch-fc)" stroke={palette.primary} strokeWidth={1.2} />
        <text x={218} y={1}>FC 预测</text>
      </g>
    </svg>
  )
}
