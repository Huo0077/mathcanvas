interface TimingWaveformSvgProps {
  inputLabels: readonly string[]
  outputs: readonly { id: string; label: string; column: readonly (0 | 1)[] }[]
  rowCount: number
  activeRow: number
  onSelectRow: (row: number) => void
}

/**
 * 多输入多输出 WaveDrom 风格数字时序波形图：
 * 同屏展示全部输入信号与全部输出端口的高低电平跳变，点击任意时间槽即联动画布实时仿真。
 */
export function TimingWaveformSvg({
  inputLabels,
  outputs,
  rowCount,
  activeRow,
  onSelectRow
}: TimingWaveformSvgProps) {
  const n = inputLabels.length
  const visibleSteps = Math.min(rowCount, 16)
  const labelW = 42
  const stepW = visibleSteps > 8 ? 19 : visibleSteps > 4 ? 34 : 58
  const rowH = 28
  const wavePad = 5
  const topHeader = 22
  const totalRows = n + outputs.length
  const width = labelW + visibleSteps * stepW + 12
  const height = topHeader + Math.max(1, totalRows) * rowH + 10

  const buildBinaryPath = (values: readonly (0 | 1)[], rowY: number): string => {
    const yHigh = rowY + wavePad
    const yLow = rowY + rowH - wavePad
    const parts: string[] = []
    values.forEach((v, i) => {
      const x0 = labelW + i * stepW
      const x1 = x0 + stepW
      const y = v === 1 ? yHigh : yLow
      if (i === 0) {
        parts.push(`M ${x0} ${y}`)
      } else {
        const prevY = values[i - 1] === 1 ? yHigh : yLow
        if (prevY !== y) parts.push(`L ${x0} ${y}`)
      }
      parts.push(`L ${x1} ${y}`)
    })
    return parts.join(" ")
  }

  return (
    <div className="dl-wave-wrap" tabIndex={0} role="region" aria-label="多输出时序波形图">
      <svg
        className="dl-wave-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="数字逻辑输入输出波形图"
      >
        {Array.from({ length: visibleSteps }, (_, step) => {
          const x = labelW + step * stepW
          const active = step === activeRow
          return (
            <g key={step} className="dl-wave-slot" onClick={() => onSelectRow(step)}>
              <rect
                x={x}
                y={topHeader - 4}
                width={stepW}
                height={Math.max(1, totalRows) * rowH + 6}
                fill={active ? "rgb(37 99 235 / 9%)" : "transparent"}
              />
              <line
                x1={x}
                y1={topHeader}
                x2={x}
                y2={topHeader + Math.max(1, totalRows) * rowH}
                stroke="#e2e8f0"
                strokeWidth="1"
                strokeDasharray="2 3"
              />
              <text
                x={Math.round(x + stepW / 2)}
                y={14}
                textAnchor="middle"
                className="dl-wave-tick"
                fill={active ? "#1d4ed8" : "#64748b"}
              >
                {step}
              </text>
            </g>
          )
        })}

        {inputLabels.map((name, vIdx) => {
          const rowY = topHeader + vIdx * rowH
          const vals = Array.from({ length: visibleSteps }, (_, m) => ((m >> (n - 1 - vIdx)) & 1) as 0 | 1)
          return (
            <g key={`in-${name}-${vIdx}`}>
              <text x={labelW - 8} y={rowY + rowH / 2 + 4} textAnchor="end" className="dl-wave-label">
                {name}
              </text>
              <path
                d={buildBinaryPath(vals, rowY)}
                fill="none"
                stroke="#475569"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </g>
          )
        })}

        {outputs.map((out, oIdx) => {
          const rowY = topHeader + (n + oIdx) * rowH
          const vals = out.column.slice(0, visibleSteps)
          return (
            <g key={out.id}>
              <text x={labelW - 8} y={rowY + rowH / 2 + 4} textAnchor="end" className="dl-wave-label dl-wave-label-out">
                {out.label}
              </text>
              <path
                d={buildBinaryPath(vals, rowY)}
                fill="none"
                stroke="#2563eb"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
            </g>
          )
        })}
      </svg>
      <p className="dl-kmap-hint">
        点击任意时间格（0–{visibleSteps - 1}）联动画布电平
        {rowCount > visibleSteps ? `（共 ${rowCount} 步，显示前 16 步）` : ""}
      </p>
    </div>
  )
}
