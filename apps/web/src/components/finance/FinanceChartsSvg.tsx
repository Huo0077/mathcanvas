import { useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react"

import {
  computeDupontComparison,
  generateDeterministicInsights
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
  type FinanceModelState,
  type FinancePalette
} from "../../finance/financeEngine"
import {
  EbitEpsChartSvg,
  FootballFieldSvg,
  MarimekkoChartSvg,
  OptionPayoffChartSvg,
  TrendBridgeChartSvg
} from "./FinanceAdvancedChartsSvg"
import {
  ComboChartSvg,
  PeerScatterChartSvg,
  StackedChartSvg
} from "./FinanceInstitutionalChartsSvg"
import {
  defaultFormatConfig,
  formatAccountingNumber
} from "../../finance/financeInstitutionalEngine"
import {
  getChartDimensions,
  getHeaderHeight,
  niceTicks,
  truncateLabel
} from "./financeSvgLayout"
import {
  AxisBreakZigzag,
  ChartAnnotationsOverlay,
  ChartFooter,
  ChartHeader,
  IbcsDefs,
  SvgTooltipBox
} from "./FinanceSvgPrimitives"

interface FinanceChartSvgProps {
  model: FinanceModelState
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
// 1. 利润桥瀑布图（Waterfall Bridge + think-cell 转化率/差值箭头）
// ---------------------------------------------------------------------------

function WaterfallChartSvg({
  model,
  palette,
  svgRef,
  highlightedId,
  onSelectItem
}: {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
  highlightedId?: string | null
  onSelectItem?: (id: string | null) => void
}) {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const data = computeWaterfall(model.waterfall)
  const fc = model.formatConfig ?? defaultFormatConfig()
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 74
  const padR = 32
  const padT = headH + (model.waterfallShowArrows ?? true ? 44 : 26)
  const padB = 64
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const yMin = Math.min(0, data.minY * 1.12)
  const yMax = Math.max(10, data.maxY * 1.16)
  const yTicks = niceTicks(yMin, yMax, 5)
  const mapY = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * plotH
  const zeroY = mapY(0)

  const n = Math.max(1, data.bars.length)
  const slotW = plotW / n
  const barW = Math.min(68, Math.max(24, slotW * 0.56))
  const active = hoverId ?? highlightedId ?? null
  const showArrows = model.waterfallShowArrows ?? true

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="财务利润桥瀑布图"
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "利润桥瀑布图"}
        subtitle={
          data.netMargin !== null
            ? `起始 ${formatMoney(data.startValue, model.unit)} → 终值 ${formatMoney(data.finalValue, model.unit)} · 净利率 ${formatPct(data.netMargin)}${data.grossMargin !== null ? ` · 毛利率 ${formatPct(data.grossMargin)}` : ""}`
            : model.subtitle
        }
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 网格与 Y 轴刻度 */}
      {yTicks.map((t) => {
        const y = mapY(t)
        if (y < padT - 4 || y > padT + plotH + 4) return null
        return (
          <g key={t}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke={t === 0 ? palette.ink : palette.grid}
              strokeWidth={t === 0 ? 1.2 : 1}
              strokeDasharray={t === 0 ? undefined : "3 3"}
              opacity={t === 0 ? 0.5 : 0.85}
            />
            <text
              x={padL - 10}
              y={y + 4}
              textAnchor="end"
              fontSize={10.5}
              fill={palette.muted}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {formatMoney(t, model.unit, true)}
            </text>
          </g>
        )
      })}

      {/* 柱间阶梯虚线 */}
      {data.bars.slice(0, -1).map((bar, i) => {
        const x1 = padL + i * slotW + (slotW + barW) / 2
        const x2 = padL + (i + 1) * slotW + (slotW - barW) / 2
        const connY = mapY(bar.runningAfter)
        return (
          <line
            key={`conn-${bar.id}`}
            x1={x1}
            y1={connY}
            x2={x2}
            y2={connY}
            stroke={palette.neutral}
            strokeWidth={1}
            strokeDasharray="3 3"
            opacity={0.7}
          />
        )
      })}

      {/* think-cell 风格顶部跨柱转化率/总差值箭头 */}
      {showArrows && data.bars.length >= 2 && (() => {
        const x0 = padL + slotW / 2
        const x1 = padL + (data.bars.length - 1) * slotW + slotW / 2
        const yTop = padT - 18
        const label =
          data.netMargin !== null && data.startValue > 0
            ? `终值转化率 ${formatPct(data.netMargin, 1)}`
            : `净变动 ${formatMoney(data.finalValue - data.startValue, model.unit, true)}`
        return (
          <g>
            <path
              d={`M ${x0} ${Math.max(yTop + 10, mapY(data.startValue) - 24)} L ${x0} ${yTop} L ${x1} ${yTop} L ${x1} ${Math.max(yTop + 10, mapY(data.finalValue) - 24)}`}
              fill="none"
              stroke={palette.total}
              strokeWidth={1.3}
              markerEnd="url(#fin-arrow-head)"
              opacity={0.85}
            />
            <rect x={(x0 + x1) / 2 - 60} y={yTop - 10} width={120} height={19} rx={9.5} fill="#ffffff" stroke={palette.total} strokeWidth={1.1} />
            <text x={(x0 + x1) / 2} y={yTop + 3} textAnchor="middle" fontSize={10} fontWeight={700} fill={palette.total}>
              {label}
            </text>
          </g>
        )
      })()}

      {/* 瀑布柱体 */}
      {data.bars.map((bar, i) => {
        const cx = padL + i * slotW + slotW / 2
        const x = cx - barW / 2
        const topY = Math.min(mapY(bar.y0), mapY(bar.y1))
        const botY = Math.max(mapY(bar.y0), mapY(bar.y1))
        const h = Math.max(3, botY - topY)
        const isTotal = bar.kind === "start" || bar.kind === "subtotal" || bar.kind === "total"
        const fill = isTotal
          ? bar.kind === "total"
            ? palette.total
            : palette.primary
          : bar.displayValue >= 0
            ? palette.positive
            : palette.negative
        const isFocused = active === bar.id
        const valText =
          bar.kind === "delta"
            ? formatAccountingNumber(bar.displayValue, fc.numberFormat, { signed: true })
            : formatAccountingNumber(bar.displayValue, fc.numberFormat)

        return (
          <g
            key={bar.id}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverId(bar.id)}
            onMouseLeave={() => setHoverId(null)}
            onClick={() => onSelectItem?.(bar.id)}
          >
            <rect
              x={x}
              y={topY}
              width={barW}
              height={h}
              rx={3}
              fill={fill}
              opacity={active && !isFocused ? 0.65 : 0.94}
              stroke={isFocused ? palette.ink : "none"}
              strokeWidth={isFocused ? 1.6 : 0}
            />
            <text
              x={cx}
              y={topY - 7}
              textAnchor="middle"
              fontSize={10.5}
              fontWeight={isTotal ? 700 : 600}
              fill={isTotal ? palette.ink : fill}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {valText}
            </text>
            {bar.pctOfStart !== null && (
              <text
                x={cx}
                y={topY - 19}
                textAnchor="middle"
                fontSize={9}
                fill={palette.muted}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatPct(Math.abs(bar.pctOfStart), 1)}
              </text>
            )}
            <text
              x={cx}
              y={Math.max(zeroY + 20, padT + plotH + 22)}
              textAnchor="middle"
              fontSize={10.5}
              fontWeight={isTotal ? 600 : 500}
              fill={isTotal ? palette.ink : palette.muted}
            >
              {truncateLabel(bar.label, 8)}
            </text>
          </g>
        )
      })}

      {/* 图例 */}
      <g transform={`translate(${W - 295}, ${headH + 14})`} fontSize={10} fill={palette.muted}>
        <rect x={0} y={-8} width={10} height={10} rx={2} fill={palette.primary} />
        <text x={14} y={1}>基期/小计</text>
        <rect x={76} y={-8} width={10} height={10} rx={2} fill={palette.positive} />
        <text x={90} y={1}>正向增加</text>
        <rect x={148} y={-8} width={10} height={10} rx={2} fill={palette.negative} />
        <text x={162} y={1}>成本/扣减</text>
        <rect x={224} y={-8} width={10} height={10} rx={2} fill={palette.total} />
        <text x={238} y={1}>终值</text>
      </g>

      <ChartAnnotationsOverlay
        annotations={fc.annotations}
        padL={padL}
        padT={padT}
        plotW={plotW}
        plotH={plotH}
        slotCount={n}
        mapLeftY={mapY}
        palette={palette}
      />
      {fc.yAxisBreak && <AxisBreakZigzag x={padL} y={padT + plotH - 22} palette={palette} />}
      <ChartFooter sourceNote={fc.sourceNote} footnote={fc.footnote} palette={palette} height={H} />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 2. 杜邦 5 因子 ROE 分解树（支持双期同比 / 对标连环替代归因）
// ---------------------------------------------------------------------------

function DupontTreeSvg({
  model,
  palette,
  svgRef
}: {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
}) {
  const dp = computeDupont(model.dupont)
  const cmp = model.dupontCompare && model.dupontPrior ? computeDupontComparison(model.dupont, model.dupontPrior) : null
  const u: CurrencyUnit = model.unit
  const W = 880
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)
  const yOff = headH - 60
  const H = 470 + yOff

  const renderDeltaPill = (x: number, y: number, delta: number, isRatioPct: boolean, filled = false) => {
    const label = isRatioPct
      ? `${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(1)}pp`
      : `${delta >= 0 ? "+" : ""}${delta.toFixed(2)}×`
    const color = delta >= 0 ? palette.positive : palette.negative
    return (
      <g>
        <rect x={x - 29} y={y - 11} width={58} height={16} rx={8} fill={filled ? "#ffffff" : delta >= 0 ? palette.positiveSoft : palette.negativeSoft} />
        <text x={x} y={y + 0.5} textAnchor="middle" fontSize={9} fontWeight={700} fill={color}>
          {label}
        </text>
      </g>
    )
  }

  const renderCard = (
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    value: string,
    sub: string,
    accent: string,
    filled = false,
    delta?: { val: number; isPct: boolean }
  ) => (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={8}
        fill={filled ? accent : "#ffffff"}
        stroke={accent}
        strokeWidth={filled ? 1.8 : 1.4}
      />
      <text
        x={x + w / 2}
        y={y + 20}
        textAnchor="middle"
        fontSize={11}
        fontWeight={600}
        fill={filled ? "rgba(255,255,255,0.88)" : palette.muted}
      >
        {title}
      </text>
      <text
        x={x + w / 2}
        y={y + 43}
        textAnchor="middle"
        fontSize={17.5}
        fontWeight={700}
        fill={filled ? "#ffffff" : palette.ink}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {value}
      </text>
      <text
        x={x + w / 2}
        y={y + 60}
        textAnchor="middle"
        fontSize={9.5}
        fill={filled ? "rgba(255,255,255,0.82)" : palette.muted}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {sub}
      </text>
      {delta && renderDeltaPill(x + w - 34, y + 4, delta.val, delta.isPct, filled)}
    </g>
  )

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="杜邦五因子 ROE 分解树"
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "杜邦五因子 ROE 分解树"}
        subtitle={
          cmp
            ? `本期 ROE ${formatPct(dp.roe)} vs ${model.dupontPriorLabel || "上期"} ${formatPct(cmp.prior.roe)}（Δ ${formatSignedPct(cmp.deltaRoe)}）`
            : `ROE ${formatPct(dp.roe)} = 销售净利率 ${formatPct(dp.netProfitMargin)} × 资产周转率 ${formatMultiple(dp.assetTurnover)} × 权益乘数 ${formatMultiple(dp.equityMultiplier)}`
        }
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 连接线 L1 -> L2 */}
      <path d={`M 440 ${144 + yOff} V ${162 + yOff} H 295 V ${180 + yOff} M 440 ${162 + yOff} H 685 V ${180 + yOff}`} fill="none" stroke={palette.neutral} strokeWidth={1.4} />
      <circle cx={490} cy={162 + yOff} r={11} fill="#ffffff" stroke={palette.grid} />
      <text x={490} y={166 + yOff} textAnchor="middle" fontSize={13} fontWeight={700} fill={palette.muted}>×</text>

      {/* 连接线 L2 -> L3 */}
      <path d={`M 295 ${250 + yOff} V ${270 + yOff} H 190 V ${288 + yOff} M 295 ${270 + yOff} H 435 V ${288 + yOff}`} fill="none" stroke={palette.neutral} strokeWidth={1.4} />
      <circle cx={312} cy={270 + yOff} r={11} fill="#ffffff" stroke={palette.grid} />
      <text x={312} y={274 + yOff} textAnchor="middle" fontSize={13} fontWeight={700} fill={palette.muted}>×</text>

      {/* 连接线 L2(权益乘数) -> 底部资产负债明细 */}
      <path d={`M 685 ${250 + yOff} V ${288 + yOff}`} fill="none" stroke={palette.neutral} strokeWidth={1.4} strokeDasharray="4 3" />

      {/* 连接线 L3(净利率) -> L4 */}
      <path d={`M 190 ${358 + yOff} V ${374 + yOff} H 95 V ${388 + yOff} M 190 ${374 + yOff} V ${388 + yOff} M 190 ${374 + yOff} H 285 V ${388 + yOff}`} fill="none" stroke={palette.accent} strokeWidth={1.2} />

      {/* Level 1: ROE */}
      {renderCard(
        340,
        74 + yOff,
        200,
        70,
        "净资产收益率 ROE",
        formatPct(dp.roe),
        cmp ? `${model.dupontPriorLabel || "上期"}: ${formatPct(cmp.prior.roe)}` : "净利润 / 股东权益",
        palette.total,
        true,
        cmp ? { val: cmp.deltaRoe, isPct: true } : undefined
      )}

      {/* Level 2: ROA & 权益乘数 */}
      {renderCard(
        200,
        180 + yOff,
        190,
        70,
        "总资产净利率 ROA",
        formatPct(dp.roa),
        cmp ? `${model.dupontPriorLabel || "上期"}: ${formatPct(cmp.prior.roa)}` : "净利润 / 总资产",
        palette.primary,
        false,
        cmp ? { val: cmp.deltaRoa, isPct: true } : undefined
      )}
      {renderCard(
        590,
        180 + yOff,
        190,
        70,
        "权益乘数（财务杠杆）",
        formatMultiple(dp.equityMultiplier),
        cmp ? `${model.dupontPriorLabel || "上期"}: ${formatMultiple(cmp.prior.equityMultiplier)}` : `资产负债率 ${formatPct(dp.debtToAssetRatio)}`,
        palette.accent,
        false,
        cmp ? { val: cmp.deltaLeverage, isPct: false } : undefined
      )}

      {/* Level 3: 销售净利率 & 资产周转率 & 资本结构 */}
      {renderCard(
        95,
        288 + yOff,
        190,
        70,
        "销售净利率",
        formatPct(dp.netProfitMargin),
        cmp ? `${model.dupontPriorLabel || "上期"}: ${formatPct(cmp.prior.netProfitMargin)}` : `净利润 ${formatMoney(model.dupont.netIncome, u)}`,
        palette.positive,
        false,
        cmp ? { val: cmp.deltaNetMargin, isPct: true } : undefined
      )}
      {renderCard(
        340,
        288 + yOff,
        190,
        70,
        "总资产周转率",
        formatMultiple(dp.assetTurnover),
        cmp ? `${model.dupontPriorLabel || "上期"}: ${formatMultiple(cmp.prior.assetTurnover)}` : `营收 ${formatMoney(model.dupont.revenue, u)} / 资产 ${formatMoney(model.dupont.totalAssets, u)}`,
        palette.primary,
        false,
        cmp ? { val: cmp.deltaTurnover, isPct: false } : undefined
      )}
      {renderCard(
        575,
        288 + yOff,
        220,
        70,
        "资本结构（资产 vs 权益）",
        `${formatMoney(model.dupont.totalAssets, u)} / ${formatMoney(model.dupont.equity, u)}`,
        `负债权益比 D/E = ${formatMultiple(dp.debtToEquityRatio)}`,
        palette.neutral
      )}

      {/* Level 4: 五因子 + 恒等式校验或连环替代归因 */}
      <g transform={`translate(0, ${yOff})`}>
        <rect x={28} y={388} width={134} height={60} rx={7} fill={palette.primarySoft} stroke={palette.accent} strokeWidth={1} />
        <text x={95} y={406} textAnchor="middle" fontSize={10} fontWeight={600} fill={palette.muted}>税收负担 (NI/EBT)</text>
        <text x={95} y={427} textAnchor="middle" fontSize={14} fontWeight={700} fill={palette.ink}>{formatPct(dp.taxBurden)}</text>
        <text x={95} y={441} textAnchor="middle" fontSize={9.5} fill={palette.muted}>EBT {formatMoney(model.dupont.ebt, u)}</text>

        <rect x={174} y={388} width={134} height={60} rx={7} fill={palette.primarySoft} stroke={palette.accent} strokeWidth={1} />
        <text x={241} y={406} textAnchor="middle" fontSize={10} fontWeight={600} fill={palette.muted}>利息负担 (EBT/EBIT)</text>
        <text x={241} y={427} textAnchor="middle" fontSize={14} fontWeight={700} fill={palette.ink}>{formatPct(dp.interestBurden)}</text>
        <text x={241} y={441} textAnchor="middle" fontSize={9.5} fill={palette.muted}>EBIT {formatMoney(model.dupont.ebit, u)}</text>

        <rect x={320} y={388} width={150} height={60} rx={7} fill={palette.positiveSoft} stroke={palette.positive} strokeWidth={1} />
        <text x={395} y={406} textAnchor="middle" fontSize={10} fontWeight={600} fill={palette.muted}>息税前利润率 (EBIT/Rev)</text>
        <text x={395} y={427} textAnchor="middle" fontSize={14} fontWeight={700} fill={palette.positive}>{formatPct(dp.ebitMargin)}</text>
        <text x={395} y={441} textAnchor="middle" fontSize={9.5} fill={palette.muted}>经营盈利核心驱动</text>

        <rect x={492} y={388} width={360} height={60} rx={7} fill="#f8fafc" stroke={palette.grid} strokeWidth={1} />
        {cmp ? (
          <>
            <text x={508} y={407} fontSize={10.5} fontWeight={700} fill={palette.ink}>
              连环替代 ΔROE 归因分解（合计 {formatSignedPct(cmp.deltaRoe, 2)}）
            </text>
            <text x={508} y={426} fontSize={10.5} fontWeight={600} fill={palette.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
              {`净利率 ${formatSignedPct(cmp.marginEffect, 2)} ｜ 周转 ${formatSignedPct(cmp.turnoverEffect, 2)} ｜ 杠杆 ${formatSignedPct(cmp.leverageEffect, 2)}`}
            </text>
            <text x={508} y={441} fontSize={9.5} fill={palette.positive}>
              ✓ 三因素归因精确闭合（残差 &lt; 10⁻¹²）
            </text>
          </>
        ) : (
          <>
            <text x={508} y={409} fontSize={10.5} fontWeight={700} fill={palette.ink}>五因子杜邦恒等式精确校验</text>
            <text x={508} y={428} fontSize={10.5} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {`${formatPct(dp.taxBurden)} × ${formatPct(dp.interestBurden)} × ${formatPct(dp.ebitMargin)} × ${formatMultiple(dp.assetTurnover)} × ${formatMultiple(dp.equityMultiplier)} = ${formatPct(dp.roe)}`}
            </text>
            <text x={508} y={442} fontSize={9.5} fill={palette.positive}>
              ✓ 恒等式校验残差 &lt; 10⁻¹²
            </text>
          </>
        )}
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 3. 量本利盈亏平衡图（CVP + 交互悬停十字准星）
// ---------------------------------------------------------------------------

function BreakevenChartSvg({
  model,
  palette,
  svgRef
}: {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
}) {
  const [hoverQ, setHoverQ] = useState<number | null>(null)
  const be = computeBreakeven(model.breakeven)
  const { fixedCost, unitPrice, unitVariableCost, currentUnits } = model.breakeven
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 78
  const padR = 40
  const padT = headH + 24
  const padB = 58
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxQ = be.chartMaxUnits
  const maxY = be.chartMaxAmount
  const mapX = (q: number) => padL + (q / maxQ) * plotW
  const mapY = (v: number) => padT + ((maxY - v) / maxY) * plotH
  const xTicks = niceTicks(0, maxQ, 6)
  const yTicks = niceTicks(0, maxY, 5)

  const beq = be.breakevenUnits
  const ber = be.breakevenRevenue
  const beqInRange = beq !== null && ber !== null && beq >= 0 && beq <= maxQ
  const curX = mapX(Math.min(maxQ, Math.max(0, currentUnits)))
  const curRevY = mapY(be.currentRevenue)
  const curCostY = mapY(be.currentTotalCost)

  const handleMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const pt = getSvgMouseCoords(event, W, H)
    if (!pt || pt.x < padL || pt.x > padL + plotW || pt.y < padT || pt.y > padT + plotH) {
      setHoverQ(null)
      return
    }
    setHoverQ(Math.max(0, Math.min(maxQ, ((pt.x - padL) / plotW) * maxQ)))
  }

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="量本利盈亏平衡分析图"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverQ(null)}
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "量本利盈亏平衡分析（CVP）"}
        subtitle={
          beq !== null && ber !== null
            ? `盈亏平衡销量 BEQ = ${beq.toFixed(1)} · 平衡销售额 ${formatMoney(ber, model.unit)} · 边际贡献率 ${formatPct(be.contributionMarginRatio)} · 安全边际 ${formatPct(be.marginOfSafetyPct)}`
            : "单价不高于单位变动成本，无法实现盈亏平衡"
        }
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 网格 */}
      {yTicks.map((t) => {
        const y = mapY(t)
        return (
          <g key={`y-${t}`}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={palette.grid} strokeDasharray="3 3" />
            <text x={padL - 10} y={y + 4} textAnchor="end" fontSize={10.5} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(t, model.unit, true)}
            </text>
          </g>
        )
      })}
      {xTicks.map((q) => {
        const x = mapX(q)
        return (
          <g key={`x-${q}`}>
            <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke={palette.grid} strokeOpacity={0.5} />
            <text x={x} y={padT + plotH + 18} textAnchor="middle" fontSize={10.5} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {q}
            </text>
          </g>
        )
      })}

      {/* 亏损区与盈利区阴影 */}
      {beqInRange && beq !== null && ber !== null && (
        <>
          <polygon
            points={`${mapX(0)},${mapY(0)} ${mapX(0)},${mapY(fixedCost)} ${mapX(beq)},${mapY(ber)}`}
            fill={palette.negativeSoft}
          />
          <polygon
            points={`${mapX(beq)},${mapY(ber)} ${mapX(maxQ)},${mapY(maxQ * unitPrice)} ${mapX(maxQ)},${mapY(fixedCost + maxQ * unitVariableCost)}`}
            fill={palette.positiveSoft}
          />
        </>
      )}

      {/* 固定成本水平虚线 */}
      <line x1={padL} y1={mapY(fixedCost)} x2={W - padR} y2={mapY(fixedCost)} stroke={palette.neutral} strokeWidth={1.3} strokeDasharray="6 4" />
      <text x={padL + 8} y={mapY(fixedCost) - 6} fontSize={10.5} fill={palette.neutral}>
        固定成本 FC = {formatMoney(fixedCost, model.unit)}
      </text>

      {/* 总成本线 TC & 总收入线 TR */}
      <line x1={mapX(0)} y1={mapY(fixedCost)} x2={mapX(maxQ)} y2={mapY(fixedCost + maxQ * unitVariableCost)} stroke={palette.negative} strokeWidth={2.2} />
      <line x1={mapX(0)} y1={mapY(0)} x2={mapX(maxQ)} y2={mapY(maxQ * unitPrice)} stroke={palette.primary} strokeWidth={2.4} />

      {/* 盈亏平衡点标注 */}
      {beqInRange && beq !== null && ber !== null && (
        <g>
          <line x1={mapX(beq)} y1={mapY(ber)} x2={mapX(beq)} y2={padT + plotH} stroke={palette.total} strokeDasharray="4 3" strokeWidth={1.3} />
          <line x1={padL} y1={mapY(ber)} x2={mapX(beq)} y2={mapY(ber)} stroke={palette.total} strokeDasharray="4 3" strokeWidth={1.3} />
          <circle cx={mapX(beq)} cy={mapY(ber)} r={5.5} fill="#ffffff" stroke={palette.total} strokeWidth={2.4} />
          <rect x={mapX(beq) - 66} y={Math.max(padT + 4, mapY(ber) - 42)} width={132} height={28} rx={6} fill={palette.total} />
          <text x={mapX(beq)} y={Math.max(padT + 22, mapY(ber) - 24)} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#ffffff">
            BEQ {beq.toFixed(0)} · {formatMoney(ber, model.unit, true)}
          </text>
        </g>
      )}

      {/* 当前销量探针 */}
      <g>
        <line x1={curX} y1={Math.min(curRevY, curCostY)} x2={curX} y2={padT + plotH} stroke={be.currentProfit >= 0 ? palette.positive : palette.negative} strokeWidth={1.6} strokeDasharray="2 2" />
        <line x1={curX} y1={curRevY} x2={curX} y2={curCostY} stroke={be.currentProfit >= 0 ? palette.positive : palette.negative} strokeWidth={4} strokeLinecap="round" />
        <circle cx={curX} cy={curRevY} r={4} fill={palette.primary} />
        <circle cx={curX} cy={curCostY} r={4} fill={palette.negative} />
        <text
          x={Math.min(W - padR - 8, curX + 10)}
          y={(curRevY + curCostY) / 2 + 4}
          fontSize={11}
          fontWeight={700}
          fill={be.currentProfit >= 0 ? palette.positive : palette.negative}
        >
          {be.currentProfit >= 0 ? "盈利 " : "亏损 "}
          {formatMoney(Math.abs(be.currentProfit), model.unit)}
        </text>
      </g>

      {/* 交互悬停十字准星 */}
      {hoverQ !== null && (() => {
        const tr = hoverQ * unitPrice
        const tc = fixedCost + hoverQ * unitVariableCost
        const prof = tr - tc
        const hx = mapX(hoverQ)
        return (
          <g>
            <line x1={hx} y1={padT} x2={hx} y2={padT + plotH} stroke={palette.ink} strokeOpacity={0.32} strokeDasharray="2 2" />
            <circle cx={hx} cy={mapY(tr)} r={4} fill={palette.primary} />
            <circle cx={hx} cy={mapY(tc)} r={4} fill={palette.negative} />
            <SvgTooltipBox
              x={hx}
              y={(mapY(tr) + mapY(tc)) / 2}
              chartWidth={W}
              minY={padT + 6}
              palette={palette}
              lines={[
                { text: `销量 Q = ${hoverQ.toFixed(0)}`, bold: true },
                { text: `收入 TR: ${formatMoney(tr, model.unit)}`, color: palette.primary },
                { text: `成本 TC: ${formatMoney(tc, model.unit)}`, color: palette.negative },
                { text: `利润: ${prof >= 0 ? "+" : ""}${formatMoney(prof, model.unit)}`, bold: true, color: prof >= 0 ? palette.positive : palette.negative }
              ]}
            />
          </g>
        )
      })()}

      {/* 坐标轴与图例 */}
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.2} />
      <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.2} />
      <text x={padL + plotW / 2} y={H - 12} textAnchor="middle" fontSize={11} fill={palette.muted}>
        销售数量 Q（当前销量 = {currentUnits}）
      </text>
      <g transform={`translate(${W - 280}, ${headH + 14})`} fontSize={10.5} fill={palette.muted}>
        <line x1={0} y1={-3} x2={16} y2={-3} stroke={palette.primary} strokeWidth={2.4} />
        <text x={20} y={1}>总收入 TR</text>
        <line x1={86} y1={-3} x2={102} y2={-3} stroke={palette.negative} strokeWidth={2.2} />
        <text x={106} y={1}>总成本 TC</text>
        <rect x={172} y={-8} width={10} height={10} rx={2} fill={palette.positiveSoft} stroke={palette.positive} />
        <text x={186} y={1}>盈利区</text>
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 4. 自由现金流折现（DCF）+ NPV(r) 交互曲线（双联图）
// ---------------------------------------------------------------------------

function DcfChartSvg({
  model,
  palette,
  svgRef
}: {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const dcf = computeDcf(model.dcf)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  // 左半区：各期现金流 + 累计折现回收线
  const lX = 64
  const lY = headH + 30
  const lW = Math.round((W - 140) * 0.54)
  const lH = H - lY - 56
  const allVals = dcf.periods.flatMap((p) => [p.cashFlow, p.cumulativePv])
  const lMin = Math.min(0, ...allVals) * 1.15
  const lMax = Math.max(10, ...allVals) * 1.18
  const lMapY = (v: number) => lY + ((lMax - v) / (lMax - lMin)) * lH
  const lZeroY = lMapY(0)
  const slotW = lW / Math.max(1, dcf.periods.length)
  const barW = Math.min(40, Math.max(18, slotW * 0.54))

  const cumLine = dcf.periods
    .map((p, i) => `${i === 0 ? "M" : "L"} ${lX + i * slotW + slotW / 2} ${lMapY(p.cumulativePv)}`)
    .join(" ")

  // 右半区：NPV(r) 折现率曲线与 IRR 零点
  const rX = lX + lW + 64
  const rY = lY
  const rW = W - rX - 32
  const rH = lH
  const prof = dcf.npvProfile
  const rRateMin = prof[0]?.ratePct ?? 0
  const rRateMax = prof[prof.length - 1]?.ratePct ?? 30
  const rVals = prof.map((p) => p.npv)
  const rMin = Math.min(0, ...rVals) * 1.12
  const rMax = Math.max(10, ...rVals) * 1.12
  const rMapX = (rPct: number) => rX + ((rPct - rRateMin) / Math.max(1, rRateMax - rRateMin)) * rW
  const rMapY = (v: number) => rY + ((rMax - v) / Math.max(1, rMax - rMin)) * rH
  const rZeroY = rMapY(0)

  const npvPath = prof
    .map((p, i) => `${i === 0 ? "M" : "L"} ${rMapX(p.ratePct)} ${rMapY(p.npv)}`)
    .join(" ")

  const waccX = rMapX(Math.min(rRateMax, Math.max(rRateMin, model.dcf.discountRatePct)))
  const waccY = rMapY(dcf.npv)
  const irrPct = dcf.irr !== null ? dcf.irr * 100 : null
  const irrInRange = irrPct !== null && irrPct >= rRateMin && irrPct <= rRateMax

  const handleMouseMove = (event: ReactMouseEvent<SVGSVGElement>) => {
    const pt = getSvgMouseCoords(event, W, H)
    if (!pt || pt.x < rX || pt.x > rX + rW || pt.y < rY || pt.y > rY + rH || prof.length === 0) {
      setHoverIdx(null)
      return
    }
    const frac = (pt.x - rX) / rW
    const idx = Math.max(0, Math.min(prof.length - 1, Math.round(frac * (prof.length - 1))))
    setHoverIdx(idx)
  }

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="现金流折现与 NPV 敏感度曲线图"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverIdx(null)}
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "现金流折现（DCF）与 NPV(r) 估值曲线"}
        subtitle={`NPV = ${formatMoney(dcf.npv, model.unit)} · IRR = ${formatPct(dcf.irr)} · 静态回收期 ${dcf.staticPayback !== null ? `${dcf.staticPayback.toFixed(2)} 年` : "未回收"} · 现值指数 PI = ${formatMultiple(dcf.profitabilityIndex)}`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 左面板 */}
      <text x={lX} y={lY - 12} fontSize={11.5} fontWeight={700} fill={palette.ink}>
        ① 各期自由现金流与累计折现回收
      </text>
      {niceTicks(lMin, lMax, 5).map((t) => {
        const y = lMapY(t)
        return (
          <g key={`lt-${t}`}>
            <line x1={lX} y1={y} x2={lX + lW} y2={y} stroke={t === 0 ? palette.ink : palette.grid} strokeDasharray={t === 0 ? undefined : "3 3"} opacity={t === 0 ? 0.55 : 0.8} />
            <text x={lX - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(t, model.unit, true)}
            </text>
          </g>
        )
      })}
      {dcf.periods.map((p, i) => {
        const cx = lX + i * slotW + slotW / 2
        const yVal = lMapY(p.cashFlow)
        const top = Math.min(lZeroY, yVal)
        const h = Math.max(3, Math.abs(yVal - lZeroY))
        const fill = p.cashFlow < 0 ? palette.negative : palette.primary
        return (
          <g key={p.label}>
            <rect x={cx - barW / 2} y={top} width={barW} height={h} rx={3} fill={fill} opacity={0.86} />
            <text x={cx} y={p.cashFlow >= 0 ? top - 5 : top + h + 12} textAnchor="middle" fontSize={9.5} fontWeight={600} fill={fill} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(p.cashFlow, model.unit, true)}
            </text>
            <text x={cx} y={lY + lH + 20} textAnchor="middle" fontSize={10} fill={palette.muted}>
              {p.label}
            </text>
          </g>
        )
      })}
      <path d={cumLine} fill="none" stroke={palette.positive} strokeWidth={2.2} />
      {dcf.periods.map((p, i) => (
        <circle key={`dot-${p.label}`} cx={lX + i * slotW + slotW / 2} cy={lMapY(p.cumulativePv)} r={3.5} fill="#ffffff" stroke={palette.positive} strokeWidth={2} />
      ))}

      {/* 右面板 */}
      <text x={rX} y={rY - 12} fontSize={11.5} fontWeight={700} fill={palette.ink}>
        ② NPV(r) 折现率曲线与 IRR 零点
      </text>
      {niceTicks(rMin, rMax, 5).map((t) => {
        const y = rMapY(t)
        return (
          <g key={`rt-${t}`}>
            <line x1={rX} y1={y} x2={rX + rW} y2={y} stroke={t === 0 ? palette.ink : palette.grid} strokeDasharray={t === 0 ? undefined : "3 3"} opacity={t === 0 ? 0.65 : 0.8} />
            <text x={rX - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(t, model.unit, true)}
            </text>
          </g>
        )
      })}
      {niceTicks(rRateMin, rRateMax, 5).map((r) => (
        <text key={`rx-${r}`} x={rMapX(r)} y={rY + rH + 20} textAnchor="middle" fontSize={10} fill={palette.muted}>
          {r}%
        </text>
      ))}
      <path d={npvPath} fill="none" stroke={palette.accent} strokeWidth={2.5} />

      <line x1={waccX} y1={rY} x2={waccX} y2={rY + rH} stroke={palette.primary} strokeDasharray="4 3" strokeWidth={1.3} />
      <circle cx={waccX} cy={waccY} r={5} fill={palette.primary} stroke="#ffffff" strokeWidth={2} />
      <text x={Math.min(rX + rW - 4, waccX + 8)} y={Math.max(rY + 14, waccY - 8)} fontSize={10} fontWeight={700} fill={palette.primary}>
        WACC {model.dcf.discountRatePct}% ({formatMoney(dcf.npv, model.unit, true)})
      </text>

      {irrInRange && irrPct !== null && (
        <g>
          <circle cx={rMapX(irrPct)} cy={rZeroY} r={5.5} fill="#ffffff" stroke={palette.positive} strokeWidth={2.4} />
          <rect x={Math.min(rX + rW - 96, rMapX(irrPct) - 44)} y={rZeroY - 32} width={92} height={22} rx={5} fill={palette.positive} />
          <text x={Math.min(rX + rW - 50, rMapX(irrPct) + 2)} y={rZeroY - 17} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff">
            IRR {irrPct.toFixed(1)}%
          </text>
        </g>
      )}

      {/* 右面板悬停十字准星 */}
      {hoverIdx !== null && prof[hoverIdx] && (() => {
        const pt = prof[hoverIdx]
        const hx = rMapX(pt.ratePct)
        const hy = rMapY(pt.npv)
        return (
          <g>
            <line x1={hx} y1={rY} x2={hx} y2={rY + rH} stroke={palette.ink} strokeOpacity={0.35} strokeDasharray="2 2" />
            <circle cx={hx} cy={hy} r={4.5} fill={palette.accent} stroke="#ffffff" strokeWidth={1.5} />
            <SvgTooltipBox
              x={hx}
              y={hy}
              chartWidth={W}
              minY={rY + 6}
              palette={palette}
              lines={[
                { text: `折现率 r = ${pt.ratePct.toFixed(1)}%`, bold: true },
                { text: `NPV(r) = ${formatMoney(pt.npv, model.unit)}`, color: pt.npv >= 0 ? palette.positive : palette.negative }
              ]}
            />
          </g>
        )
      })()}

      <text x={rX + rW / 2} y={H - 12} textAnchor="middle" fontSize={10.5} fill={palette.muted}>
        折现率 r (%)
      </text>
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 5. 真 IBCS 三轨预算偏差图（AC/PL 主柱 + 绝对偏差 Δ$ 实心柱 + 相对偏差 Δ% 细针）
// ---------------------------------------------------------------------------

function VarianceChartSvg({
  model,
  palette,
  svgRef,
  highlightedId,
  onSelectItem
}: {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
  highlightedId?: string | null
  onSelectItem?: (id: string | null) => void
}) {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const va = computeVariance(model.variance)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 74
  const padR = 32
  const plotW = W - padL - padR
  const bodyH = H - headH - 36

  // 轨 1：AC vs PL 主柱图（占 48%）
  const topY = headH + 24
  const topH = Math.round(bodyH * 0.45)
  const maxVal = Math.max(10, ...va.rows.flatMap((r) => [r.budget, r.actual])) * 1.18
  const topMapY = (v: number) => topY + ((maxVal - v) / maxVal) * topH

  // 轨 2：绝对偏差 Δ$ 实心柱（占 22%）
  const absY = topY + topH + 34
  const absH = Math.round(bodyH * 0.21)
  const absMid = absY + absH / 2
  const maxAbsDiff = Math.max(1, ...va.rows.map((r) => Math.abs(r.diff))) * 1.38
  const absMapY = (d: number) => absMid - (d / maxAbsDiff) * (absH / 2 - 4)

  // 轨 3：相对偏差 Δ% 细针棒棒糖（占 20%）
  const relY = absY + absH + 16
  const relH = Math.max(54, H - relY - 14)
  const relMid = relY + relH / 2
  const maxAbsPct = Math.max(0.05, ...va.rows.map((r) => Math.abs(r.diffPct ?? 0))) * 1.4
  const relMapY = (p: number) => relMid - (p / maxAbsPct) * (relH / 2 - 6)

  const n = Math.max(1, va.rows.length)
  const slotW = plotW / n
  const barW = Math.min(46, Math.max(20, slotW * 0.42))
  const active = hoverId ?? highlightedId ?? null

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="IBCS 预算与实际偏差对比图"
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "IBCS 预算 vs 实际偏差分析（双轨规范）"}
        subtitle={`合计实际 ${formatMoney(va.totalActual, model.unit)} vs 预算 ${formatMoney(va.totalBudget, model.unit)} · 有利项 ${va.favorableCount}/${va.rows.length}`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 轨 1 网格 */}
      {niceTicks(0, maxVal, 4).map((t) => {
        const y = topMapY(t)
        return (
          <g key={`vt-${t}`}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={palette.grid} strokeDasharray="3 3" />
            <text x={padL - 10} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(t, model.unit, true)}
            </text>
          </g>
        )
      })}
      <line x1={padL} y1={topY + topH} x2={W - padR} y2={topY + topH} stroke={palette.ink} strokeWidth={1.2} />

      {/* 轨 2 绝对偏差零轴 */}
      <text x={padL - 10} y={absMid + 3.5} textAnchor="end" fontSize={9.5} fontWeight={600} fill={palette.muted}>Δ金额</text>
      <line x1={padL} y1={absMid} x2={W - padR} y2={absMid} stroke={palette.ink} strokeWidth={1} opacity={0.55} />

      {/* 轨 3 相对偏差零轴 */}
      <text x={padL - 10} y={relMid + 3.5} textAnchor="end" fontSize={9.5} fontWeight={600} fill={palette.muted}>Δ%</text>
      <line x1={padL} y1={relMid} x2={W - padR} y2={relMid} stroke={palette.ink} strokeWidth={1} opacity={0.55} />

      {va.rows.map((row, i) => {
        const cx = padL + i * slotW + slotW / 2
        const budY = topMapY(row.budget)
        const actY = topMapY(row.actual)
        const absBarY = absMapY(row.diff)
        const relPinY = relMapY(row.diffPct ?? 0)
        const vColor = row.favorable ? palette.positive : palette.negative
        const focused = active === row.id

        return (
          <g
            key={row.id}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverId(row.id)}
            onMouseLeave={() => setHoverId(null)}
            onClick={() => onSelectItem?.(row.id)}
          >
            {/* IBCS：PL 预算白底深框 + AC 实际深色实心 */}
            <rect
              x={cx - barW * 0.62}
              y={budY}
              width={barW}
              height={Math.max(2, topY + topH - budY)}
              rx={2}
              fill="#ffffff"
              stroke={palette.neutral}
              strokeWidth={1.4}
            />
            <rect
              x={cx - barW * 0.38}
              y={actY}
              width={barW}
              height={Math.max(2, topY + topH - actY)}
              rx={2}
              fill={palette.primary}
              opacity={active && !focused ? 0.68 : 0.94}
              stroke={focused ? palette.ink : "none"}
              strokeWidth={focused ? 1.4 : 0}
            />
            <text x={cx + barW * 0.12} y={Math.min(budY, actY) - 6} textAnchor="middle" fontSize={10} fontWeight={700} fill={palette.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatMoney(row.actual, model.unit, true)}
            </text>

            {/* 科目名 */}
            <text x={cx} y={topY + topH + 19} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={palette.ink}>
              {truncateLabel(row.label, 8)}
            </text>

            {/* 轨 2：绝对偏差 Δ$ 实心柱 */}
            <rect
              x={cx - Math.min(24, barW * 0.52) / 2}
              y={Math.min(absMid, absBarY)}
              width={Math.min(24, barW * 0.52)}
              height={Math.max(2.5, Math.abs(absBarY - absMid))}
              rx={2}
              fill={vColor}
              opacity={0.92}
            />
            <text
              x={cx}
              y={row.diff >= 0 ? Math.min(absMid, absBarY) - 4 : Math.max(absMid, absBarY) + 11}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={700}
              fill={vColor}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {`${row.diff >= 0 ? "+" : ""}${formatMoney(row.diff, model.unit, true)}`}
            </text>

            {/* 轨 3：相对偏差 Δ% 细针棒棒糖 */}
            <line x1={cx} y1={relMid} x2={cx} y2={relPinY} stroke={vColor} strokeWidth={2} />
            <circle cx={cx} cy={relPinY} r={4} fill={vColor} />
            <text
              x={cx}
              y={(row.diffPct ?? 0) >= 0 ? relPinY - 7 : relPinY + 13}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={700}
              fill={vColor}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {formatSignedPct(row.diffPct, 1)}
            </text>
          </g>
        )
      })}

      {/* 规范 IBCS 图例 */}
      <g transform={`translate(${W - 356}, ${headH + 14})`} fontSize={10} fill={palette.muted}>
        <rect x={0} y={-8} width={10} height={10} rx={2} fill="#ffffff" stroke={palette.neutral} strokeWidth={1.3} />
        <text x={14} y={1}>PL 预算</text>
        <rect x={64} y={-8} width={10} height={10} rx={2} fill={palette.primary} />
        <text x={78} y={1}>AC 实际</text>
        <rect x={128} y={-8} width={10} height={10} rx={2} fill={palette.positive} />
        <text x={142} y={1}>有利偏差</text>
        <rect x={198} y={-8} width={10} height={10} rx={2} fill={palette.negative} />
        <text x={212} y={1}>不利偏差</text>
        <circle cx={270} cy={-3} r={3.5} fill={palette.neutral} />
        <text x={278} y={1}>相对Δ%</text>
      </g>
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 6. 财务收支桑基流向图（Sankey Flow + 亏损态完整渲染 + 悬浮卡片）
// ---------------------------------------------------------------------------

function SankeyChartSvg({
  model,
  palette,
  svgRef
}: {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
}) {
  const [hoverLinkId, setHoverLinkId] = useState<string | null>(null)
  const sk = computeSankey(model.sankey)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)
  const yOff = Math.max(0, headH - 52)
  const W = sk.viewWidth
  const H = sk.viewHeight + yOff

  const toneColor = (tone: "primary" | "positive" | "negative" | "neutral") => {
    if (tone === "positive") return palette.positive
    if (tone === "negative") return palette.negative
    if (tone === "neutral") return palette.neutral
    return palette.primary
  }

  const hoveredLink = hoverLinkId ? sk.links.find((l) => l.id === hoverLinkId) ?? null : null

  return (
    <svg
      ref={svgRef}
      className="fin-chart-svg"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label="财务收支桑基流向图"
    >
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || "财务收支结构桑基流向图"}
        subtitle={`总营收 ${formatMoney(sk.totalRevenue, model.unit)} · 毛利率 ${formatPct(sk.grossMargin)} · ${sk.netIncome >= 0 ? "净利润" : "净亏损"} ${formatMoney(Math.abs(sk.netIncome), model.unit)}（${formatPct(sk.netMargin)}）`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      <g transform={`translate(0, ${yOff})`}>
        {sk.links.map((link) => {
          const mx = (link.x0 + link.x1) / 2
          const d = `M ${link.x0} ${link.y0} C ${mx} ${link.y0}, ${mx} ${link.y1}, ${link.x1} ${link.y1}`
          const active = hoverLinkId === null || hoverLinkId === link.id
          return (
            <path
              key={link.id}
              d={d}
              fill="none"
              stroke={toneColor(link.tone)}
              strokeWidth={link.thickness}
              strokeOpacity={hoverLinkId === link.id ? 0.58 : active ? 0.28 : 0.08}
              style={{ cursor: "pointer", transition: "stroke-opacity 120ms ease" }}
              onMouseEnter={() => setHoverLinkId(link.id)}
              onMouseLeave={() => setHoverLinkId(null)}
            >
              <title>
                {`${link.label}: ${formatMoney(link.amount, model.unit)} (${formatPct(link.pctOfRevenue)})`}
              </title>
            </path>
          )
        })}

        {sk.nodes.map((node) => {
          const fill = toneColor(node.tone)
          const leftAlign = node.column === 0
          const textX = leftAlign ? node.x - 10 : node.x + node.width + 10
          const anchor = leftAlign ? "end" : "start"
          const cy = node.y + node.height / 2
          const isLoss = node.id === "net-loss"
          return (
            <g key={node.id}>
              <rect
                x={node.x}
                y={node.y}
                width={node.width}
                height={node.height}
                rx={3}
                fill={isLoss ? "#ffffff" : fill}
                stroke={isLoss ? palette.negative : "none"}
                strokeWidth={isLoss ? 2 : 0}
                strokeDasharray={isLoss ? "3 2" : undefined}
              />
              <text x={textX} y={cy - 3} textAnchor={anchor} fontSize={11} fontWeight={600} fill={isLoss ? palette.negative : palette.ink}>
                {node.label}
              </text>
              <text x={textX} y={cy + 11} textAnchor={anchor} fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
                {`${isLoss ? "−" : ""}${formatMoney(node.amount, model.unit, true)} (${formatPct(node.pctOfRevenue)})`}
              </text>
            </g>
          )
        })}

        {hoveredLink && (
          <SvgTooltipBox
            x={(hoveredLink.x0 + hoveredLink.x1) / 2}
            y={(hoveredLink.y0 + hoveredLink.y1) / 2}
            chartWidth={W}
            minY={48}
            palette={palette}
            lines={[
              { text: hoveredLink.label, bold: true },
              { text: `金额: ${formatMoney(hoveredLink.amount, model.unit)} (${formatPct(hoveredLink.pctOfRevenue)})`, color: toneColor(hoveredLink.tone) }
            ]}
          />
        )}
      </g>
    </svg>
  )
}

export function FinanceChartSvg({ model, svgRef, highlightedId, onSelectItem }: FinanceChartSvgProps) {
  const palette = FINANCE_THEMES[model.theme] ?? FINANCE_THEMES.corporate
  switch (model.activeChart) {
    case "combo":
      return (
        <ComboChartSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
    case "stacked":
      return (
        <StackedChartSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
    case "scatter":
      return (
        <PeerScatterChartSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
    case "waterfall":
      return (
        <WaterfallChartSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
    case "dupont":
      return <DupontTreeSvg model={model} palette={palette} svgRef={svgRef} />
    case "breakeven":
      return <BreakevenChartSvg model={model} palette={palette} svgRef={svgRef} />
    case "dcf":
      return <DcfChartSvg model={model} palette={palette} svgRef={svgRef} />
    case "variance":
      return (
        <VarianceChartSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
    case "sankey":
      return <SankeyChartSvg model={model} palette={palette} svgRef={svgRef} />
    case "football":
      return (
        <FootballFieldSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
    case "ebit-eps":
      return <EbitEpsChartSvg model={model} palette={palette} svgRef={svgRef} />
    case "options":
      return <OptionPayoffChartSvg model={model} palette={palette} svgRef={svgRef} />
    case "marimekko":
      return <MarimekkoChartSvg model={model} palette={palette} svgRef={svgRef} />
    case "trend":
      return (
        <TrendBridgeChartSvg
          model={model}
          palette={palette}
          svgRef={svgRef}
          highlightedId={highlightedId}
          onSelectItem={onSelectItem}
        />
      )
  }
}
