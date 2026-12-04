import { useMemo } from "react"
import {
  buildKMapLayout,
  KMAP_LOOP_PALETTE,
  type ImplicantGroup,
  type KMapSlice,
  type LogicCell,
  type VarCount
} from "../../digital/booleanEngine"

interface KarnaughMapViewProps {
  varCount: VarCount
  variableLabels?: readonly string[]
  cells: readonly LogicCell[]
  groups: readonly ImplicantGroup[]
  activeMinterm: number
  highlightedGroupId: string | null
  onToggleCell: (minterm: number) => void
  onSelectMinterm: (minterm: number) => void
}

function sliceBorderPath(slice: KMapSlice, cellSize: number, inset: number): string {
  const x1 = slice.colStart * cellSize + (slice.openLeft ? -2 : inset)
  const y1 = slice.rowStart * cellSize + (slice.openTop ? -2 : inset)
  const x2 = (slice.colStart + slice.colSpan) * cellSize - (slice.openRight ? -2 : inset)
  const y2 = (slice.rowStart + slice.rowSpan) * cellSize - (slice.openBottom ? -2 : inset)
  const r = 8

  const tl = !slice.openTop && !slice.openLeft ? r : 0
  const tr = !slice.openTop && !slice.openRight ? r : 0
  const br = !slice.openBottom && !slice.openRight ? r : 0
  const bl = !slice.openBottom && !slice.openLeft ? r : 0

  return [
    `M ${x1 + tl} ${y1}`,
    `H ${x2 - tr}`,
    tr ? `Q ${x2} ${y1} ${x2} ${y1 + tr}` : `L ${x2} ${y1}`,
    `V ${y2 - br}`,
    br ? `Q ${x2} ${y2} ${x2 - br} ${y2}` : `L ${x2} ${y2}`,
    `H ${x1 + bl}`,
    bl ? `Q ${x1} ${y2} ${x1} ${y2 - bl}` : `L ${x1} ${y2}`,
    `V ${y1 + tl}`,
    tl ? `Q ${x1} ${y1} ${x1 + tl} ${y1}` : `L ${x1} ${y1}`,
    "Z"
  ].join(" ")
}

export function KarnaughMapView({
  varCount,
  variableLabels,
  cells,
  groups,
  activeMinterm,
  highlightedGroupId,
  onToggleCell,
  onSelectMinterm
}: KarnaughMapViewProps) {
  const layout = useMemo(() => buildKMapLayout(varCount), [varCount])
  const cellSize = varCount === 4 ? 54 : varCount === 3 ? 58 : 72
  const rows = layout.rowCodes.length
  const cols = layout.colCodes.length
  const gridWidth = cols * cellSize
  const gridHeight = rows * cellSize

  const rowVars = useMemo(() => {
    if (!variableLabels || variableLabels.length < varCount) return layout.rowVars
    return variableLabels.slice(0, layout.rowVars.length)
  }, [layout.rowVars, varCount, variableLabels])

  const colVars = useMemo(() => {
    if (!variableLabels || variableLabels.length < varCount) return layout.colVars
    return variableLabels.slice(layout.rowVars.length, varCount)
  }, [layout.colVars, layout.rowVars.length, varCount, variableLabels])

  return (
    <div className="dl-kmap-shell">
      <div
        className="dl-kmap-frame"
        style={{
          gridTemplateColumns: `54px ${gridWidth}px`,
          gridTemplateRows: `34px ${gridHeight}px`
        }}
      >
        <div className="dl-kmap-corner" aria-hidden="true">
          <svg viewBox="0 0 54 34" className="dl-kmap-corner-svg">
            <line x1="2" y1="2" x2="52" y2="32" stroke="var(--color-border)" strokeWidth="1" />
          </svg>
          <span className="dl-kmap-corner-col">{colVars.join("")}</span>
          <span className="dl-kmap-corner-row">{rowVars.join("")}</span>
        </div>

        <div
          className="dl-kmap-col-headers"
          style={{ gridTemplateColumns: `repeat(${cols}, ${cellSize}px)` }}
        >
          {layout.colCodes.map((code) => (
            <span key={code} className="dl-kmap-code">{code}</span>
          ))}
        </div>

        <div
          className="dl-kmap-row-headers"
          style={{ gridTemplateRows: `repeat(${rows}, ${cellSize}px)` }}
        >
          {layout.rowCodes.map((code) => (
            <span key={code} className="dl-kmap-code">{code}</span>
          ))}
        </div>

        <div className="dl-kmap-grid-area" style={{ width: gridWidth, height: gridHeight }}>
          <div
            className="dl-kmap-cells"
            style={{
              gridTemplateColumns: `repeat(${cols}, ${cellSize}px)`,
              gridTemplateRows: `repeat(${rows}, ${cellSize}px)`
            }}
            role="grid"
            aria-label={`${varCount} 变量卡诺图`}
          >
            {layout.grid.flatMap((rowMinterms, rIdx) =>
              rowMinterms.map((m, cIdx) => {
                const value = cells[m] ?? 0
                const isActive = m === activeMinterm
                return (
                  <button
                    key={m}
                    type="button"
                    className="dl-kmap-cell"
                    data-value={String(value)}
                    data-active={isActive ? "true" : "false"}
                    data-minterm={m}
                    aria-label={`最小项 m${m}，当前值 ${value}，点击切换`}
                    title={`m${m} (${layout.rowCodes[rIdx]}${layout.colCodes[cIdx]}) · 点击翻转输出并重绘`}
                    onClick={() => {
                      onToggleCell(m)
                      onSelectMinterm(m)
                    }}
                  >
                    <span className="dl-kmap-cell-index">m{m}</span>
                    <span className="dl-kmap-cell-value">{value === "X" ? "×" : value}</span>
                  </button>
                )
              })
            )}
          </div>

          <svg
            className="dl-kmap-loops"
            width={gridWidth}
            height={gridHeight}
            viewBox={`0 0 ${gridWidth} ${gridHeight}`}
            aria-hidden="true"
          >
            {groups.map((group, gIdx) => {
              const color = KMAP_LOOP_PALETTE[group.colorIndex % KMAP_LOOP_PALETTE.length]
              const inset = 4.5 + (gIdx % 3) * 3
              const dimmed = highlightedGroupId !== null && highlightedGroupId !== group.id
              const emphasized = highlightedGroupId === group.id
              return (
                <g
                  key={group.id}
                  opacity={dimmed ? 0.2 : 1}
                  style={{ transition: "opacity 140ms ease" }}
                >
                  {group.kmapSlices.map((slice, sIdx) => (
                    <path
                      key={sIdx}
                      d={sliceBorderPath(slice, cellSize, inset)}
                      fill={emphasized ? color.fill.replace("11%", "22%") : color.fill}
                      stroke={color.stroke}
                      strokeWidth={emphasized ? 2.3 : 1.6}
                      strokeDasharray={
                        slice.openTop || slice.openBottom || slice.openLeft || slice.openRight
                          ? "5 3"
                          : undefined
                      }
                    />
                  ))}
                </g>
              )
            })}
          </svg>
        </div>
      </div>

      <p className="dl-kmap-hint">点击方格翻转 0 / 1，将自动同步重绘电路</p>
    </div>
  )
}
