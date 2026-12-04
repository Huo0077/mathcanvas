import type { FinancePalette } from "../../finance/financeEngine"
import type { FinanceAnnotation } from "../../finance/financeInstitutionalEngine"
import { truncateLabel } from "./financeSvgLayout"

/** 共享 IBCS 矢量定义：斜纹预测填充（FC Hatched）与 think-cell 风格箭头 */
export function IbcsDefs({ palette }: { palette: FinancePalette }) {
  return (
    <defs>
      <pattern id="fin-hatch-fc" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="7" height="7" fill="#ffffff" />
        <line x1="0" y1="0" x2="0" y2="7" stroke={palette.primary} strokeWidth="2.4" />
      </pattern>
      <marker
        id="fin-arrow-head"
        viewBox="0 0 10 10"
        refX="8"
        refY="5"
        markerWidth="6.5"
        markerHeight="6.5"
        orient="auto-start-reverse"
      >
        <path d="M 1 1.5 L 8.5 5 L 1 8.5 z" fill={palette.total} />
      </marker>
    </defs>
  )
}

export function ChartHeader({
  title,
  subtitle,
  actionTitle,
  showActionTitle = true,
  palette,
  width
}: {
  title: string
  subtitle: string
  actionTitle?: string
  showActionTitle?: boolean
  palette: FinancePalette
  width: number
}) {
  const hasAction = showActionTitle && Boolean(actionTitle && actionTitle.trim())
  const dividerY = hasAction ? 84 : 58
  return (
    <g>
      <text x={28} y={28} fontSize={15.5} fontWeight={700} fill={palette.ink}>
        {title}
      </text>
      <text x={28} y={46} fontSize={11} fill={palette.muted}>
        {subtitle}
      </text>
      {hasAction && (
        <g>
          <rect
            x={28}
            y={54}
            width={width - 56}
            height={23}
            rx={4}
            fill={palette.primarySoft}
          />
          <rect x={28} y={54} width={3.5} height={23} rx={1.5} fill={palette.primary} />
          <text x={39} y={69.5} fontSize={11} fontWeight={600} fill={palette.ink}>
            {truncateLabel(actionTitle!.trim(), Math.floor((width - 96) / 11))}
          </text>
        </g>
      )}
      <line x1={28} y1={dividerY} x2={width - 28} y2={dividerY} stroke={palette.grid} strokeWidth={1} />
    </g>
  )
}

/** 机构级规范页脚：左下角资料来源与脚注（导出 SVG / PNG 完整保留） */
export function ChartFooter({
  sourceNote,
  footnote,
  palette,
  height
}: {
  sourceNote?: string
  footnote?: string
  palette: FinancePalette
  height: number
}) {
  const parts: string[] = []
  if (sourceNote && sourceNote.trim()) parts.push(sourceNote.trim())
  if (footnote && footnote.trim()) parts.push(footnote.trim())
  if (parts.length === 0) return null
  return (
    <text x={28} y={height - 6} fontSize={8.8} fill={palette.muted} opacity={0.85}>
      {parts.join("  ｜  ")}
    </text>
  )
}

/** 通用直角坐标系标注层（参考线 / 预测区阴影带 / 业务批注） */
export function ChartAnnotationsOverlay({
  annotations,
  padL,
  padT,
  plotW,
  plotH,
  slotCount,
  mapLeftY,
  mapRightY,
  palette
}: {
  annotations?: readonly FinanceAnnotation[]
  padL: number
  padT: number
  plotW: number
  plotH: number
  slotCount: number
  mapLeftY: (v: number) => number
  mapRightY?: (v: number) => number
  palette: FinancePalette
}) {
  if (!annotations || annotations.length === 0) return null
  const slotW = plotW / Math.max(1, slotCount)
  return (
    <g>
      {annotations.map((ann) => {
        if (ann.kind === "band" && slotCount > 0) {
          const i0 = Math.max(0, Math.min(slotCount - 1, ann.startIndex))
          const i1 = Math.max(i0, Math.min(slotCount - 1, ann.endIndex))
          const x0 = padL + i0 * slotW
          const w = (i1 - i0 + 1) * slotW
          return (
            <g key={ann.id}>
              <rect x={x0} y={padT} width={w} height={plotH} fill={palette.neutral} fillOpacity={0.07} />
              <line x1={x0} y1={padT} x2={x0} y2={padT + plotH} stroke={palette.neutral} strokeDasharray="4 3" strokeWidth={1.1} opacity={0.6} />
              <text x={x0 + w / 2} y={padT + 13} textAnchor="middle" fontSize={9.5} fontWeight={600} fill={palette.muted}>
                {ann.label}
              </text>
            </g>
          )
        }
        if (ann.kind === "refline") {
          const y = ann.axis === "right" && mapRightY ? mapRightY(ann.value) : mapLeftY(ann.value)
          if (y < padT - 4 || y > padT + plotH + 4) return null
          const color = ann.axis === "right" ? palette.accent : palette.negative
          const labelText = truncateLabel(ann.label, 14)
          const badgeW = Math.min(126, Math.max(66, labelText.length * 9 + 18))
          const badgeX = padL + 6
          return (
            <g key={ann.id}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke={color} strokeWidth={1.4} strokeDasharray="5 3" />
              <rect x={badgeX} y={y - 18} width={badgeW} height={16} rx={3} fill="#ffffff" fillOpacity={0.94} stroke={color} strokeWidth={0.9} />
              <text x={badgeX + badgeW / 2} y={y - 7} textAnchor="middle" fontSize={9.2} fontWeight={700} fill={color}>
                {labelText}
              </text>
            </g>
          )
        }
        if (ann.kind === "callout" && slotCount > 0) {
          const idx = Math.max(0, Math.min(slotCount - 1, ann.targetIndex))
          const cx = padL + idx * slotW + slotW / 2
          const boxW = Math.min(148, Math.max(76, ann.text.length * 10 + 16))
          const bx = Math.max(padL + 4, Math.min(padL + plotW - boxW - 4, cx - boxW / 2))
          const by = padT + 18
          return (
            <g key={ann.id}>
              <line x1={cx} y1={by + 20} x2={cx} y2={padT + plotH * 0.42} stroke={palette.total} strokeWidth={1.1} strokeDasharray="2 2" />
              <rect x={bx} y={by} width={boxW} height={20} rx={4} fill={palette.total} />
              <text x={bx + boxW / 2} y={by + 13.5} textAnchor="middle" fontSize={9.5} fontWeight={600} fill="#ffffff">
                {truncateLabel(ann.text, 14)}
              </text>
            </g>
          )
        }
        return null
      })}
    </g>
  )
}

/** think-cell 风格 Y 轴断轴锯齿标记 */
export function AxisBreakZigzag({ x, y, palette }: { x: number; y: number; palette: FinancePalette }) {
  return (
    <g>
      <rect x={x - 7} y={y - 6} width={14} height={12} fill="#ffffff" />
      <path
        d={`M ${x - 6} ${y - 4} L ${x + 6} ${y - 1} M ${x - 6} ${y + 1} L ${x + 6} ${y + 4}`}
        fill="none"
        stroke={palette.ink}
        strokeWidth={1.3}
      />
    </g>
  )
}

/** 轻量悬浮 SVG Tooltip，自动防止超出画布左右边界 */
export function SvgTooltipBox({
  x,
  y,
  lines,
  palette,
  chartWidth,
  minY = 64
}: {
  x: number
  y: number
  lines: { text: string; bold?: boolean; color?: string }[]
  palette: FinancePalette
  chartWidth: number
  minY?: number
}) {
  const maxLen = Math.max(8, ...lines.map((l) => l.text.length))
  const boxW = Math.min(230, Math.max(122, maxLen * 8.2 + 22))
  const boxH = 14 + lines.length * 16
  const clampedX = Math.max(16, Math.min(chartWidth - boxW - 16, x + 12 > chartWidth - boxW - 16 ? x - boxW - 12 : x + 12))
  const clampedY = Math.max(minY, y - boxH / 2)

  return (
    <g style={{ pointerEvents: "none" }}>
      <rect
        x={clampedX}
        y={clampedY}
        width={boxW}
        height={boxH}
        rx={6}
        fill="#ffffff"
        fillOpacity={0.96}
        stroke={palette.grid}
        strokeWidth={1.2}
      />
      {lines.map((line, i) => (
        <text
          key={i}
          x={clampedX + 10}
          y={clampedY + 18 + i * 16}
          fontSize={10.5}
          fontWeight={line.bold ? 700 : 500}
          fill={line.color ?? palette.ink}
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {line.text}
        </text>
      ))}
    </g>
  )
}
