/**
 * 可编辑数字电路图内核（支持多输入、多输出、拖拽布线、双向综合与反推分析）：
 * 1. CircuitGraph 图模型（INPUT / OUTPUT / CONST / AND / OR / NOT / NAND / NOR / XOR / XNOR）
 * 2. Kahn 拓扑排序实时求值（防组合环路死循环）与全真值表反推（任意多输入多输出）
 * 3. 多输出表达式综合 → 可编辑门级电路图（支持自定义变量名如 Cin, S, Cout, Y0..Y3）
 * 4. 经典多输出模板（半加器、全加器、2-4 译码器、二选一选择器、三人表决器、四变量化简）
 * 5. 正交曼哈顿连线路由 & 美标/国标独立 SVG 导出
 */

import {
  analyzeTruthTable,
  parseBooleanExpression,
  type LogicAnalysis,
  type LogicCell,
  type VarCount
} from "./booleanEngine"
import { EXPORT_MATH_FONT_FAMILY } from "../mathLabelTypography"
import type { CircuitTopology, GateSymbolStandard } from "./circuitSynthesizer"

export type CircuitNodeKind =
  | "INPUT"
  | "OUTPUT"
  | "CONST0"
  | "CONST1"
  | "AND"
  | "OR"
  | "NOT"
  | "NAND"
  | "NOR"
  | "XOR"
  | "XNOR"

export interface CircuitNode {
  id: string
  kind: CircuitNodeKind
  x: number
  y: number
  label: string
  inputCount: number
  /** 仅 INPUT 节点有效：实时仿真开关电平 */
  value?: 0 | 1
}

export interface CircuitEdge {
  id: string
  fromNodeId: string
  toNodeId: string
  toPinIndex: number
}

export interface CircuitGraph {
  nodes: CircuitNode[]
  edges: CircuitEdge[]
}

export interface Point2 {
  x: number
  y: number
}

export interface NodeMetrics {
  width: number
  height: number
  hasOutput: boolean
}

export interface PaletteItemSpec {
  kind: CircuitNodeKind
  label: string
  short: string
  category: "io" | "gate"
  defaultInputCount: number
}

export const PALETTE_ITEMS: readonly PaletteItemSpec[] = [
  { kind: "INPUT", label: "输入端", short: "IN", category: "io", defaultInputCount: 0 },
  { kind: "OUTPUT", label: "输出端", short: "OUT", category: "io", defaultInputCount: 1 },
  { kind: "CONST1", label: "高电平 1", short: "1", category: "io", defaultInputCount: 0 },
  { kind: "CONST0", label: "低电平 0", short: "0", category: "io", defaultInputCount: 0 },
  { kind: "AND", label: "与门", short: "AND", category: "gate", defaultInputCount: 2 },
  { kind: "OR", label: "或门", short: "OR", category: "gate", defaultInputCount: 2 },
  { kind: "NOT", label: "非门", short: "NOT", category: "gate", defaultInputCount: 1 },
  { kind: "NAND", label: "与非门", short: "NAND", category: "gate", defaultInputCount: 2 },
  { kind: "NOR", label: "或非门", short: "NOR", category: "gate", defaultInputCount: 2 },
  { kind: "XOR", label: "异或门", short: "XOR", category: "gate", defaultInputCount: 2 },
  { kind: "XNOR", label: "同或门", short: "XNOR", category: "gate", defaultInputCount: 2 }
]

export const GRID_SNAP = 8

export function snapToGrid(value: number): number {
  return Math.round(value / GRID_SNAP) * GRID_SNAP
}

/**
 * 所有器件高度与引脚纵向偏移均严格对齐 8px 网格：
 * - INPUT / OUTPUT / CONST / NOT：高 32，引脚在 +16；
 * - 2/3/4 输入门：高 48 / 64 / 80，输入脚依次在 +16, +32, +48, +64，输出脚在 +24 / +32 / +40。
 * 保证任意两器件之间都能精确拉出 0 像素折角的水平直线。
 */
export function nodeMetrics(node: Pick<CircuitNode, "kind" | "inputCount">): NodeMetrics {
  if (node.kind === "INPUT" || node.kind === "CONST0" || node.kind === "CONST1") {
    return { width: 64, height: 32, hasOutput: true }
  }
  if (node.kind === "OUTPUT") {
    return { width: 64, height: 32, hasOutput: false }
  }
  if (node.kind === "NOT") {
    return { width: 56, height: 32, hasOutput: true }
  }
  const pins = Math.max(2, node.inputCount)
  return { width: 72, height: (pins + 1) * 16, hasOutput: true }
}

export function getOutputPinPos(node: CircuitNode): Point2 | null {
  const m = nodeMetrics(node)
  if (!m.hasOutput) return null
  return { x: node.x + m.width, y: node.y + m.height / 2 }
}

export function getInputPinPos(node: CircuitNode, pinIndex: number): Point2 {
  const m = nodeMetrics(node)
  if (node.inputCount <= 1) {
    return { x: node.x, y: node.y + m.height / 2 }
  }
  return { x: node.x, y: node.y + (pinIndex + 1) * 16 }
}

export function nextLabelForKind(graph: CircuitGraph, kind: CircuitNodeKind): string {
  const existing = new Set(graph.nodes.map((n) => n.label))
  if (kind === "INPUT") {
    const preferred = ["A", "B", "C", "D", "E", "F"]
    for (const name of preferred) {
      if (!existing.has(name)) return name
    }
    let idx = 1
    while (existing.has(`X${idx}`)) idx += 1
    return `X${idx}`
  }
  if (kind === "OUTPUT") {
    if (!existing.has("Y")) return "Y"
    let idx = 0
    while (existing.has(`Y${idx}`)) idx += 1
    return `Y${idx}`
  }
  if (kind === "CONST1") return "1"
  if (kind === "CONST0") return "0"
  return kind
}

// ---------------------------------------------------------------------------
// 1. 门符号几何路径（美标 ANSI/IEEE + 国标 GB/IEC 60617，完整含 XOR / XNOR）
// ---------------------------------------------------------------------------

export function gateShapeAnsi(
  kind: CircuitNodeKind,
  x: number,
  y: number,
  w: number,
  h: number
): { bodyPath: string; extraArc?: string; bubble?: { cx: number; cy: number; r: number } } {
  const hasBubble = kind === "NOT" || kind === "NAND" || kind === "NOR" || kind === "XNOR"
  const r = Math.min(4.5, h * 0.13)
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
    const straight = Math.max(8, bw - halfH)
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
  if (kind === "XOR" || kind === "XNOR") {
    const shift = 6
    const bx = x + shift
    const innerW = bw - shift
    const curveIn = Math.min(11, innerW * 0.22)
    return {
      extraArc: `M ${x} ${y} Q ${x + curveIn} ${midY} ${x} ${y + h}`,
      bodyPath: `M ${bx} ${y} Q ${bx + innerW * 0.58} ${y} ${bx + innerW} ${midY} Q ${bx + innerW * 0.58} ${y + h} ${bx} ${y + h} Q ${bx + curveIn} ${midY} ${bx} ${y} Z`,
      bubble: hasBubble ? { cx: x + bw + r, cy: midY, r } : undefined
    }
  }
  return { bodyPath: `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z` }
}

export function gbGateSymbol(kind: CircuitNodeKind): string {
  switch (kind) {
    case "AND":
    case "NAND":
      return "&"
    case "OR":
    case "NOR":
      return "≥1"
    case "XOR":
    case "XNOR":
      return "=1"
    case "NOT":
      return "1"
    case "CONST1":
      return "1"
    case "CONST0":
      return "0"
    default:
      return kind
  }
}

// ---------------------------------------------------------------------------
// 2. 正交曼哈顿连线路由
// ---------------------------------------------------------------------------

export function routeOrthogonalWire(from: Point2, to: Point2, laneOffset = 0): Point2[] {
  if (Math.abs(from.y - to.y) <= 1 && to.x >= from.x) {
    return [{ x: from.x, y: to.y }, to]
  }
  if (to.x >= from.x + 22) {
    const rawMid = (from.x + to.x) / 2 + laneOffset * 8
    const clampedMid = Math.round(Math.max(from.x + 12, Math.min(to.x - 12, rawMid)))
    return [
      from,
      { x: clampedMid, y: from.y },
      { x: clampedMid, y: to.y },
      to
    ]
  }
  // 回绕连线：目标在左侧时上下绕开器件本体
  const outX = Math.round(from.x + 18)
  const inX = Math.round(to.x - 18)
  const detourY = Math.round(
    from.y <= to.y ? Math.min(from.y, to.y) - 34 - Math.abs(laneOffset) * 8 : Math.max(from.y, to.y) + 34 + Math.abs(laneOffset) * 8
  )
  return [
    from,
    { x: outX, y: from.y },
    { x: outX, y: detourY },
    { x: inX, y: detourY },
    { x: inX, y: to.y },
    to
  ]
}

// ---------------------------------------------------------------------------
// 3. 拓扑求值引擎与多输入多输出反推分析
// ---------------------------------------------------------------------------

export interface GraphEvaluation {
  /** nodeId -> 0 | 1 */
  nodeValues: Record<string, 0 | 1>
  /** 是否检测到组合环路 */
  hasCycle: boolean
}

function evalNodeFunction(kind: CircuitNodeKind, inputs: (0 | 1)[]): 0 | 1 {
  switch (kind) {
    case "CONST0":
      return 0
    case "CONST1":
      return 1
    case "OUTPUT":
      return inputs[0] ?? 0
    case "NOT":
      return (inputs[0] ?? 0) ? 0 : 1
    case "AND":
      return inputs.length > 0 && inputs.every((v) => v === 1) ? 1 : 0
    case "OR":
      return inputs.some((v) => v === 1) ? 1 : 0
    case "NAND":
      return inputs.length > 0 && inputs.every((v) => v === 1) ? 0 : 1
    case "NOR":
      return inputs.some((v) => v === 1) ? 0 : 1
    case "XOR":
      return (inputs.reduce<number>((acc, v) => acc ^ v, 0) & 1) as 0 | 1
    case "XNOR":
      return ((inputs.reduce<number>((acc, v) => acc ^ v, 0) & 1) === 0 ? 1 : 0)
    default:
      return 0
  }
}

export function evaluateCircuitGraph(
  graph: CircuitGraph,
  inputOverrides?: ReadonlyMap<string, 0 | 1>
): GraphEvaluation {
  const nodeMap = new Map<string, CircuitNode>()
  const inDegree = new Map<string, number>()
  const adj = new Map<string, string[]>()
  const incomingByNode = new Map<string, Map<number, string>>()

  for (const node of graph.nodes) {
    nodeMap.set(node.id, node)
    inDegree.set(node.id, 0)
    adj.set(node.id, [])
    incomingByNode.set(node.id, new Map())
  }

  for (const edge of graph.edges) {
    if (!nodeMap.has(edge.fromNodeId) || !nodeMap.has(edge.toNodeId)) continue
    incomingByNode.get(edge.toNodeId)!.set(edge.toPinIndex, edge.fromNodeId)
  }

  for (const [toId, pinMap] of incomingByNode) {
    const uniqueDeps = new Set(pinMap.values())
    inDegree.set(toId, uniqueDeps.size)
    for (const fromId of uniqueDeps) {
      adj.get(fromId)!.push(toId)
    }
  }

  const queue: string[] = []
  for (const [id, deg] of inDegree) {
    if (deg === 0) queue.push(id)
  }

  const order: string[] = []
  while (queue.length > 0) {
    const id = queue.shift()!
    order.push(id)
    for (const nextId of adj.get(id) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1
      inDegree.set(nextId, nextDeg)
      if (nextDeg === 0) queue.push(nextId)
    }
  }

  const hasCycle = order.length < graph.nodes.length
  const nodeValues: Record<string, 0 | 1> = {}

  const computeNode = (node: CircuitNode) => {
    if (node.kind === "INPUT") {
      nodeValues[node.id] = inputOverrides?.get(node.id) ?? (node.value ? 1 : 0)
      return
    }
    if (node.kind === "CONST0") {
      nodeValues[node.id] = 0
      return
    }
    if (node.kind === "CONST1") {
      nodeValues[node.id] = 1
      return
    }
    const pinMap = incomingByNode.get(node.id)!
    const count = Math.max(1, node.inputCount)
    const inputs: (0 | 1)[] = []
    for (let i = 0; i < count; i += 1) {
      const srcId = pinMap.get(i)
      inputs.push(srcId ? (nodeValues[srcId] ?? 0) : 0)
    }
    nodeValues[node.id] = evalNodeFunction(node.kind, inputs)
  }

  for (const id of order) {
    const node = nodeMap.get(id)
    if (node) computeNode(node)
  }
  // 存在环路时做一次兜底求值，避免界面崩溃
  if (hasCycle) {
    for (const node of graph.nodes) {
      if (!(node.id in nodeValues)) computeNode(node)
    }
  }

  return { nodeValues, hasCycle }
}

export interface OutputAnalysisItem {
  outputNodeId: string
  outputLabel: string
  /** 长度为 2^inputCount（当输入数 <= 6 时） */
  column: (0 | 1)[]
  /** 当输入数为 2~4 时自动生成卡诺图 + 最简 SOP/POS + 竞争冒险分析 */
  kmapAnalysis: LogicAnalysis | null
  /** 用真实输入变量名替换 A/B/C/D 后的可读表达式 */
  sopDisplay: string
  posDisplay: string
}

export interface CircuitTruthAnalysis {
  inputs: CircuitNode[]
  outputs: CircuitNode[]
  inputLabels: string[]
  /** 输入数过大（> 6）时跳过全量 2^n 穷举，避免卡顿 */
  tooManyInputs: boolean
  hasCycle: boolean
  rowCount: number
  outputAnalyses: OutputAnalysisItem[]
}

function remapExpressionVars(expr: string, realNames: string[]): string {
  // 先用占位符避免 "A"→"Cin" 后再把 "C" 误替换
  const placeholders = ["__V0__", "__V1__", "__V2__", "__V3__"]
  let out = expr
  const base = ["A", "B", "C", "D"]
  base.forEach((v, i) => {
    if (i < realNames.length) {
      out = out.replace(new RegExp(`\\b${v}(?='|\\b|[A-D])|${v}`, "g"), (m) => (m === v ? placeholders[i] : m))
    }
  })
  // 更安全：按字符逐一替换单个大写 A-D
  out = ""
  for (const ch of expr) {
    const idx = base.indexOf(ch)
    if (idx !== -1 && idx < realNames.length) {
      out += realNames[idx]
    } else {
      out += ch
    }
  }
  return out
}

function formatOneVarFormula(column: (0 | 1)[], varName: string): string {
  const [v0, v1] = column
  if (v0 === 0 && v1 === 0) return "0"
  if (v0 === 1 && v1 === 1) return "1"
  if (v0 === 0 && v1 === 1) return varName
  return `${varName}'`
}

export function sortTerminals(nodes: CircuitNode[]): CircuitNode[] {
  return [...nodes].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x))
}

export function analyzeCircuitGraph(graph: CircuitGraph): CircuitTruthAnalysis {
  const inputs = sortTerminals(graph.nodes.filter((n) => n.kind === "INPUT"))
  const outputs = sortTerminals(graph.nodes.filter((n) => n.kind === "OUTPUT"))
  const inputLabels = inputs.map((n) => n.label || n.id)
  const n = inputs.length

  const baseEval = evaluateCircuitGraph(graph)
  if (n > 6) {
    return {
      inputs,
      outputs,
      inputLabels,
      tooManyInputs: true,
      hasCycle: baseEval.hasCycle,
      rowCount: 0,
      outputAnalyses: outputs.map((out) => ({
        outputNodeId: out.id,
        outputLabel: out.label || out.id,
        column: [],
        kmapAnalysis: null,
        sopDisplay: "输入超过 6 个，仅实时仿真",
        posDisplay: "输入超过 6 个，仅实时仿真"
      }))
    }
  }

  const rowCount = n === 0 ? 1 : 1 << n
  const columns = new Map<string, (0 | 1)[]>()
  for (const out of outputs) columns.set(out.id, [])

  for (let row = 0; row < rowCount; row += 1) {
    const overrides = new Map<string, 0 | 1>()
    for (let i = 0; i < n; i += 1) {
      const bit = ((row >> (n - 1 - i)) & 1) as 0 | 1
      overrides.set(inputs[i].id, bit)
    }
    const ev = evaluateCircuitGraph(graph, overrides)
    for (const out of outputs) {
      columns.get(out.id)!.push(ev.nodeValues[out.id] ?? 0)
    }
  }

  const outputAnalyses: OutputAnalysisItem[] = outputs.map((out) => {
    const col = columns.get(out.id) ?? []
    if (n === 0) {
      const c = String(col[0] ?? 0)
      return {
        outputNodeId: out.id,
        outputLabel: out.label || out.id,
        column: col,
        kmapAnalysis: null,
        sopDisplay: c,
        posDisplay: c
      }
    }
    if (n === 1) {
      const expr = formatOneVarFormula(col, inputLabels[0])
      return {
        outputNodeId: out.id,
        outputLabel: out.label || out.id,
        column: col,
        kmapAnalysis: null,
        sopDisplay: expr,
        posDisplay: expr
      }
    }
    if (n >= 2 && n <= 4) {
      const kmap = analyzeTruthTable(col as LogicCell[], n as VarCount)
      return {
        outputNodeId: out.id,
        outputLabel: out.label || out.id,
        column: col,
        kmapAnalysis: kmap,
        sopDisplay: remapExpressionVars(kmap.sopExpression, inputLabels),
        posDisplay: remapExpressionVars(kmap.posExpression, inputLabels)
      }
    }
    // 5~6 变量：输出最小项简写（如 Σm(1,3,5...)）
    const ones = col.flatMap((v, idx) => (v === 1 ? [idx] : []))
    const notation = ones.length === 0 ? "0" : ones.length === rowCount ? "1" : `Σm(${ones.join(", ")})`
    return {
      outputNodeId: out.id,
      outputLabel: out.label || out.id,
      column: col,
      kmapAnalysis: null,
      sopDisplay: notation,
      posDisplay: notation
    }
  })

  return {
    inputs,
    outputs,
    inputLabels,
    tooManyInputs: false,
    hasCycle: baseEval.hasCycle,
    rowCount,
    outputAnalyses
  }
}

// ---------------------------------------------------------------------------
// 4. 多输出表达式综合 → 可编辑 CircuitGraph
// ---------------------------------------------------------------------------

export type MultiSynthResult =
  | { ok: true; graph: CircuitGraph }
  | { ok: false; error: string }

/**
 * 将单行或多行布尔表达式（例如 `S = A ^ B ^ C\nCout = AB + BC + AC` 或 `Y0 = A'B'; Y1 = A'B`）
 * 综合为可自由拖拽、连线编辑的多输入多输出门级电路图。
 */
export function synthesizeMultiOutputGraph(
  rawText: string,
  topology: CircuitTopology
): MultiSynthResult {
  const lines = rawText
    .split(/[\r\n;；]+/)
    .map((s) => s.trim())
    .filter(Boolean)

  if (lines.length === 0) {
    return { ok: false, error: "请输入至少一条布尔表达式，例如 Y = AB + BC。" }
  }

  const parsedEntries: { outputName: string; analysis: LogicAnalysis }[] = []
  let maxVars: VarCount = 2

  // 第一轮解析每条表达式以确定统一输入数
  const preliminary: { outputName: string; rhs: string; minVars: VarCount }[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const eqMatch = /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(line)
    const outputName = eqMatch ? eqMatch[1] : lines.length === 1 ? "Y" : `Y${i}`
    const rhs = eqMatch ? eqMatch[2].trim() : line
    const probe = parseBooleanExpression(rhs)
    if (!probe.ok) {
      return { ok: false, error: `第 ${i + 1} 行（${outputName}）：${probe.error}` }
    }
    if (probe.varCount > maxVars) maxVars = probe.varCount
    preliminary.push({ outputName, rhs, minVars: probe.varCount })
  }

  for (const item of preliminary) {
    const res = parseBooleanExpression(item.rhs, maxVars)
    if (!res.ok) return { ok: false, error: res.error }
    parsedEntries.push({
      outputName: item.outputName,
      analysis: analyzeTruthTable(res.cells, maxVars)
    })
  }

  return buildGraphFromAnalyses(parsedEntries, maxVars, topology)
}

export function buildGraphFromAnalyses(
  entries: { outputName: string; analysis: LogicAnalysis }[],
  varCount: VarCount,
  topology: CircuitTopology,
  customInputNames?: string[]
): { ok: true; graph: CircuitGraph } {
  const isPos = topology === "or-and" || topology === "nor"
  const isUniversal = topology === "nand" || topology === "nor"
  const stage1Kind: CircuitNodeKind =
    topology === "and-or" ? "AND" : topology === "nand" ? "NAND" : topology === "or-and" ? "OR" : "NOR"
  const stage2Kind: CircuitNodeKind =
    topology === "and-or" ? "OR" : topology === "nand" ? "NAND" : topology === "or-and" ? "AND" : "NOR"
  const invKind: CircuitNodeKind =
    topology === "nand" ? "NAND" : topology === "nor" ? "NOR" : "NOT"

  const nodes: CircuitNode[] = []
  const edges: CircuitEdge[] = []
  let edgeSeq = 0
  const addEdge = (fromNodeId: string, toNodeId: string, toPinIndex: number) => {
    edges.push({ id: `e-${edgeSeq++}`, fromNodeId, toNodeId, toPinIndex })
  }

  const baseVars = ["A", "B", "C", "D"].slice(0, varCount)
  const varLabels = baseVars.map((v, i) => customInputNames?.[i] ?? v)

  // 预扫哪些输入需要反相器
  const neededNeg = new Set<string>()
  const planPerOutput = entries.map((entry) => {
    const groups = isPos ? entry.analysis.posGroups : entry.analysis.sopGroups
    const isConst0 = (!isPos && groups.length === 0) || (isPos && groups.length === 1 && groups[0].literals.length === 0)
    const isConst1 = (isPos && groups.length === 0) || (!isPos && groups.length === 1 && groups[0].literals.length === 0)
    if (!isConst0 && !isConst1) {
      for (const g of groups) {
        if (groups.length > 1 && g.literals.length === 1) {
          const lit = g.literals[0]
          const neg = isUniversal ? !lit.negated : lit.negated
          if (neg) neededNeg.add(lit.variable)
        } else {
          for (const lit of g.literals) {
            if (lit.negated) neededNeg.add(lit.variable)
          }
        }
      }
    }
    return { entry, groups, isConst0, isConst1 }
  })

  // 列 0：共享输入端
  const inputNodeId = new Map<string, string>()
  const invNodeId = new Map<string, string>()
  const inputX = 32
  const invX = 144
  const inputGap = 72

  baseVars.forEach((v, idx) => {
    const y = snapToGrid(48 + idx * inputGap)
    const id = `in-${v}`
    inputNodeId.set(v, id)
    nodes.push({
      id,
      kind: "INPUT",
      x: inputX,
      y,
      label: varLabels[idx],
      inputCount: 0,
      value: idx === 0 ? 1 : 0
    })
    if (neededNeg.has(v)) {
      const nid = `inv-${v}`
      invNodeId.set(v, nid)
      const invInputCount = invKind === "NOT" ? 1 : 2
      nodes.push({
        id: nid,
        kind: invKind,
        x: invX,
        y: snapToGrid(y + 16),
        label: invKind,
        inputCount: invInputCount
      })
      for (let p = 0; p < invInputCount; p += 1) {
        addEdge(id, nid, p)
      }
    }
  })

  const literalSourceId = (variable: string, negated: boolean): string => {
    if (negated) return invNodeId.get(variable) ?? inputNodeId.get(variable)!
    return inputNodeId.get(variable)!
  }

  // 列 1 & 2：逐个输出堆叠排布
  const stage1X = neededNeg.size > 0 ? 272 : 192
  const stage2X = stage1X + 144
  const outputX = stage2X + 128
  let cursorY = 48

  planPerOutput.forEach(({ entry, groups, isConst0, isConst1 }, outIdx) => {
    const outId = `out-${outIdx}`
    if (isConst0 || isConst1) {
      const cid = `const-${outIdx}`
      nodes.push({
        id: cid,
        kind: isConst1 ? "CONST1" : "CONST0",
        x: stage1X,
        y: snapToGrid(cursorY),
        label: isConst1 ? "1" : "0",
        inputCount: 0
      })
      nodes.push({
        id: outId,
        kind: "OUTPUT",
        x: outputX,
        y: snapToGrid(cursorY),
        label: entry.outputName,
        inputCount: 1
      })
      addEdge(cid, outId, 0)
      cursorY += 72
      return
    }

    const blockStartY = cursorY
    const stage1OutIds: string[] = []

    if (groups.length === 1) {
      const g = groups[0]
      if (g.literals.length === 1) {
        const src = literalSourceId(g.literals[0].variable, g.literals[0].negated)
        nodes.push({
          id: outId,
          kind: "OUTPUT",
          x: outputX,
          y: snapToGrid(cursorY),
          label: entry.outputName,
          inputCount: 1
        })
        addEdge(src, outId, 0)
        cursorY += 72
        return
      }
      const gid = `g1-${outIdx}-0`
      const g1Y = snapToGrid(cursorY)
      const g1H = (Math.max(2, g.literals.length) + 1) * 16
      nodes.push({
        id: gid,
        kind: stage1Kind,
        x: stage1X,
        y: g1Y,
        label: stage1Kind,
        inputCount: g.literals.length
      })
      g.literals.forEach((lit, p) => addEdge(literalSourceId(lit.variable, lit.negated), gid, p))

      let finalSrc = gid
      let finalOutCenterY = g1Y + g1H / 2
      if (isUniversal) {
        const invOutId = `g2-${outIdx}`
        const invY = snapToGrid(finalOutCenterY - 24)
        nodes.push({
          id: invOutId,
          kind: invKind,
          x: stage2X,
          y: invY,
          label: invKind,
          inputCount: 2
        })
        addEdge(gid, invOutId, 0)
        addEdge(gid, invOutId, 1)
        finalSrc = invOutId
        finalOutCenterY = invY + 24
      }
      nodes.push({
        id: outId,
        kind: "OUTPUT",
        x: outputX,
        y: snapToGrid(finalOutCenterY - 16),
        label: entry.outputName,
        inputCount: 1
      })
      addEdge(finalSrc, outId, 0)
      cursorY += g1H + 24
      return
    }

    // 多项：生成 Stage 1 门 + 汇总 Stage 2 门
    groups.forEach((g, gIdx) => {
      if (g.literals.length === 1) {
        const lit = g.literals[0]
        const neg = isUniversal ? !lit.negated : lit.negated
        stage1OutIds.push(literalSourceId(lit.variable, neg))
        return
      }
      const gid = `g1-${outIdx}-${gIdx}`
      const h = (Math.max(2, g.literals.length) + 1) * 16
      nodes.push({
        id: gid,
        kind: stage1Kind,
        x: stage1X,
        y: snapToGrid(cursorY),
        label: stage1Kind,
        inputCount: g.literals.length
      })
      g.literals.forEach((lit, p) => addEdge(literalSourceId(lit.variable, lit.negated), gid, p))
      stage1OutIds.push(gid)
      cursorY += h + 24
    })

    const blockEndY = Math.max(blockStartY + 48, cursorY - 24)
    const s2Height = (Math.max(2, stage1OutIds.length) + 1) * 16
    const midY = snapToGrid((blockStartY + blockEndY) / 2 - s2Height / 2)
    const s2Id = `g2-${outIdx}`
    nodes.push({
      id: s2Id,
      kind: stage2Kind,
      x: stage2X,
      y: midY,
      label: stage2Kind,
      inputCount: stage1OutIds.length
    })
    stage1OutIds.forEach((srcId, p) => addEdge(srcId, s2Id, p))

    // 让输出端引脚（+16）精确对齐 Stage 2 门输出脚（+s2Height/2），保证输出线笔直水平！
    const outY = snapToGrid(midY + s2Height / 2 - 16)
    nodes.push({
      id: outId,
      kind: "OUTPUT",
      x: outputX,
      y: outY,
      label: entry.outputName,
      inputCount: 1
    })
    addEdge(s2Id, outId, 0)

    cursorY = Math.max(cursorY + 24, midY + s2Height + 24)
  })

  return { ok: true, graph: { nodes, edges } }
}

// ---------------------------------------------------------------------------
// 5. 经典多输入多输出电路模板
// ---------------------------------------------------------------------------

export interface CircuitTemplate {
  id: string
  name: string
  summary: string
  build: () => CircuitGraph
}

export const CIRCUIT_TEMPLATES: readonly CircuitTemplate[] = [
  {
    id: "full-adder",
    name: "全加器（3输入 2输出）",
    summary: "A, B, Cin → S, Cout",
    build: () => ({
      nodes: [
        // 所有引脚严格对齐水平直线：
        // A(+16=64) → xor1.in0(64); B(+16=80) → xor1.in1(80); xor1.out(72) → xor2.in0(72) → out-s(80)
        { id: "in-a", kind: "INPUT", x: 32, y: 48, label: "A", inputCount: 0, value: 1 },
        { id: "in-b", kind: "INPUT", x: 32, y: 112, label: "B", inputCount: 0, value: 1 },
        { id: "in-cin", kind: "INPUT", x: 32, y: 192, label: "Cin", inputCount: 0, value: 0 },
        { id: "xor1", kind: "XOR", x: 176, y: 48, label: "XOR", inputCount: 2 },
        { id: "and1", kind: "AND", x: 176, y: 176, label: "AND", inputCount: 2 },
        { id: "xor2", kind: "XOR", x: 328, y: 56, label: "XOR", inputCount: 2 },
        { id: "and2", kind: "AND", x: 328, y: 144, label: "AND", inputCount: 2 },
        { id: "or1", kind: "OR", x: 464, y: 160, label: "OR", inputCount: 2 },
        { id: "out-s", kind: "OUTPUT", x: 584, y: 64, label: "S", inputCount: 1 },
        { id: "out-c", kind: "OUTPUT", x: 584, y: 168, label: "Cout", inputCount: 1 }
      ],
      edges: [
        { id: "e1", fromNodeId: "in-a", toNodeId: "xor1", toPinIndex: 0 },
        { id: "e2", fromNodeId: "in-b", toNodeId: "xor1", toPinIndex: 1 },
        { id: "e3", fromNodeId: "in-a", toNodeId: "and1", toPinIndex: 0 },
        { id: "e4", fromNodeId: "in-b", toNodeId: "and1", toPinIndex: 1 },
        { id: "e5", fromNodeId: "xor1", toNodeId: "xor2", toPinIndex: 0 },
        { id: "e6", fromNodeId: "in-cin", toNodeId: "xor2", toPinIndex: 1 },
        { id: "e7", fromNodeId: "xor1", toNodeId: "and2", toPinIndex: 0 },
        { id: "e8", fromNodeId: "in-cin", toNodeId: "and2", toPinIndex: 1 },
        { id: "e9", fromNodeId: "and2", toNodeId: "or1", toPinIndex: 0 },
        { id: "e10", fromNodeId: "and1", toNodeId: "or1", toPinIndex: 1 },
        { id: "e11", fromNodeId: "xor2", toNodeId: "out-s", toPinIndex: 0 },
        { id: "e12", fromNodeId: "or1", toNodeId: "out-c", toPinIndex: 0 }
      ]
    })
  },
  {
    id: "half-adder",
    name: "半加器（2输入 2输出）",
    summary: "A, B → S, C",
    build: () => ({
      nodes: [
        { id: "in-a", kind: "INPUT", x: 48, y: 48, label: "A", inputCount: 0, value: 1 },
        { id: "in-b", kind: "INPUT", x: 48, y: 128, label: "B", inputCount: 0, value: 1 },
        { id: "xor1", kind: "XOR", x: 224, y: 48, label: "XOR", inputCount: 2 },
        { id: "and1", kind: "AND", x: 224, y: 128, label: "AND", inputCount: 2 },
        { id: "out-s", kind: "OUTPUT", x: 384, y: 56, label: "S", inputCount: 1 },
        { id: "out-c", kind: "OUTPUT", x: 384, y: 136, label: "C", inputCount: 1 }
      ],
      edges: [
        { id: "e1", fromNodeId: "in-a", toNodeId: "xor1", toPinIndex: 0 },
        { id: "e2", fromNodeId: "in-b", toNodeId: "xor1", toPinIndex: 1 },
        { id: "e3", fromNodeId: "in-a", toNodeId: "and1", toPinIndex: 0 },
        { id: "e4", fromNodeId: "in-b", toNodeId: "and1", toPinIndex: 1 },
        { id: "e5", fromNodeId: "xor1", toNodeId: "out-s", toPinIndex: 0 },
        { id: "e6", fromNodeId: "and1", toNodeId: "out-c", toPinIndex: 0 }
      ]
    })
  },
  {
    id: "decoder-2to4",
    name: "2-4 译码器（2输入 4输出）",
    summary: "A, B → Y0, Y1, Y2, Y3",
    build: () => {
      const res = synthesizeMultiOutputGraph("Y0 = A'B'\nY1 = A'B\nY2 = AB'\nY3 = AB", "and-or")
      return res.ok ? res.graph : { nodes: [], edges: [] }
    }
  },
  {
    id: "majority3",
    name: "三人表决器（3输入 1输出）",
    summary: "A, B, C → Y",
    build: () => {
      const res = synthesizeMultiOutputGraph("Y = AB + BC + AC", "and-or")
      return res.ok ? res.graph : { nodes: [], edges: [] }
    }
  },
  {
    id: "mux2",
    name: "二选一选择器（含冒险示例）",
    summary: "S, D0, D1 → Y",
    build: () => {
      const parsed = parseBooleanExpression("A'B + AC", 3)
      if (!parsed.ok) return { nodes: [], edges: [] }
      return buildGraphFromAnalyses(
        [{ outputName: "Y", analysis: analyzeTruthTable(parsed.cells, 3) }],
        3,
        "and-or",
        ["S", "D0", "D1"]
      ).graph
    }
  },
  {
    id: "kmap4",
    name: "四变量跨边化简",
    summary: "A, B, C, D → Y",
    build: () => {
      const res = synthesizeMultiOutputGraph("Y = m(0, 2, 5, 7, 8, 10, 13, 15)", "and-or")
      return res.ok ? res.graph : { nodes: [], edges: [] }
    }
  }
]

// ---------------------------------------------------------------------------
// 6. 独立 SVG 导出
// ---------------------------------------------------------------------------

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

export function computeGraphRect(graph: CircuitGraph): {
  minX: number
  minY: number
  maxX: number
  maxY: number
  width: number
  height: number
} {
  if (graph.nodes.length === 0) {
    return { minX: 0, minY: 0, maxX: 640, maxY: 360, width: 640, height: 360 }
  }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of graph.nodes) {
    const m = nodeMetrics(node)
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + m.width)
    maxY = Math.max(maxY, node.y + m.height)
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  }
}

export function computeGraphBounds(graph: CircuitGraph): { width: number; height: number } {
  let maxX = 560
  let maxY = 300
  for (const node of graph.nodes) {
    const m = nodeMetrics(node)
    maxX = Math.max(maxX, node.x + m.width + 48)
    maxY = Math.max(maxY, node.y + m.height + 48)
  }
  return { width: Math.round(maxX), height: Math.round(maxY) }
}

/**
 * 一键自动整理布局（拓扑分层 + 8px 引脚网格对齐）：
 * 输入端排最左列，逻辑门按最长前驱深度分列，输出端排最右列，并让输出端与前驱门输出脚水平齐平。
 */
export function autoTidyCircuitGraph(graph: CircuitGraph): CircuitGraph {
  if (graph.nodes.length === 0) return graph
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]))
  const preds = new Map<string, string[]>()
  const succs = new Map<string, string[]>()
  for (const n of graph.nodes) {
    preds.set(n.id, [])
    succs.set(n.id, [])
  }
  for (const e of graph.edges) {
    if (!nodeMap.has(e.fromNodeId) || !nodeMap.has(e.toNodeId)) continue
    preds.get(e.toNodeId)!.push(e.fromNodeId)
    succs.get(e.fromNodeId)!.push(e.toNodeId)
  }

  // Kahn 拓扑层级计算（最长路径深度）
  const inDeg = new Map<string, number>()
  const depth = new Map<string, number>()
  const queue: string[] = []
  for (const n of graph.nodes) {
    const uniquePreds = new Set(preds.get(n.id))
    inDeg.set(n.id, uniquePreds.size)
    if (uniquePreds.size === 0) {
      depth.set(n.id, 0)
      queue.push(n.id)
    }
  }
  while (queue.length > 0) {
    const id = queue.shift()!
    const d = depth.get(id) ?? 0
    for (const next of new Set(succs.get(id))) {
      depth.set(next, Math.max(depth.get(next) ?? 0, d + 1))
      const rem = (inDeg.get(next) ?? 1) - 1
      inDeg.set(next, rem)
      if (rem === 0) queue.push(next)
    }
  }

  let maxGateCol = 0
  for (const n of graph.nodes) {
    if (n.kind !== "INPUT" && n.kind !== "OUTPUT" && n.kind !== "CONST0" && n.kind !== "CONST1") {
      const col = Math.max(1, depth.get(n.id) ?? 1)
      depth.set(n.id, col)
      maxGateCol = Math.max(maxGateCol, col)
    }
  }
  const outputCol = Math.max(1, maxGateCol + 1)

  const columns = new Map<number, CircuitNode[]>()
  for (const n of graph.nodes) {
    const col =
      n.kind === "INPUT" || n.kind === "CONST0" || n.kind === "CONST1"
        ? 0
        : n.kind === "OUTPUT"
          ? outputCol
          : (depth.get(n.id) ?? 1)
    const list = columns.get(col) ?? []
    list.push(n)
    columns.set(col, list)
  }

  const colPitchX = 144
  const startX = 40
  const startY = 48
  const placedPos = new Map<string, Point2>()

  const sortedCols = [...columns.keys()].sort((a, b) => a - b)
  for (const col of sortedCols) {
    const list = columns.get(col)!
    // 按前驱平均 y 排序减少连线交叉，保持原上下相对顺序作次序兜底
    list.sort((a, b) => {
      const avgY = (node: CircuitNode) => {
        const ps = preds.get(node.id) ?? []
        const ys = ps.map((pid) => placedPos.get(pid)?.y).filter((v): v is number => v !== undefined)
        if (ys.length === 0) return node.y
        return ys.reduce((s, v) => s + v, 0) / ys.length
      }
      const dy = avgY(a) - avgY(b)
      return Math.abs(dy) > 1 ? dy : a.y - b.y
    })

    let cursorY = startY
    const colX = snapToGrid(startX + col * colPitchX)
    for (const node of list) {
      const m = nodeMetrics(node)
      let desiredY = cursorY
      // 若为单输入输出端且前驱已排布，尽量对齐前驱输出脚的中心 y（直连不拐弯）
      if (node.kind === "OUTPUT") {
        const predId = preds.get(node.id)?.[0]
        const predNode = predId ? nodeMap.get(predId) : undefined
        const predPos = predId ? placedPos.get(predId) : undefined
        if (predNode && predPos) {
          const pm = nodeMetrics(predNode)
          const alignedY = snapToGrid(predPos.y + pm.height / 2 - m.height / 2)
          if (alignedY >= cursorY) desiredY = alignedY
        }
      }
      const y = snapToGrid(Math.max(cursorY, desiredY))
      placedPos.set(node.id, { x: colX, y })
      cursorY = y + m.height + 32
    }
  }

  return {
    nodes: graph.nodes.map((n) => {
      const pos = placedPos.get(n.id)
      return pos ? { ...n, x: pos.x, y: pos.y } : n
    }),
    edges: graph.edges
  }
}

/**
 * 复制选中的子图（连同选中节点之间的内部连线一起克隆），自动错开偏移并生成唯一 ID 与端口名。
 */
export function duplicateSelectedNodes(
  graph: CircuitGraph,
  selectedIds: readonly string[],
  idAllocator: { nextNodeId: () => string; nextEdgeId: () => string }
): { graph: CircuitGraph; newNodeIds: string[] } {
  const idSet = new Set(selectedIds)
  const picked = graph.nodes.filter((n) => idSet.has(n.id))
  if (picked.length === 0) return { graph, newNodeIds: [] }

  const workingNodes = [...graph.nodes]
  const idMap = new Map<string, string>()
  const newNodeIds: string[] = []

  for (const node of picked) {
    const newId = idAllocator.nextNodeId()
    idMap.set(node.id, newId)
    newNodeIds.push(newId)
    const label =
      node.kind === "INPUT" || node.kind === "OUTPUT"
        ? nextLabelForKind({ nodes: workingNodes, edges: graph.edges }, node.kind)
        : node.label
    workingNodes.push({
      ...node,
      id: newId,
      x: snapToGrid(node.x + 32),
      y: snapToGrid(node.y + 32),
      label
    })
  }

  const newEdges = [...graph.edges]
  for (const edge of graph.edges) {
    const newFrom = idMap.get(edge.fromNodeId)
    const newTo = idMap.get(edge.toNodeId)
    if (newFrom && newTo) {
      newEdges.push({
        id: idAllocator.nextEdgeId(),
        fromNodeId: newFrom,
        toNodeId: newTo,
        toPinIndex: edge.toPinIndex
      })
    }
  }

  return {
    graph: { nodes: workingNodes, edges: newEdges },
    newNodeIds
  }
}

export function exportGraphSvg(
  graph: CircuitGraph,
  standard: GateSymbolStandard,
  evaluation?: GraphEvaluation,
  routedEdges?: ReadonlyMap<string, Point2[]>
): string {
  const { width, height } = computeGraphBounds(graph)
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]))
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="数字逻辑电路图">`,
    `<rect width="${width}" height="${height}" fill="#ffffff" />`
  ]

  // 导线（优先使用避障布线结果）
  graph.edges.forEach((edge, idx) => {
    let pts = routedEdges?.get(edge.id)
    if (!pts) {
      const fromNode = nodeMap.get(edge.fromNodeId)
      const toNode = nodeMap.get(edge.toNodeId)
      if (!fromNode || !toNode) return
      const p1 = getOutputPinPos(fromNode)
      if (!p1) return
      const p2 = getInputPinPos(toNode, edge.toPinIndex)
      pts = routeOrthogonalWire(p1, p2, (idx % 5) - 2)
    }
    const high = evaluation ? evaluation.nodeValues[edge.fromNodeId] === 1 : false
    const color = evaluation ? (high ? "#2563eb" : "#64748b") : "#334155"
    parts.push(
      `<polyline points="${pts.map((p) => `${p.x},${p.y}`).join(" ")}" fill="none" stroke="${color}" stroke-width="${high ? 2.1 : 1.7}" stroke-linejoin="round" stroke-linecap="round" />`
    )
  })

  // 节点
  for (const node of graph.nodes) {
    const m = nodeMetrics(node)
    const midY = Math.round(node.y + m.height / 2)
    const high = evaluation ? evaluation.nodeValues[node.id] === 1 : false
    const stroke = high ? "#1d4ed8" : "#1e293b"

    if (node.kind === "INPUT" || node.kind === "OUTPUT" || node.kind === "CONST0" || node.kind === "CONST1") {
      const fill = node.kind === "OUTPUT" && high ? "#2563eb" : high ? "#eff6ff" : "#f8fafc"
      const textFill = node.kind === "OUTPUT" && high ? "#ffffff" : stroke
      parts.push(
        `<rect x="${node.x}" y="${node.y}" width="${m.width}" height="${m.height}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.7" />`,
        `<text x="${Math.round(node.x + m.width / 2)}" y="${midY + 5}" text-anchor="middle" fill="${textFill}" font-size="14" font-weight="500" font-style="${node.kind === "CONST0" || node.kind === "CONST1" ? "normal" : "italic"}" font-family="${EXPORT_MATH_FONT_FAMILY}">${escapeXml(node.label)}</text>`
      )
      continue
    }

    const hasBubble = node.kind === "NOT" || node.kind === "NAND" || node.kind === "NOR" || node.kind === "XNOR"
    if (standard === "ansi") {
      const shape = gateShapeAnsi(node.kind, node.x, node.y, m.width, m.height)
      if (shape.extraArc) {
        parts.push(`<path d="${shape.extraArc}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" />`)
      }
      parts.push(`<path d="${shape.bodyPath}" fill="#ffffff" stroke="${stroke}" stroke-width="1.8" stroke-linejoin="round" />`)
      if (shape.bubble) {
        parts.push(`<circle cx="${shape.bubble.cx}" cy="${shape.bubble.cy}" r="${shape.bubble.r}" fill="#ffffff" stroke="${stroke}" stroke-width="1.6" />`)
      }
    } else {
      const r = hasBubble ? 4.2 : 0
      const bw = m.width - r * 2
      parts.push(`<rect x="${node.x}" y="${node.y}" width="${bw}" height="${m.height}" rx="3" fill="#ffffff" stroke="${stroke}" stroke-width="1.8" />`)
      if (hasBubble) {
        parts.push(`<circle cx="${node.x + bw + r}" cy="${midY}" r="${r}" fill="#ffffff" stroke="${stroke}" stroke-width="1.6" />`)
      }
      parts.push(
        `<text x="${Math.round(node.x + bw / 2)}" y="${midY + 5}" text-anchor="middle" fill="${stroke}" font-size="14" font-weight="600" font-family="${EXPORT_MATH_FONT_FAMILY}">${escapeXml(gbGateSymbol(node.kind))}</text>`
      )
    }
  }

  parts.push("</svg>")
  return parts.join("")
}
