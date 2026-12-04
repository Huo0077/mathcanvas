import { useState, type RefObject } from "react"

import { generateDeterministicInsights } from "../../finance/financeAdvancedEngine"
import {
  formatPct,
  formatSignedPct,
  type FinanceModelState,
  type FinancePalette
} from "../../finance/financeEngine"
import {
  computeCombo,
  computePeerScatter,
  computeStacked,
  defaultComboInput,
  defaultFormatConfig,
  defaultPeerScatterInput,
  defaultStackedInput,
  formatAccountingNumber
} from "../../finance/financeInstitutionalEngine"
import { getChartDimensions, getHeaderHeight, niceTicks, truncateLabel } from "./financeSvgLayout"
import {
  AxisBreakZigzag,
  ChartAnnotationsOverlay,
  ChartFooter,
  ChartHeader,
  IbcsDefs,
  SvgTooltipBox
} from "./FinanceSvgPrimitives"

interface InstitutionalChartProps {
  model: FinanceModelState
  palette: FinancePalette
  svgRef?: RefObject<SVGSVGElement | null>
  highlightedId?: string | null
  onSelectItem?: (id: string | null) => void
}

// ---------------------------------------------------------------------------
// 1. 双轴柱线组合图（Dual-Axis Combo — 零点对齐 + 轴色绑定 + PY/AC/FC 情景）
// ---------------------------------------------------------------------------

export function ComboChartSvg({ model, palette, svgRef, highlightedId, onSelectItem }: InstitutionalChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const inp = model.combo ?? defaultComboInput()
  const fc = model.formatConfig ?? defaultFormatConfig()
  const cb = computeCombo(inp, { min: fc.yAxisMin, max: fc.yAxisMax })
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 68
  const padR = 64
  const padT = headH + 40
  const padB = 64
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const mapLeftY = (v: number) => padT + ((cb.barMax - v) / Math.max(1e-6, cb.barMax - cb.barMin)) * plotH
  const mapRightY = (v: number) => padT + ((cb.lineMax - v) / Math.max(1e-6, cb.lineMax - cb.lineMin)) * plotH
  const zeroY = mapLeftY(0)

  const n = Math.max(1, cb.points.length)
  const slotW = plotW / n
  const barW = Math.min(54, Math.max(22, slotW * 0.46))

  const lineColor = palette.accent === palette.primary ? palette.negative : palette.accent
  const linePath = cb.points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${padL + i * slotW + slotW / 2} ${mapRightY(p.lineValue)}`)
    .join(" ")

  const maxBarIdx = cb.points.reduce((best, p, i, arr) => (p.barValue > arr[best].barValue ? i : best), 0)
  const minBarIdx = cb.points.reduce((best, p, i, arr) => (p.barValue < arr[best].barValue ? i : best), 0)
  const shouldLabel = (idx: number) => {
    if (fc.labelMode === "none") return false
    if (fc.labelMode === "key") return idx === 0 || idx === n - 1 || idx === maxBarIdx || idx === minBarIdx
    return true
  }

  return (
    <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="双轴柱线财务组合图">
      {!fc.transparentExport && <rect x={0} y={0} width={W} height={H} fill="#ffffff" />}
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || `${inp.barLabel}与${inp.lineLabel}双轴组合图`}
        subtitle={`左轴：${inp.barLabel}（${model.unit}）｜ 右轴：${inp.lineLabel}（${inp.lineUnit || "比率"}）· CAGR ${formatPct(cb.barCagr)}`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 左轴顶单位与右轴顶单位（轴色与系列强绑定，刻度不重复写货币符号） */}
      <text x={padL - 8} y={padT - 10} textAnchor="end" fontSize={9.5} fontWeight={700} fill={palette.primary}>
        {inp.barLabel} ({model.unit})
      </text>
      <text x={W - padR + 8} y={padT - 10} textAnchor="start" fontSize={9.5} fontWeight={700} fill={lineColor}>
        {inp.lineLabel} ({inp.lineUnit || "值"})
      </text>

      {/* 仅保留左主轴轻横向网格，隐藏右轴网格与竖向网格 */}
      {niceTicks(cb.barMin, cb.barMax, 5).map((t) => {
        const y = mapLeftY(t)
        if (y < padT - 2 || y > padT + plotH + 2) return null
        return (
          <g key={`cl-${t}`}>
            {(fc.showGridlines || t === 0) && (
              <line
                x1={padL}
                y1={y}
                x2={W - padR}
                y2={y}
                stroke={t === 0 ? palette.ink : palette.grid}
                strokeWidth={t === 0 ? 1.2 : 0.9}
                strokeDasharray={t === 0 ? undefined : "3 3"}
                opacity={t === 0 ? 0.55 : 0.8}
              />
            )}
            <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.primary} opacity={0.85} style={{ fontVariantNumeric: "tabular-nums" }}>
              {formatAccountingNumber(t, fc.numberFormat)}
            </text>
          </g>
        )
      })}

      {/* 右副轴刻度（色随折线） */}
      {niceTicks(cb.lineMin, cb.lineMax, 5).map((t) => {
        const y = mapRightY(t)
        if (y < padT - 2 || y > padT + plotH + 2) return null
        return (
          <text key={`cr-${t}`} x={W - padR + 8} y={y + 3.5} textAnchor="start" fontSize={10} fill={lineColor} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`${formatAccountingNumber(t, fc.numberFormat)}${inp.lineUnit}`}
          </text>
        )
      })}

      {/* 画布标注层（先画背景阴影带） */}
      <ChartAnnotationsOverlay
        annotations={fc.annotations.filter((a) => a.kind === "band")}
        padL={padL}
        padT={padT}
        plotW={plotW}
        plotH={plotH}
        slotCount={n}
        mapLeftY={mapLeftY}
        mapRightY={mapRightY}
        palette={palette}
      />

      {/* 柱体（遵循 IBCS PY/AC/PL/FC 情景填充） */}
      {cb.points.map((pt, i) => {
        const cx = padL + i * slotW + slotW / 2
        const yVal = mapLeftY(pt.barValue)
        const top = Math.min(zeroY, yVal)
        const h = Math.max(3, Math.abs(yVal - zeroY))
        const fill =
          pt.scenario === "PY"
            ? palette.primarySoft
            : pt.scenario === "PL"
              ? "#ffffff"
              : pt.scenario === "FC"
                ? "url(#fin-hatch-fc)"
                : palette.primary
        const stroke =
          pt.scenario === "PY" || pt.scenario === "PL" || pt.scenario === "FC"
            ? palette.primary
            : highlightedId === pt.id
              ? palette.ink
              : "none"
        const lineY = mapRightY(pt.lineValue)
        const barLabelY = pt.barValue >= 0 ? top - 6 : top + h + 13
        const avoidCollide = Math.abs(barLabelY - lineY) < 16

        return (
          <g
            key={pt.id}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverIdx(i)}
            onMouseLeave={() => setHoverIdx(null)}
            onClick={() => onSelectItem?.(pt.id)}
          >
            <rect
              x={cx - barW / 2}
              y={top}
              width={barW}
              height={h}
              rx={2.5}
              fill={fill}
              stroke={stroke}
              strokeWidth={pt.scenario === "PL" || pt.scenario === "FC" ? 1.5 : 1.1}
              opacity={hoverIdx !== null && hoverIdx !== i ? 0.68 : 0.95}
            />
            {shouldLabel(i) && (
              <text
                x={cx}
                y={avoidCollide && h > 22 ? top + 14 : barLabelY}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill={avoidCollide && h > 22 && pt.scenario === "AC" ? "#ffffff" : palette.ink}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatAccountingNumber(pt.barValue, fc.numberFormat)}
              </text>
            )}
            <text x={cx} y={padT + plotH + 18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={palette.ink}>
              {truncateLabel(pt.label, 8)}
            </text>
            {pt.yoyPct !== null && (
              <text x={cx} y={padT + plotH + 31} textAnchor="middle" fontSize={9} fill={pt.yoyPct >= 0 ? palette.positive : palette.negative}>
                {`YoY ${formatSignedPct(pt.yoyPct, 0)}`}
              </text>
            )}
          </g>
        )
      })}

      {/* 副轴折线与数据点 */}
      <path d={linePath} fill="none" stroke={lineColor} strokeWidth={2.4} />
      {cb.points.map((pt, i) => {
        const cx = padL + i * slotW + slotW / 2
        const ly = mapRightY(pt.lineValue)
        return (
          <g key={`lp-${pt.id}`}>
            <circle cx={cx} cy={ly} r={4.2} fill="#ffffff" stroke={lineColor} strokeWidth={2.2} />
            {shouldLabel(i) && (
              <text x={cx} y={ly - 9} textAnchor="middle" fontSize={9.8} fontWeight={700} fill={lineColor} style={{ fontVariantNumeric: "tabular-nums" }}>
                {`${formatAccountingNumber(pt.lineValue, fc.numberFormat)}${inp.lineUnit}`}
              </text>
            )}
          </g>
        )
      })}

      {/* 前景标注（参考线 & 批注） */}
      <ChartAnnotationsOverlay
        annotations={fc.annotations.filter((a) => a.kind !== "band")}
        padL={padL}
        padT={padT}
        plotW={plotW}
        plotH={plotH}
        slotCount={n}
        mapLeftY={mapLeftY}
        mapRightY={mapRightY}
        palette={palette}
      />

      {/* Y 轴线与可选断轴标记 */}
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={palette.primary} strokeWidth={1.1} opacity={0.5} />
      <line x1={W - padR} y1={padT} x2={W - padR} y2={padT + plotH} stroke={lineColor} strokeWidth={1.1} opacity={0.5} />
      {fc.yAxisBreak && <AxisBreakZigzag x={padL} y={padT + plotH - 22} palette={palette} />}

      {/* 悬停悬浮卡 */}
      {hoverIdx !== null && cb.points[hoverIdx] && (() => {
        const pt = cb.points[hoverIdx]
        return (
          <SvgTooltipBox
            x={padL + hoverIdx * slotW + slotW / 2}
            y={mapRightY(pt.lineValue)}
            chartWidth={W}
            minY={padT + 4}
            palette={palette}
            lines={[
              { text: `${pt.label} (${pt.scenario})`, bold: true },
              { text: `${inp.barLabel}: ${formatAccountingNumber(pt.barValue, fc.numberFormat, { unit: model.unit, compact: false })}`, color: palette.primary },
              { text: `${inp.lineLabel}: ${formatAccountingNumber(pt.lineValue, fc.numberFormat)}${inp.lineUnit}`, color: lineColor },
              ...(pt.yoyPct !== null ? [{ text: `同比增速: ${formatSignedPct(pt.yoyPct, 1)}`, color: pt.yoyPct >= 0 ? palette.positive : palette.negative }] : [])
            ]}
          />
        )
      })()}

      {/* 极简图例 */}
      <g transform={`translate(${W - 310}, ${headH + 14})`} fontSize={10} fill={palette.muted}>
        <rect x={0} y={-8} width={10} height={10} rx={2} fill={palette.primary} />
        <text x={14} y={1}>{truncateLabel(inp.barLabel, 6)} (左)</text>
        <line x1={88} y1={-3} x2={104} y2={-3} stroke={lineColor} strokeWidth={2.4} />
        <circle cx={96} cy={-3} r={2.8} fill="#ffffff" stroke={lineColor} strokeWidth={1.5} />
        <text x={108} y={1}>{truncateLabel(inp.lineLabel, 6)} (右)</text>
        <rect x={184} y={-8} width={10} height={10} rx={2} fill="url(#fin-hatch-fc)" stroke={palette.primary} strokeWidth={1.1} />
        <text x={198} y={1}>E 预测</text>
      </g>

      <ChartFooter sourceNote={fc.sourceNote} footnote={fc.footnote} palette={palette} height={H} />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 2. 多期堆叠 / 100% 堆叠柱状图（Stacked & 100% Stacked Column）
// ---------------------------------------------------------------------------

export function StackedChartSvg({ model, palette, svgRef, highlightedId, onSelectItem }: InstitutionalChartProps) {
  const [hoverInfo, setHoverInfo] = useState<{ row: string; seg: string; value: number; share: number; x: number; y: number } | null>(null)
  const inp = model.stacked ?? defaultStackedInput()
  const fc = model.formatConfig ?? defaultFormatConfig()
  const st = computeStacked(inp)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 68
  const padR = 32
  const padT = headH + 44
  const padB = 58
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const mapY = (v: number) => padT + ((st.maxTotal - v) / Math.max(1e-6, st.maxTotal)) * plotH
  const n = Math.max(1, st.rows.length)
  const slotW = plotW / n
  const barW = Math.min(62, Math.max(26, slotW * 0.5))
  const segPalette = [palette.primary, palette.accent, palette.positive, palette.neutral, palette.negative, palette.total]

  return (
    <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="多期堆叠财务结构柱状图">
      {!fc.transparentExport && <rect x={0} y={0} width={W} height={H} fill="#ffffff" />}
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || (inp.mode === "percent" ? "多期业务结构 100% 堆叠图" : "多期业务收入堆叠构成与成长")}
        subtitle={
          inp.mode === "percent"
            ? `100% 结构演进 · 最新主导项「${st.topSeriesName}」占比 ${formatPct(st.topSeriesShare)}`
            : `最新总规模 ${formatAccountingNumber(st.latestTotal, fc.numberFormat, { unit: model.unit, compact: false })} · CAGR ${formatPct(st.cagr)}`
        }
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* Y 轴网格 */}
      {niceTicks(0, st.maxTotal, 5).map((t) => {
        const y = mapY(t)
        if (y < padT - 2 || y > padT + plotH + 2) return null
        return (
          <g key={`st-${t}`}>
            {(fc.showGridlines || t === 0) && (
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={t === 0 ? palette.ink : palette.grid} strokeDasharray={t === 0 ? undefined : "3 3"} opacity={t === 0 ? 0.55 : 0.8} />
            )}
            <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {inp.mode === "percent" ? `${Math.round(t)}%` : formatAccountingNumber(t, fc.numberFormat)}
            </text>
          </g>
        )
      })}

      {/* 堆叠柱 */}
      {st.rows.map((row, ri) => {
        const cx = padL + ri * slotW + slotW / 2
        const topY = mapY(inp.mode === "percent" ? 100 : row.total)
        return (
          <g key={row.id} style={{ cursor: "pointer" }} onClick={() => onSelectItem?.(row.id)}>
            {row.segments.map((seg, si) => {
              const yBottom = mapY(seg.y0)
              const yTop = mapY(seg.y1)
              const h = Math.max(1.5, yBottom - yTop)
              const fill = segPalette[si % segPalette.length]
              return (
                <g
                  key={`${row.id}-${si}`}
                  onMouseEnter={() => setHoverInfo({ row: row.label, seg: seg.name, value: seg.value, share: seg.share, x: cx, y: yTop + h / 2 })}
                  onMouseLeave={() => setHoverInfo(null)}
                >
                  <rect
                    x={cx - barW / 2}
                    y={yTop}
                    width={barW}
                    height={h}
                    fill={fill}
                    fillOpacity={row.scenario === "FC" ? 0.72 : 0.92}
                    stroke="#ffffff"
                    strokeWidth={1.1}
                  />
                  {/* 防重叠阈值：仅当色块高度 >= 18px 时才渲染内部标签 */}
                  {fc.labelMode !== "none" && h >= 18 && (
                    <text x={cx} y={yTop + h / 2 + 3.5} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#ffffff" style={{ fontVariantNumeric: "tabular-nums" }}>
                      {inp.mode === "percent" ? formatPct(seg.share, 0) : formatAccountingNumber(seg.value, fc.numberFormat)}
                    </text>
                  )}
                </g>
              )
            })}
            {/* 顶部总额标签 */}
            {fc.labelMode !== "none" && (
              <text x={cx} y={topY - 7} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={highlightedId === row.id ? palette.primary : palette.ink} style={{ fontVariantNumeric: "tabular-nums" }}>
                {formatAccountingNumber(row.total, fc.numberFormat)}
              </text>
            )}
            <text x={cx} y={padT + plotH + 18} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={palette.ink}>
              {truncateLabel(row.label, 8)}
            </text>
          </g>
        )
      })}

      {/* 顶部 CAGR 箭头（仅绝对值模式） */}
      {inp.mode === "absolute" && st.rows.length >= 2 && st.cagr !== null && (() => {
        const x0 = padL + slotW / 2
        const x1 = padL + (st.rows.length - 1) * slotW + slotW / 2
        const yArc = padT - 18
        return (
          <g>
            <path
              d={`M ${x0} ${Math.max(yArc + 10, mapY(st.rows[0].total) - 22)} L ${x0} ${yArc} L ${x1} ${yArc} L ${x1} ${Math.max(yArc + 10, mapY(st.rows[st.rows.length - 1].total) - 22)}`}
              fill="none"
              stroke={palette.total}
              strokeWidth={1.3}
              markerEnd="url(#fin-arrow-head)"
            />
            <rect x={(x0 + x1) / 2 - 54} y={yArc - 10} width={108} height={19} rx={9.5} fill="#ffffff" stroke={palette.total} strokeWidth={1.1} />
            <text x={(x0 + x1) / 2} y={yArc + 3} textAnchor="middle" fontSize={10} fontWeight={700} fill={st.cagr >= 0 ? palette.positive : palette.negative}>
              {`CAGR ${formatSignedPct(st.cagr, 1)}`}
            </text>
          </g>
        )
      })()}

      {/* 图例 */}
      <g transform={`translate(${padL}, ${headH + 14})`} fontSize={10} fill={palette.muted}>
        {inp.seriesNames.slice(0, 6).map((name, i) => (
          <g key={name} transform={`translate(${i * 112}, 0)`}>
            <rect x={0} y={-8} width={10} height={10} rx={2} fill={segPalette[i % segPalette.length]} />
            <text x={14} y={1}>{truncateLabel(name, 8)}</text>
          </g>
        ))}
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

      {hoverInfo && (
        <SvgTooltipBox
          x={hoverInfo.x}
          y={hoverInfo.y}
          chartWidth={W}
          minY={padT}
          palette={palette}
          lines={[
            { text: `${hoverInfo.row} · ${hoverInfo.seg}`, bold: true },
            { text: `金额: ${formatAccountingNumber(hoverInfo.value, fc.numberFormat, { unit: model.unit, compact: false })}`, color: palette.primary },
            { text: `占比: ${formatPct(hoverInfo.share, 1)}` }
          ]}
        />
      )}

      <ChartFooter sourceNote={fc.sourceNote} footnote={fc.footnote} palette={palette} height={H} />
    </svg>
  )
}

// ---------------------------------------------------------------------------
// 3. 同业估值散点四象限图（Peer Scatter + OLS 回归线 R²）
// ---------------------------------------------------------------------------

export function PeerScatterChartSvg({ model, palette, svgRef, highlightedId, onSelectItem }: InstitutionalChartProps) {
  const [hoverId, setHoverId] = useState<string | null>(null)
  const inp = model.scatter ?? defaultPeerScatterInput()
  const fc = model.formatConfig ?? defaultFormatConfig()
  const sc = computePeerScatter(inp)
  const { W, H } = getChartDimensions(model.aspectRatio)
  const auto = generateDeterministicInsights(model)
  const actionText = model.actionTitle?.trim() || auto.actionTitle
  const headH = getHeaderHeight(model.showActionTitle ?? true, actionText)

  const padL = 70
  const padR = 38
  const padT = headH + 26
  const padB = 62
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const mapX = (x: number) => padL + ((x - sc.minX) / Math.max(1e-6, sc.maxX - sc.minX)) * plotW
  const mapY = (y: number) => padT + ((sc.maxY - y) / Math.max(1e-6, sc.maxY - sc.minY)) * plotH
  const meanXPos = mapX(sc.meanX)
  const meanYPos = mapY(sc.meanY)
  const hovered = hoverId ? sc.points.find((p) => p.id === hoverId) ?? null : null

  return (
    <svg ref={svgRef} className="fin-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="同业估值与盈利散点四象限图">
      {!fc.transparentExport && <rect x={0} y={0} width={W} height={H} fill="#ffffff" />}
      <IbcsDefs palette={palette} />
      <ChartHeader
        title={model.title || `同业对标：${inp.xLabel} vs ${inp.yLabel}`}
        subtitle={`行业均值 (${sc.meanX.toFixed(1)}${inp.xUnit}, ${sc.meanY.toFixed(1)}${inp.yUnit})${sc.rSquared !== null ? ` · OLS 拟合 R² = ${(sc.rSquared * 100).toFixed(1)}%` : ""}`}
        actionTitle={actionText}
        showActionTitle={model.showActionTitle ?? true}
        palette={palette}
        width={W}
      />

      {/* 网格与刻度 */}
      {niceTicks(sc.minY, sc.maxY, 5).map((t) => {
        const y = mapY(t)
        if (y < padT - 2 || y > padT + plotH + 2) return null
        return (
          <g key={`sy-${t}`}>
            {fc.showGridlines && <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={palette.grid} strokeDasharray="3 3" />}
            <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
              {`${t.toFixed(1)}${inp.yUnit}`}
            </text>
          </g>
        )
      })}
      {niceTicks(sc.minX, sc.maxX, 6).map((t) => {
        const x = mapX(t)
        if (x < padL - 2 || x > W - padR + 2) return null
        return (
          <text key={`sx-${t}`} x={x} y={padT + plotH + 18} textAnchor="middle" fontSize={10} fill={palette.muted} style={{ fontVariantNumeric: "tabular-nums" }}>
            {`${t.toFixed(0)}${inp.xUnit}`}
          </text>
        )
      })}

      {/* 行业均值四象限十字虚线 */}
      <line x1={meanXPos} y1={padT} x2={meanXPos} y2={padT + plotH} stroke={palette.neutral} strokeDasharray="5 4" strokeWidth={1.2} opacity={0.75} />
      <line x1={padL} y1={meanYPos} x2={W - padR} y2={meanYPos} stroke={palette.neutral} strokeDasharray="5 4" strokeWidth={1.2} opacity={0.75} />
      <text x={W - padR - 4} y={padT + 14} textAnchor="end" fontSize={9.2} fill={palette.muted}>高盈利 · 高估值</text>
      <text x={W - padR - 4} y={padT + plotH - 8} textAnchor="end" fontSize={9.2} fontWeight={600} fill={palette.positive}>高盈利 · 相对低估（性价比区）</text>

      {/* OLS 线性回归线 */}
      {inp.showRegression && sc.slope !== null && sc.intercept !== null && (() => {
        const y0 = sc.slope * sc.minX + sc.intercept
        const y1 = sc.slope * sc.maxX + sc.intercept
        const clampY = (y: number) => Math.max(padT, Math.min(padT + plotH, mapY(y)))
        return (
          <line
            x1={mapX(sc.minX)}
            y1={clampY(y0)}
            x2={mapX(sc.maxX)}
            y2={clampY(y1)}
            stroke={palette.accent}
            strokeWidth={1.8}
            strokeDasharray="6 3"
            opacity={0.85}
          />
        )
      })()}

      {/* 同业散点与标签 */}
      {sc.points.map((pt) => {
        const cx = mapX(pt.x)
        const cy = mapY(pt.y)
        const r = Math.min(13, Math.max(5.5, (pt.size ?? 9) * 0.65))
        const isTarget = Boolean(pt.isTarget)
        const focused = hoverId === pt.id || highlightedId === pt.id
        return (
          <g
            key={pt.id}
            style={{ cursor: "pointer" }}
            onMouseEnter={() => setHoverId(pt.id)}
            onMouseLeave={() => setHoverId(null)}
            onClick={() => onSelectItem?.(pt.id)}
          >
            <circle
              cx={cx}
              cy={cy}
              r={isTarget ? r + 2 : r}
              fill={isTarget ? palette.negative : palette.primary}
              fillOpacity={isTarget ? 0.94 : 0.78}
              stroke={focused ? palette.ink : "#ffffff"}
              strokeWidth={isTarget || focused ? 2 : 1.4}
            />
            {fc.labelMode !== "none" && (
              <text
                x={cx}
                y={cy - r - 5}
                textAnchor="middle"
                fontSize={isTarget ? 10.8 : 9.8}
                fontWeight={isTarget ? 700 : 600}
                fill={isTarget ? palette.negative : palette.ink}
              >
                {pt.label}
              </text>
            )}
          </g>
        )
      })}

      {/* 坐标轴 */}
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.1} />
      <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH} stroke={palette.ink} strokeWidth={1.1} />
      <text x={padL + plotW / 2} y={H - 22} textAnchor="middle" fontSize={10.5} fill={palette.muted}>
        {`${inp.xLabel} (${inp.xUnit})`}
      </text>

      {hovered && (
        <SvgTooltipBox
          x={mapX(hovered.x)}
          y={mapY(hovered.y)}
          chartWidth={W}
          minY={padT + 4}
          palette={palette}
          lines={[
            { text: hovered.isTarget ? `★ ${hovered.label}（目标）` : hovered.label, bold: true, color: hovered.isTarget ? palette.negative : palette.ink },
            { text: `${inp.xLabel}: ${hovered.x.toFixed(1)}${inp.xUnit}` },
            { text: `${inp.yLabel}: ${hovered.y.toFixed(2)}${inp.yUnit}`, color: palette.primary }
          ]}
        />
      )}

      <ChartFooter sourceNote={fc.sourceNote} footnote={fc.footnote} palette={palette} height={H} />
    </svg>
  )
}
