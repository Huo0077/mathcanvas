import type { ImplicantGroup, LogicAnalysis } from "./booleanEngine"
import { EXPORT_MATH_FONT_FAMILY } from "../mathLabelTypography"

export type CircuitTopology = "and-or" | "nand" | "or-and" | "nor"
export type GateSymbolStandard = "ansi" | "gb"
export type GateKind = "AND" | "OR" | "NOT" | "NAND" | "NOR" | "CONST0" | "CONST1"

export interface Point2 {
  x: number
  y: number
}

export interface CircuitBusRail {
  id: string
  variable: string
  negated: boolean
  varIndex: number
  x: number
  yTop: number
  yBottom: number
  /** 如果是反相轨道，记录顶部反相门的位置与门型 */
  inverter?: {
    gateId: string
    kind: "NOT" | "NAND" | "NOR"
    x: number
    y: number
    width: number
    height: number
    fromX: number
  }
}

export interface CircuitGateNode {
  id: string
  kind: GateKind
  stage: 1 | 2
  x: number
  y: number
  width: number
  height: number
  inputPins: { x: number; y: number; sourceId: string }[]
  outputPin: Point2
  label?: string
  groupId?: string
}

export interface CircuitWire {
  id: string
  sourceId: string
  points: Point2[]
  junctionDot?: Point2
  groupId?: string
}

export interface CircuitSchematic {
  topology: CircuitTopology
  width: number
  height: number
  variables: string[]
  rails: CircuitBusRail[]
  gates: CircuitGateNode[]
  wires: CircuitWire[]
  outputSourceId: string
  outputPin: Point2
  expressionLabel: string
  gateCount: number
}

export interface LiveCircuitSignals {
  /** sourceId (如 rail:A, rail:A', gate-id, const:0/1) -> 0 | 1 */
  values: Record<string, 0 | 1>
  output: 0 | 1
}

function gateHeightForInputs(inputCount: number): number {
  return Math.max(40, inputCount * 15 + 14)
}

function pinOffsets(height: number, count: number): number[] {
  if (count <= 1) return [height / 2]
  const margin = Math.min(12, height * 0.22)
  const usable = height - margin * 2
  return Array.from({ length: count }, (_, i) => margin + (usable * i) / (count - 1))
}

function railKey(variable: string, negated: boolean): string {
  return negated ? `rail:${variable}'` : `rail:${variable}`
}

/**
 * 确定性门级综合 + 教科书级总线正交布局：
 * - 左侧纵向总线轨道（原变量 + 按需生成的反相轨道，无交叉乱线）；
 * - 中部一级门列（与门/与非门/或门/或非门）；
 * - 右侧二级输出门与输出端 Y，通道内按对称偏移排布正交连线。
 */
export function synthesizeCircuit(
  analysis: LogicAnalysis,
  topology: CircuitTopology
): CircuitSchematic {
  const isPosFamily = topology === "or-and" || topology === "nor"
  const isUniversal = topology === "nand" || topology === "nor"
  const groups: ImplicantGroup[] = isPosFamily ? analysis.posGroups : analysis.sopGroups
  const expressionLabel = isPosFamily ? analysis.posExpression : analysis.sopExpression
  const vars = analysis.variables

  // 常数电路：Y = 0 或 Y = 1
  const isConst0 = (!isPosFamily && groups.length === 0) || (isPosFamily && groups.length === 1 && groups[0].literals.length === 0)
  const isConst1 = (isPosFamily && groups.length === 0) || (!isPosFamily && groups.length === 1 && groups[0].literals.length === 0)

  if (isConst0 || isConst1) {
    const kind: GateKind = isConst1 ? "CONST1" : "CONST0"
    const sourceId = isConst1 ? "const:1" : "const:0"
    const gate: CircuitGateNode = {
      id: sourceId,
      kind,
      stage: 2,
      x: 190,
      y: 95,
      width: 58,
      height: 40,
      inputPins: [],
      outputPin: { x: 248, y: 115 },
      label: isConst1 ? "1" : "0"
    }
    return {
      topology,
      width: 460,
      height: 230,
      variables: vars,
      rails: [],
      gates: [gate],
      wires: [
        {
          id: "wire-const-out",
          sourceId,
          points: [
            { x: 248, y: 115 },
            { x: 356, y: 115 }
          ]
        }
      ],
      outputSourceId: sourceId,
      outputPin: { x: 356, y: 115 },
      expressionLabel: isConst1 ? "1" : "0",
      gateCount: 0
    }
  }

  // 规划每个 group 对应的 Stage 1 元素（门或直连轨道源）
  interface Stage1Item {
    group: ImplicantGroup
    directSource?: { variable: string; negated: boolean }
    gateKind?: GateKind
    gateInputs?: { variable: string; negated: boolean }[]
  }

  const stage1Kind: GateKind =
    topology === "and-or" ? "AND" : topology === "nand" ? "NAND" : topology === "or-and" ? "OR" : "NOR"
  const stage2Kind: GateKind =
    topology === "and-or" ? "OR" : topology === "nand" ? "NAND" : topology === "or-and" ? "AND" : "NOR"
  const inverterKind: "NOT" | "NAND" | "NOR" =
    topology === "nand" ? "NAND" : topology === "nor" ? "NOR" : "NOT"

  const stage1Items: Stage1Item[] = []
  let needStage2Gate: boolean
  let stage2GateKind: GateKind = stage2Kind

  if (groups.length === 1) {
    const g = groups[0]
    if (g.literals.length === 1) {
      // 单文字输出：A 或 A'
      stage1Items.push({
        group: g,
        directSource: { variable: g.literals[0].variable, negated: g.literals[0].negated }
      })
      needStage2Gate = false
    } else {
      // 单项多文字：如 ABC
      stage1Items.push({
        group: g,
        gateKind: stage1Kind,
        gateInputs: g.literals
      })
      // 全与非 / 全或非下，单项需要再接一级反相（NAND/NOR 自连）还原正逻辑
      if (isUniversal) {
        needStage2Gate = true
        stage2GateKind = inverterKind
      } else {
        needStage2Gate = false
      }
    }
  } else {
    // 多项：按德摩根规则构建两级门
    needStage2Gate = true
    stage2GateKind = stage2Kind
    for (const g of groups) {
      if (g.literals.length === 1) {
        const lit = g.literals[0]
        // 关键：在全与非 / 全或非下，单项进入最终 NAND/NOR 前必须取反（因为最终门本身带取反！）
        const negatedForFinal = isUniversal ? !lit.negated : lit.negated
        stage1Items.push({
          group: g,
          directSource: { variable: lit.variable, negated: negatedForFinal }
        })
      } else {
        stage1Items.push({
          group: g,
          gateKind: stage1Kind,
          gateInputs: g.literals
        })
      }
    }
  }

  // 统计哪些原变量/反相变量被实际引用
  const usedPos = new Set<string>()
  const usedNeg = new Set<string>()
  for (const item of stage1Items) {
    if (item.directSource) {
      if (item.directSource.negated) usedNeg.add(item.directSource.variable)
      else usedPos.add(item.directSource.variable)
    }
    if (item.gateInputs) {
      for (const lit of item.gateInputs) {
        if (lit.negated) usedNeg.add(lit.variable)
        else usedPos.add(lit.variable)
      }
    }
  }

  // 布局常数（全部整像素对齐，保证 SVG 线条与文字锐利）
  const topHeaderY = 42
  const invY = 74
  const invW = 30
  const invH = 22
  const busStartX = 46
  const varStepWithInv = 62
  const varStepPlain = 36

  // 构建左侧纵向总线轨道
  const rails: CircuitBusRail[] = []
  const railMap = new Map<string, CircuitBusRail>()
  let cursorX = busStartX
  const hasAnyInverter = usedNeg.size > 0

  vars.forEach((variable, varIndex) => {
    const needsInv = usedNeg.has(variable)
    const needsMain = usedPos.has(variable) || needsInv
    if (!needsMain) return

    const mainX = cursorX
    const mainRail: CircuitBusRail = {
      id: railKey(variable, false),
      variable,
      negated: false,
      varIndex,
      x: mainX,
      yTop: topHeaderY,
      yBottom: topHeaderY + 120
    }
    rails.push(mainRail)
    railMap.set(mainRail.id, mainRail)

    if (needsInv) {
      const invGateX = mainX + 10
      const negX = invGateX + invW + 10
      const negRail: CircuitBusRail = {
        id: railKey(variable, true),
        variable,
        negated: true,
        varIndex,
        x: negX,
        yTop: invY + invH / 2,
        yBottom: topHeaderY + 120,
        inverter: {
          gateId: `inv-${variable}`,
          kind: inverterKind,
          x: invGateX,
          y: invY,
          width: invW,
          height: invH,
          fromX: mainX
        }
      }
      rails.push(negRail)
      railMap.set(negRail.id, negRail)
      cursorX += varStepWithInv
    } else {
      cursorX += varStepPlain
    }
  })

  const busRightX = cursorX + 18
  const stage1X = Math.max(176, busRightX + 26)
  const stage1GateW = 64
  const stage1TopY = hasAnyInverter ? 116 : 74
  const rowGap = 24

  const gates: CircuitGateNode[] = []
  const wires: CircuitWire[] = []
  const stage1Outputs: { sourceId: string; y: number; fromX: number; groupId: string }[] = []

  let currentY = stage1TopY
  let maxTapY = stage1TopY + 24

  stage1Items.forEach((item, index) => {
    if (item.directSource) {
      const srcId = railKey(item.directSource.variable, item.directSource.negated)
      const rail = railMap.get(srcId)!
      const tapY = Math.round(currentY + 16)
      maxTapY = Math.max(maxTapY, tapY)
      stage1Outputs.push({
        sourceId: srcId,
        y: tapY,
        fromX: rail.x,
        groupId: item.group.id
      })
      currentY += 36 + rowGap * 0.5
      return
    }

    const inputs = item.gateInputs ?? []
    const h = gateHeightForInputs(inputs.length)
    const offsets = pinOffsets(h, inputs.length)
    const gateId = `s1-${index}`
    const inputPins = inputs.map((lit, pIdx) => {
      const srcId = railKey(lit.variable, lit.negated)
      const py = Math.round(currentY + offsets[pIdx])
      maxTapY = Math.max(maxTapY, py)
      return { x: stage1X, y: py, sourceId: srcId }
    })

    const outY = Math.round(currentY + h / 2)
    const gate: CircuitGateNode = {
      id: gateId,
      kind: item.gateKind!,
      stage: 1,
      x: stage1X,
      y: Math.round(currentY),
      width: stage1GateW,
      height: h,
      inputPins,
      outputPin: { x: stage1X + stage1GateW, y: outY },
      label: item.group.ascii,
      groupId: item.group.id
    }
    gates.push(gate)

    // 从总线轨道水平引出到 Stage 1 门输入脚
    inputPins.forEach((pin, pIdx) => {
      const rail = railMap.get(pin.sourceId)
      if (!rail) return
      wires.push({
        id: `w-${gateId}-in-${pIdx}`,
        sourceId: pin.sourceId,
        points: [
          { x: rail.x, y: pin.y },
          { x: pin.x, y: pin.y }
        ],
        junctionDot: { x: rail.x, y: pin.y },
        groupId: item.group.id
      })
    })

    stage1Outputs.push({
      sourceId: gateId,
      y: outY,
      fromX: gate.outputPin.x,
      groupId: item.group.id
    })

    currentY += h + rowGap
  })

  // 把每条总线轨道的底部裁剪到它实际被用到的最深 y 处（图面更利落）
  for (const rail of rails) {
    let deepest = rail.yTop + 26
    for (const w of wires) {
      if (w.sourceId === rail.id) {
        deepest = Math.max(deepest, w.points[0].y)
      }
    }
    for (const out of stage1Outputs) {
      if (out.sourceId === rail.id) {
        deepest = Math.max(deepest, out.y)
      }
    }
    if (!rail.negated) {
      const pairedNeg = railMap.get(railKey(rail.variable, true))
      if (pairedNeg?.inverter) {
        deepest = Math.max(deepest, Math.round(pairedNeg.inverter.y + pairedNeg.inverter.height / 2))
      }
    }
    rail.yBottom = Math.round(Math.max(deepest, Math.min(maxTapY, deepest)) + 10)
  }

  let outputSourceId: string
  let outputPin: Point2
  let totalWidth: number

  if (!needStage2Gate) {
    const only = stage1Outputs[0]
    outputSourceId = only.sourceId
    const outX = stage1X + stage1GateW + 96
    outputPin = { x: outX, y: only.y }
    wires.push({
      id: "w-direct-out",
      sourceId: only.sourceId,
      points: [
        { x: only.fromX, y: only.y },
        { x: outX, y: only.y }
      ],
      junctionDot: only.sourceId.startsWith("rail:") ? { x: only.fromX, y: only.y } : undefined,
      groupId: only.groupId
    })
    totalWidth = outX + 64
  } else {
    const s2Count = stage1Outputs.length
    const s2H = gateHeightForInputs(s2Count)
    const s2W = s2Count === 1 ? 52 : 68
    const centerY =
      (stage1Outputs[0].y + stage1Outputs[stage1Outputs.length - 1].y) / 2
    const s2Y = Math.round(Math.max(stage1TopY, centerY - s2H / 2))
    const channelGap = Math.max(54, s2Count * 14 + 28)
    const stage2X = Math.round(stage1X + stage1GateW + channelGap)
    const s2Offsets = pinOffsets(s2H, s2Count)
    const s2GateId = "s2-out"

    const s2Pins = stage1Outputs.map((out, idx) => ({
      x: stage2X,
      y: Math.round(s2Y + s2Offsets[idx]),
      sourceId: out.sourceId
    }))
    const s2OutY = Math.round(s2Y + s2H / 2)
    const s2Gate: CircuitGateNode = {
      id: s2GateId,
      kind: stage2GateKind,
      stage: 2,
      x: stage2X,
      y: s2Y,
      width: s2W,
      height: s2H,
      inputPins: s2Pins,
      outputPin: { x: stage2X + s2W, y: s2OutY }
    }
    gates.push(s2Gate)

    // 对称通道分配：靠上下两端的线走外侧、中间的线走内侧，彻底杜绝垂直重叠
    const midIdx = (s2Count - 1) / 2
    const baseChanStart = stage1X + stage1GateW + 18
    const trackSpacing = Math.max(10, Math.floor((channelGap - 34) / Math.max(1, Math.ceil(s2Count / 2))))

    stage1Outputs.forEach((out, idx) => {
      const target = s2Pins[idx]
      const distFromMid = Math.abs(idx - midIdx)
      const trackLevel = Math.round(Math.max(0, Math.ceil(midIdx) - distFromMid))
      const chanX = Math.round(baseChanStart + trackLevel * trackSpacing)
      const points: Point2[] =
        Math.abs(out.y - target.y) <= 1
          ? [
              { x: out.fromX, y: target.y },
              { x: target.x, y: target.y }
            ]
          : [
              { x: out.fromX, y: out.y },
              { x: chanX, y: out.y },
              { x: chanX, y: target.y },
              { x: target.x, y: target.y }
            ]
      wires.push({
        id: `w-s2-in-${idx}`,
        sourceId: out.sourceId,
        points,
        junctionDot: out.sourceId.startsWith("rail:") ? { x: out.fromX, y: out.y } : undefined,
        groupId: out.groupId
      })
    })

    const finalOutX = stage2X + s2W + 64
    outputSourceId = s2GateId
    outputPin = { x: finalOutX, y: s2OutY }
    wires.push({
      id: "w-final-out",
      sourceId: s2GateId,
      points: [
        { x: s2Gate.outputPin.x, y: s2OutY },
        { x: finalOutX, y: s2OutY }
      ]
    })
    totalWidth = finalOutX + 58
  }

  const maxGateBottom = gates.reduce((m, g) => Math.max(m, g.y + g.height), 0)
  const maxRailBottom = rails.reduce((m, r) => Math.max(m, r.yBottom), 0)
  const totalHeight = Math.max(230, Math.round(Math.max(maxGateBottom, maxRailBottom, outputPin.y) + 34))
  const inverterCount = rails.filter((r) => Boolean(r.inverter)).length

  return {
    topology,
    width: Math.max(460, totalWidth),
    height: totalHeight,
    variables: vars,
    rails,
    gates,
    wires,
    outputSourceId,
    outputPin,
    expressionLabel,
    gateCount: gates.length + inverterCount
  }
}

// ---------------------------------------------------------------------------
// 门级实时仿真求值（逐门、逐线计算当前电平 0 / 1）
// ---------------------------------------------------------------------------

function evalGateKind(kind: GateKind, inputs: (0 | 1)[]): 0 | 1 {
  switch (kind) {
    case "CONST0":
      return 0
    case "CONST1":
      return 1
    case "NOT":
      return inputs[0] ? 0 : 1
    case "AND":
      return inputs.every((v) => v === 1) ? 1 : 0
    case "OR":
      return inputs.some((v) => v === 1) ? 1 : 0
    case "NAND":
      return inputs.every((v) => v === 1) ? 0 : 1
    case "NOR":
      return inputs.some((v) => v === 1) ? 0 : 1
  }
}

export function evaluateCircuitSignals(
  schematic: CircuitSchematic,
  inputValues: readonly (0 | 1)[]
): LiveCircuitSignals {
  const values: Record<string, 0 | 1> = {
    "const:0": 0,
    "const:1": 1
  }

  for (const rail of schematic.rails) {
    const raw: 0 | 1 = inputValues[rail.varIndex] ? 1 : 0
    if (!rail.negated) {
      values[rail.id] = raw
    } else {
      const invKind = rail.inverter?.kind ?? "NOT"
      const invVal = evalGateKind(invKind, [raw, raw])
      values[rail.id] = invVal
      if (rail.inverter) {
        values[rail.inverter.gateId] = invVal
      }
    }
  }

  // 先 Stage 1 再 Stage 2 拓扑求值
  const ordered = [...schematic.gates].sort((a, b) => a.stage - b.stage)
  for (const gate of ordered) {
    const ins = gate.inputPins.map((pin) => values[pin.sourceId] ?? 0)
    values[gate.id] = evalGateKind(gate.kind, ins)
  }

  return {
    values,
    output: values[schematic.outputSourceId] ?? 0
  }
}

// ---------------------------------------------------------------------------
// 独立 SVG 几何路径（美标 ANSI/IEEE 与 国标 GB/IEC 60617 共用）
// ---------------------------------------------------------------------------

export function gateBodyPathAnsi(kind: GateKind, x: number, y: number, w: number, h: number): {
  bodyPath: string
  bubble?: { cx: number; cy: number; r: number }
} {
  const hasBubble = kind === "NOT" || kind === "NAND" || kind === "NOR"
  const r = Math.min(4.5, h * 0.14)
  const bw = hasBubble ? w - r * 2 : w
  const midY = y + h / 2

  if (kind === "NOT") {
    return {
      bodyPath: `M ${x} ${y} L ${x + bw} ${midY} L ${x} ${y + h} Z`,
      bubble: { cx: x + bw + r, cy: midY, r }
    }
  }
  if (kind === "AND" || kind === "NAND") {
    const halfH = h / 2
    const straight = Math.max(6, bw - halfH)
    return {
      bodyPath: `M ${x} ${y} L ${x + straight} ${y} A ${halfH} ${halfH} 0 0 1 ${x + straight} ${y + h} L ${x} ${y + h} Z`,
      bubble: hasBubble ? { cx: x + bw + r, cy: midY, r } : undefined
    }
  }
  if (kind === "OR" || kind === "NOR") {
    const curveIn = Math.min(12, bw * 0.22)
    return {
      bodyPath: `M ${x} ${y} Q ${x + bw * 0.58} ${y} ${x + bw} ${midY} Q ${x + bw * 0.58} ${y + h} ${x} ${y + h} Q ${x + curveIn} ${midY} ${x} ${y} Z`,
      bubble: hasBubble ? { cx: x + bw + r, cy: midY, r } : undefined
    }
  }
  return {
    bodyPath: `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`
  }
}

export function gbSymbolLabel(kind: GateKind): string {
  switch (kind) {
    case "AND":
    case "NAND":
      return "&"
    case "OR":
    case "NOR":
      return "≥1"
    case "NOT":
      return "1"
    case "CONST0":
      return "0"
    case "CONST1":
      return "1"
  }
}

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

/**
 * 导出独立、可直接放进论文 / PPT / Word 的矢量 SVG 电路图（含白底、清晰数学衬线字体、零 CSS 变量依赖）。
 */
export function exportCircuitSvg(
  schematic: CircuitSchematic,
  standard: GateSymbolStandard,
  signals?: LiveCircuitSignals
): string {
  const wireColor = (srcId: string) =>
    signals ? (signals.values[srcId] === 1 ? "#2563eb" : "#64748b") : "#334155"

  const parts: string[] = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${schematic.width}" height="${schematic.height}" viewBox="0 0 ${schematic.width} ${schematic.height}" role="img" aria-label="数字逻辑电路图">`
  )
  parts.push(`<rect width="${schematic.width}" height="${schematic.height}" fill="#ffffff" />`)

  // 总线轨道与顶部标签
  for (const rail of schematic.rails) {
    const color = wireColor(rail.id)
    if (rail.inverter) {
      const inv = rail.inverter
      const invMidY = Math.round(inv.y + inv.height / 2)
      const parentColor = wireColor(railKey(rail.variable, false))
      parts.push(
        `<line x1="${inv.fromX}" y1="${invMidY}" x2="${inv.x}" y2="${invMidY}" stroke="${parentColor}" stroke-width="1.7" />`,
        `<circle cx="${inv.fromX}" cy="${invMidY}" r="3" fill="${parentColor}" />`
      )
      if (standard === "ansi") {
        const shape = gateBodyPathAnsi(inv.kind, inv.x, inv.y, inv.width, inv.height)
        parts.push(`<path d="${shape.bodyPath}" fill="#ffffff" stroke="#1e293b" stroke-width="1.6" stroke-linejoin="round" />`)
        if (shape.bubble) {
          parts.push(`<circle cx="${shape.bubble.cx}" cy="${shape.bubble.cy}" r="${shape.bubble.r}" fill="#ffffff" stroke="#1e293b" stroke-width="1.5" />`)
        }
      } else {
        const r = 3.2
        parts.push(
          `<rect x="${inv.x}" y="${inv.y}" width="${inv.width - r * 2}" height="${inv.height}" rx="2" fill="#ffffff" stroke="#1e293b" stroke-width="1.6" />`,
          `<circle cx="${inv.x + inv.width - r}" cy="${invMidY}" r="${r}" fill="#ffffff" stroke="#1e293b" stroke-width="1.5" />`,
          `<text x="${Math.round(inv.x + (inv.width - r * 2) / 2)}" y="${invMidY + 4}" text-anchor="middle" fill="#1e293b" font-size="11" font-weight="600" font-family="${EXPORT_MATH_FONT_FAMILY}">${gbSymbolLabel(inv.kind)}</text>`
        )
      }
      parts.push(
        `<polyline points="${inv.x + inv.width},${invMidY} ${rail.x},${invMidY} ${rail.x},${rail.yBottom}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linejoin="round" />`
      )
    } else {
      parts.push(
        `<text x="${rail.x}" y="${rail.yTop - 12}" text-anchor="middle" fill="#1e293b" font-size="15" font-weight="500" font-style="italic" font-family="${EXPORT_MATH_FONT_FAMILY}">${escapeXml(rail.variable)}</text>`,
        `<circle cx="${rail.x}" cy="${rail.yTop}" r="3.5" fill="#ffffff" stroke="${color}" stroke-width="1.8" />`,
        `<line x1="${rail.x}" y1="${rail.yTop + 3.5}" x2="${rail.x}" y2="${rail.yBottom}" stroke="${color}" stroke-width="1.7" />`
      )
    }
  }

  // 连线与节点圆点
  for (const w of schematic.wires) {
    const color = wireColor(w.sourceId)
    const pts = w.points.map((p) => `${p.x},${p.y}`).join(" ")
    parts.push(`<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />`)
    if (w.junctionDot) {
      parts.push(`<circle cx="${w.junctionDot.x}" cy="${w.junctionDot.y}" r="3" fill="${color}" />`)
    }
  }

  // 逻辑门
  for (const gate of schematic.gates) {
    const midY = Math.round(gate.y + gate.height / 2)
    if (gate.kind === "CONST0" || gate.kind === "CONST1") {
      parts.push(
        `<rect x="${gate.x}" y="${gate.y}" width="${gate.width}" height="${gate.height}" rx="6" fill="#f8fafc" stroke="#1e293b" stroke-width="1.6" />`,
        `<text x="${Math.round(gate.x + gate.width / 2)}" y="${midY + 5}" text-anchor="middle" fill="#1e293b" font-size="15" font-weight="600" font-family="${EXPORT_MATH_FONT_FAMILY}">${gate.kind === "CONST1" ? "1" : "0"}</text>`
      )
      continue
    }
    const hasBubble = gate.kind === "NOT" || gate.kind === "NAND" || gate.kind === "NOR"
    if (standard === "ansi") {
      const shape = gateBodyPathAnsi(gate.kind, gate.x, gate.y, gate.width, gate.height)
      parts.push(`<path d="${shape.bodyPath}" fill="#ffffff" stroke="#1e293b" stroke-width="1.8" stroke-linejoin="round" />`)
      if (shape.bubble) {
        parts.push(`<circle cx="${shape.bubble.cx}" cy="${shape.bubble.cy}" r="${shape.bubble.r}" fill="#ffffff" stroke="#1e293b" stroke-width="1.6" />`)
      }
    } else {
      const r = hasBubble ? 4.2 : 0
      const bw = gate.width - r * 2
      parts.push(`<rect x="${gate.x}" y="${gate.y}" width="${bw}" height="${gate.height}" rx="3" fill="#ffffff" stroke="#1e293b" stroke-width="1.8" />`)
      if (hasBubble) {
        parts.push(`<circle cx="${gate.x + bw + r}" cy="${midY}" r="${r}" fill="#ffffff" stroke="#1e293b" stroke-width="1.6" />`)
      }
      parts.push(
        `<text x="${Math.round(gate.x + bw / 2)}" y="${midY + 5}" text-anchor="middle" fill="#1e293b" font-size="14" font-weight="600" font-family="${EXPORT_MATH_FONT_FAMILY}">${escapeXml(gbSymbolLabel(gate.kind))}</text>`
      )
    }
  }

  // 输出端子 Y
  const outColor = wireColor(schematic.outputSourceId)
  parts.push(
    `<circle cx="${schematic.outputPin.x}" cy="${schematic.outputPin.y}" r="4.5" fill="#ffffff" stroke="${outColor}" stroke-width="2" />`,
    `<text x="${schematic.outputPin.x + 12}" y="${schematic.outputPin.y + 5}" fill="#1e293b" font-size="16" font-weight="500" font-style="italic" font-family="${EXPORT_MATH_FONT_FAMILY}">Y</text>`
  )

  parts.push("</svg>")
  return parts.join("")
}
