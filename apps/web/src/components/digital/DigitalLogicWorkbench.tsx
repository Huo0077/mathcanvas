import "../../styles/digital.css"
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from "react"

import {
  analyzeTruthTable,
  KMAP_LOOP_PALETTE,
  type ImplicantGroup,
  type LogicCell,
  type VarCount
} from "../../digital/booleanEngine"
import {
  analyzeCircuitGraph,
  autoTidyCircuitGraph,
  buildGraphFromAnalyses,
  CIRCUIT_TEMPLATES,
  computeGraphBounds,
  duplicateSelectedNodes,
  evaluateCircuitGraph,
  exportGraphSvg,
  gateShapeAnsi,
  gbGateSymbol,
  GRID_SNAP,
  nextLabelForKind,
  PALETTE_ITEMS,
  snapToGrid,
  synthesizeMultiOutputGraph,
  type CircuitGraph,
  type CircuitNode,
  type CircuitNodeKind
} from "../../digital/circuitGraph"
import { transformGraphTopology } from "../../digital/digitalAgentEngine"
import type { CircuitTopology, GateSymbolStandard } from "../../digital/circuitSynthesizer"
import { routeAllCircuitEdges } from "../../digital/wireRouter"
import { useDigitalStore } from "../../digitalStore"
import { CircuitEditorCanvas, type CanvasSelection } from "./CircuitEditorCanvas"
import { KarnaughMapView } from "./KarnaughMapView"
import { TimingWaveformSvg } from "./TimingWaveformSvg"

type InspectorTabId = "kmap" | "truth" | "wave"

const INSPECTOR_TABS: { id: InspectorTabId; label: string }[] = [
  { id: "kmap", label: "卡诺图" },
  { id: "truth", label: "真值表" },
  { id: "wave", label: "时序波形" }
]

const TOPOLOGY_OPTIONS: { id: CircuitTopology; label: string }[] = [
  { id: "and-or", label: "与-或-非" },
  { id: "nand", label: "全与非" },
  { id: "or-and", label: "或-与-非" },
  { id: "nor", label: "全或非" }
]

const GATE_KIND_OPTIONS: CircuitNodeKind[] = ["AND", "OR", "NOT", "NAND", "NOR", "XOR", "XNOR"]

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function PaletteMiniIcon({
  kind,
  standard
}: {
  kind: CircuitNodeKind
  standard: GateSymbolStandard
}) {
  if (kind === "INPUT" || kind === "OUTPUT" || kind === "CONST0" || kind === "CONST1") {
    const label = kind === "INPUT" ? "IN" : kind === "OUTPUT" ? "OUT" : kind === "CONST1" ? "1" : "0"
    return (
      <svg className="dl-pal-svg" viewBox="0 0 36 22" aria-hidden="true">
        <rect x="4" y="3" width="28" height="16" rx="4" fill="#ffffff" stroke="currentColor" strokeWidth="1.4" />
        <text x="18" y="14" textAnchor="middle" fontSize="8.5" fontWeight="600" fill="currentColor">
          {label}
        </text>
      </svg>
    )
  }
  if (standard === "gb") {
    const hasBubble = kind === "NOT" || kind === "NAND" || kind === "NOR" || kind === "XNOR"
    return (
      <svg className="dl-pal-svg" viewBox="0 0 36 22" aria-hidden="true">
        <rect x="5" y="3" width={hasBubble ? 21 : 26} height="16" rx="2" fill="#ffffff" stroke="currentColor" strokeWidth="1.4" />
        {hasBubble && <circle cx="29" cy="11" r="2.6" fill="#ffffff" stroke="currentColor" strokeWidth="1.3" />}
        <text x={hasBubble ? 15.5 : 18} y="14" textAnchor="middle" fontSize="9.5" fontWeight="600" fill="currentColor">
          {gbGateSymbol(kind)}
        </text>
      </svg>
    )
  }
  const shape = gateShapeAnsi(kind, 5, 3, 26, 16)
  return (
    <svg className="dl-pal-svg" viewBox="0 0 36 22" aria-hidden="true">
      {shape.extraArc && (
        <path d={shape.extraArc} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      )}
      <path d={shape.bodyPath} fill="#ffffff" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      {shape.bubble && (
        <circle cx={shape.bubble.cx} cy={shape.bubble.cy} r={Math.min(2.6, shape.bubble.r)} fill="#ffffff" stroke="currentColor" strokeWidth="1.3" />
      )}
    </svg>
  )
}

function TermFormula({
  group,
  mode,
  inputLabels
}: {
  group: ImplicantGroup
  mode: "sop" | "pos"
  inputLabels: readonly string[]
}) {
  const baseVars = ["A", "B", "C", "D"]
  const mapVar = (v: string) => {
    const idx = baseVars.indexOf(v)
    return idx !== -1 && inputLabels[idx] ? inputLabels[idx] : v
  }

  if (group.literals.length === 0) {
    return <span>{mode === "sop" ? "1" : "0"}</span>
  }
  if (mode === "sop") {
    return (
      <>
        {group.literals.map((lit, idx) => (
          <span key={idx} className={lit.negated ? "dl-lit dl-lit-neg" : "dl-lit"}>
            {mapVar(lit.variable)}
          </span>
        ))}
      </>
    )
  }
  return (
    <>
      {group.literals.length > 1 && <span className="dl-op">(</span>}
      {group.literals.map((lit, idx) => (
        <span key={idx}>
          {idx > 0 && <span className="dl-op">+</span>}
          <span className={lit.negated ? "dl-lit dl-lit-neg" : "dl-lit"}>
            {mapVar(lit.variable)}
          </span>
        </span>
      ))}
      {group.literals.length > 1 && <span className="dl-op">)</span>}
    </>
  )
}

export interface DigitalLogicWorkbenchProps {
  copilotOpen?: boolean
  onToggleCopilot?: () => void
  copilotDrawer?: ReactNode
}

export function DigitalLogicWorkbench({
  copilotOpen = false,
  onToggleCopilot,
  copilotDrawer
}: DigitalLogicWorkbenchProps = {}) {
  const idPrefix = useId()
  const graph = useDigitalStore((s) => s.graph)
  const history = useDigitalStore((s) => s.history)
  const future = useDigitalStore((s) => s.future)
  const symbolStandard = useDigitalStore((s) => s.symbolStandard)
  const activeTemplateId = useDigitalStore((s) => s.activeTemplateId)
  const fitTrigger = useDigitalStore((s) => s.fitTrigger)
  const agentNotice = useDigitalStore((s) => s.agentNotice)
  const storeCommitGraph = useDigitalStore((s) => s.commitGraph)
  const setGraphTransient = useDigitalStore((s) => s.setGraphTransient)
  const pushHistorySnapshot = useDigitalStore((s) => s.pushHistorySnapshot)
  const handleUndo = useDigitalStore((s) => s.undo)
  const handleRedo = useDigitalStore((s) => s.redo)
  const setSymbolStandard = useDigitalStore((s) => s.setSymbolStandard)
  const clearAgentNotice = useDigitalStore((s) => s.clearAgentNotice)

  const [rawSelection, setSelection] = useState<CanvasSelection>(null)
  const [placingKind, setPlacingKind] = useState<CircuitNodeKind | null>(null)
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("kmap")
  const [selectedOutputId, setSelectedOutputId] = useState<string>("")
  const [formulaMode, setFormulaMode] = useState<"sop" | "pos">("sop")
  const [highlightedGroupId, setHighlightedGroupId] = useState<string | null>(null)

  const [synthText, setSynthText] = useState<string>("S = A ^ B ^ C\nCout = AB + BC + AC")
  const [synthTopology, setSynthTopology] = useState<CircuitTopology>("and-or")
  const [synthError, setSynthError] = useState<string | null>(null)

  const nodeSeqRef = useRef(100)
  const edgeSeqRef = useRef(100)
  const preDragGraphRef = useRef<CircuitGraph | null>(null)
  const labelInputRef = useRef<HTMLInputElement | null>(null)
  const tabRefs = useRef<Partial<Record<InspectorTabId, HTMLButtonElement | null>>>({})

  // 当画布被外部（如 AI 助手）替换时，自动过滤已失效的旧选区
  const selection: CanvasSelection = useMemo(() => {
    if (!rawSelection) return null
    if (rawSelection.type === "edge") {
      return graph.edges.some((e) => e.id === rawSelection.id) ? rawSelection : null
    }
    const existing = rawSelection.ids.filter((id) => graph.nodes.some((n) => n.id === id))
    return existing.length > 0 ? { type: "nodes", ids: existing } : null
  }, [graph.edges, graph.nodes, rawSelection])

  const evaluation = useMemo(() => evaluateCircuitGraph(graph), [graph])
  const analysis = useMemo(() => analyzeCircuitGraph(graph), [graph])

  // 确保当前选中的输出端口有效
  const activeOutputAnalysis = useMemo(() => {
    if (analysis.outputAnalyses.length === 0) return null
    return (
      analysis.outputAnalyses.find((o) => o.outputNodeId === selectedOutputId) ??
      analysis.outputAnalyses[0]
    )
  }, [analysis.outputAnalyses, selectedOutputId])

  const activeRowIndex = useMemo(() => {
    let idx = 0
    for (const inp of analysis.inputs) {
      idx = (idx << 1) | (inp.value ? 1 : 0)
    }
    return idx
  }, [analysis.inputs])

  const gateCount = useMemo(
    () =>
      graph.nodes.filter(
        (n) => n.kind !== "INPUT" && n.kind !== "OUTPUT" && n.kind !== "CONST0" && n.kind !== "CONST1"
      ).length,
    [graph.nodes]
  )

  const selectedNodeIds = useMemo(
    () => (selection?.type === "nodes" ? selection.ids : []),
    [selection]
  )

  const selectedNode: CircuitNode | null = useMemo(() => {
    if (selectedNodeIds.length !== 1) return null
    return graph.nodes.find((n) => n.id === selectedNodeIds[0]) ?? null
  }, [graph.nodes, selectedNodeIds])

  const commitGraph = useCallback(
    (
      next: CircuitGraph,
      options?: { fit?: boolean; templateId?: string; agentSummary?: string }
    ) => {
      storeCommitGraph(next, options)
    },
    [storeCommitGraph]
  )

  const handleDeleteSelection = useCallback(() => {
    if (!selection) return
    if (selection.type === "edge") {
      commitGraph({
        ...graph,
        edges: graph.edges.filter((e) => e.id !== selection.id)
      })
      setSelection(null)
      return
    }
    const delSet = new Set(selection.ids)
    commitGraph({
      nodes: graph.nodes.filter((n) => !delSet.has(n.id)),
      edges: graph.edges.filter((e) => !delSet.has(e.fromNodeId) && !delSet.has(e.toNodeId))
    })
    setSelection(null)
  }, [commitGraph, graph, selection])

  const handleDuplicateSelected = useCallback(() => {
    if (selectedNodeIds.length === 0) return
    const { graph: nextGraph, newNodeIds } = duplicateSelectedNodes(graph, selectedNodeIds, {
      nextNodeId: () => `n-${nodeSeqRef.current++}`,
      nextEdgeId: () => `e-${edgeSeqRef.current++}`
    })
    if (newNodeIds.length === 0) return
    commitGraph(nextGraph, { templateId: "" })
    setSelection({ type: "nodes", ids: newNodeIds })
  }, [commitGraph, graph, selectedNodeIds])

  const handleAutoTidy = useCallback(() => {
    if (graph.nodes.length === 0) return
    commitGraph(autoTidyCircuitGraph(graph), { fit: true })
  }, [commitGraph, graph])

  const handleEliminateHazards = useCallback(() => {
    const topo = synthTopology === "or-and" || synthTopology === "nor" ? "and-or" : synthTopology
    const res = transformGraphTopology(graph, topo, true)
    if (res.ok) {
      commitGraph(res.graph, {
        fit: true,
        templateId: "",
        agentSummary: "已补入共识冗余项并消除静态 1 冒险"
      })
      setSelection(null)
    }
  }, [commitGraph, graph, synthTopology])

  const handleSelectAll = useCallback(() => {
    if (graph.nodes.length === 0) return
    setSelection({ type: "nodes", ids: graph.nodes.map((n) => n.id) })
  }, [graph.nodes])

  const handleNudgeSelected = useCallback(
    (dx: number, dy: number) => {
      if (selectedNodeIds.length === 0) return
      const idSet = new Set(selectedNodeIds)
      commitGraph({
        ...graph,
        nodes: graph.nodes.map((n) =>
          idSet.has(n.id) ? { ...n, x: snapToGrid(n.x + dx), y: snapToGrid(n.y + dy) } : n
        )
      })
    },
    [commitGraph, graph, selectedNodeIds]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const editingText =
        target !== null &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)

      if (event.key === "Escape") {
        setPlacingKind(null)
        setSelection(null)
        return
      }
      if (editingText) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault()
        if (event.shiftKey) handleRedo()
        else handleUndo()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
        event.preventDefault()
        handleRedo()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault()
        handleSelectAll()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        if (selectedNodeIds.length > 0) {
          event.preventDefault()
          handleDuplicateSelected()
        }
        return
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (selection) {
          event.preventDefault()
          handleDeleteSelection()
        }
        return
      }
      if (selectedNodeIds.length > 0) {
        const step = event.shiftKey ? GRID_SNAP * 4 : GRID_SNAP
        if (event.key === "ArrowLeft") { event.preventDefault(); handleNudgeSelected(-step, 0); return }
        if (event.key === "ArrowRight") { event.preventDefault(); handleNudgeSelected(step, 0); return }
        if (event.key === "ArrowUp") { event.preventDefault(); handleNudgeSelected(0, -step); return }
        if (event.key === "ArrowDown") { event.preventDefault(); handleNudgeSelected(0, step); return }
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [
    handleDeleteSelection,
    handleDuplicateSelected,
    handleNudgeSelected,
    handleRedo,
    handleSelectAll,
    handleUndo,
    selectedNodeIds.length,
    selection
  ])

  const handlePlaceNode = (kind: CircuitNodeKind, x: number, y: number) => {
    const spec = PALETTE_ITEMS.find((p) => p.kind === kind)
    const id = `n-${nodeSeqRef.current++}`
    const newNode: CircuitNode = {
      id,
      kind,
      x: snapToGrid(x),
      y: snapToGrid(y),
      label: nextLabelForKind(graph, kind),
      inputCount: spec?.defaultInputCount ?? 2,
      value: kind === "INPUT" ? 0 : undefined
    }
    commitGraph({ ...graph, nodes: [...graph.nodes, newNode] }, { templateId: "" })
    setSelection({ type: "nodes", ids: [id] })
    setPlacingKind(null)
  }

  const handleQuickAddNode = (kind: CircuitNodeKind) => {
    const offset = (graph.nodes.length % 6) * 24
    const baseX = kind === "INPUT" || kind === "CONST0" || kind === "CONST1" ? 48 : kind === "OUTPUT" ? 528 : 256
    handlePlaceNode(kind, baseX + offset, 64 + offset)
  }

  const handleMoveNodes = (moves: { id: string; x: number; y: number }[]) => {
    if (!preDragGraphRef.current) {
      preDragGraphRef.current = graph
    }
    const moveMap = new Map(moves.map((m) => [m.id, m]))
    setGraphTransient((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => {
        const next = moveMap.get(n.id)
        return next ? { ...n, x: next.x, y: next.y } : n
      })
    }))
  }

  const handleCommitMove = () => {
    if (preDragGraphRef.current) {
      const before = preDragGraphRef.current
      preDragGraphRef.current = null
      pushHistorySnapshot(before)
    }
  }

  const handleConnectEdge = (fromNodeId: string, toNodeId: string, toPinIndex: number) => {
    if (fromNodeId === toNodeId) return
    // 同一个输入脚只保留最新一条连线，避免双驱动冲突
    const filtered = graph.edges.filter(
      (e) => !(e.toNodeId === toNodeId && e.toPinIndex === toPinIndex)
    )
    const id = `e-${edgeSeqRef.current++}`
    commitGraph(
      {
        ...graph,
        edges: [...filtered, { id, fromNodeId, toNodeId, toPinIndex }]
      },
      { templateId: "" }
    )
    setSelection({ type: "edge", id })
  }

  const handleToggleInputNode = (nodeId: string) => {
    setGraphTransient((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) =>
        n.id === nodeId && n.kind === "INPUT" ? { ...n, value: n.value ? 0 : 1 } : n
      )
    }))
  }

  const handleSelectRow = (row: number) => {
    const n = analysis.inputs.length
    if (n === 0) return
    const bitById = new Map<string, 0 | 1>()
    analysis.inputs.forEach((inp, idx) => {
      bitById.set(inp.id, ((row >> (n - 1 - idx)) & 1) as 0 | 1)
    })
    setGraphTransient((prev) => ({
      ...prev,
      nodes: prev.nodes.map((node) =>
        bitById.has(node.id) ? { ...node, value: bitById.get(node.id) } : node
      )
    }))
  }

  const handleUpdateSelectedNode = (patch: Partial<CircuitNode>) => {
    if (!selectedNode) return
    const nextInputCount = patch.inputCount ?? selectedNode.inputCount
    commitGraph({
      nodes: graph.nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
      edges: graph.edges.filter(
        (e) => !(e.toNodeId === selectedNode.id && e.toPinIndex >= nextInputCount)
      )
    })
  }

  const handleFlipOutputTruthCell = (outputNodeId: string, rowIndex: number) => {
    const n = analysis.inputs.length
    if (n < 2 || n > 4 || analysis.outputAnalyses.length === 0) return
    const entries = analysis.outputAnalyses.map((item) => {
      const nextCol = item.column.slice() as LogicCell[]
      if (item.outputNodeId === outputNodeId) {
        nextCol[rowIndex] = nextCol[rowIndex] === 1 ? 0 : 1
      }
      return {
        outputName: item.outputLabel,
        analysis: analyzeTruthTable(nextCol, n as VarCount)
      }
    })
    const built = buildGraphFromAnalyses(entries, n as VarCount, synthTopology, analysis.inputLabels)
    commitGraph(built.graph, { templateId: "" })
  }

  const handleSynthesizeFromText = () => {
    const res = synthesizeMultiOutputGraph(synthText, synthTopology)
    if (!res.ok) {
      setSynthError(res.error)
      return
    }
    setSynthError(null)
    commitGraph(res.graph, { fit: true, templateId: "" })
    setSelection(null)
  }

  const handleLoadTemplate = (templateId: string) => {
    const tpl = CIRCUIT_TEMPLATES.find((t) => t.id === templateId)
    if (!tpl) return
    const built = tpl.build()
    commitGraph(built, { fit: true, templateId: tpl.id })
    setSelection(null)
    setPlacingKind(null)
    setSynthError(null)
    const tplAnalysis = analyzeCircuitGraph(built)
    if (tplAnalysis.outputAnalyses.length > 0) {
      setSelectedOutputId(tplAnalysis.outputAnalyses[0].outputNodeId)
    }
  }

  const handleClearCanvas = () => {
    commitGraph({ nodes: [], edges: [] }, { templateId: "" })
    setSelection(null)
    setPlacingKind(null)
  }

  const handleExportSvg = () => {
    const xml = exportGraphSvg(graph, symbolStandard, evaluation, routeAllCircuitEdges(graph))
    downloadBlob(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }), "digital-circuit.svg")
  }

  const handleExportPng = () => {
    const xml = exportGraphSvg(graph, symbolStandard, evaluation, routeAllCircuitEdges(graph))
    const { width, height } = computeGraphBounds(graph)
    const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" })
    const url = URL.createObjectURL(svgBlob)
    const img = new Image()
    img.onload = () => {
      const scale = 2
      const canvas = document.createElement("canvas")
      canvas.width = width * scale
      canvas.height = height * scale
      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.scale(scale, scale)
        ctx.fillStyle = "#ffffff"
        ctx.fillRect(0, 0, width, height)
        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob((pngBlob) => {
          if (pngBlob) downloadBlob(pngBlob, "digital-circuit.png")
        }, "image/png")
      }
      URL.revokeObjectURL(url)
    }
    img.onerror = () => URL.revokeObjectURL(url)
    img.src = url
  }

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const currentIdx = INSPECTOR_TABS.findIndex((t) => t.id === inspectorTab)
    let nextIdx: number | null = null
    if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % INSPECTOR_TABS.length
    else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + INSPECTOR_TABS.length) % INSPECTOR_TABS.length
    else if (event.key === "Home") nextIdx = 0
    else if (event.key === "End") nextIdx = INSPECTOR_TABS.length - 1
    if (nextIdx !== null) {
      event.preventDefault()
      const nextId = INSPECTOR_TABS[nextIdx].id
      setInspectorTab(nextId)
      tabRefs.current[nextId]?.focus()
    }
  }

  const ioItems = PALETTE_ITEMS.filter((i) => i.category === "io")
  const gateItems = PALETTE_ITEMS.filter((i) => i.category === "gate")
  const kmapData = activeOutputAnalysis?.kmapAnalysis ?? null
  const activeGroups = kmapData ? (formulaMode === "pos" ? kmapData.posGroups : kmapData.sopGroups) : []

  return (
    <div
      className="dl-shell"
      data-workspace="digital"
      data-copilot-open={copilotOpen && Boolean(copilotDrawer) ? "true" : "false"}
    >
      {/* ① 左侧：器件库 + 经典电路 */}
      <aside className="dl-palette" aria-label="器件库">
        <div className="dl-pal-section">
          <h2 className="dl-pal-title">输入与输出</h2>
          <div className="dl-pal-grid">
            {ioItems.map((item) => (
              <button
                key={item.kind}
                type="button"
                className="dl-pal-btn"
                draggable
                aria-pressed={placingKind === item.kind}
                title="拖拽到画布直接放置；单击后点画布放置；双击快速添加"
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-mathcanvas-digital-kind", item.kind)
                  e.dataTransfer.effectAllowed = "copy"
                }}
                onClick={() => setPlacingKind((cur) => (cur === item.kind ? null : item.kind))}
                onDoubleClick={() => handleQuickAddNode(item.kind)}
              >
                <PaletteMiniIcon kind={item.kind} standard={symbolStandard} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="dl-pal-section">
          <h2 className="dl-pal-title">逻辑门器件</h2>
          <div className="dl-pal-grid">
            {gateItems.map((item) => (
              <button
                key={item.kind}
                type="button"
                className="dl-pal-btn"
                draggable
                aria-pressed={placingKind === item.kind}
                title="拖拽到画布直接放置；单击后点画布放置；双击快速添加"
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-mathcanvas-digital-kind", item.kind)
                  e.dataTransfer.effectAllowed = "copy"
                }}
                onClick={() => setPlacingKind((cur) => (cur === item.kind ? null : item.kind))}
                onDoubleClick={() => handleQuickAddNode(item.kind)}
              >
                <PaletteMiniIcon kind={item.kind} standard={symbolStandard} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="dl-pal-section">
          <h2 className="dl-pal-title">经典多口电路</h2>
          <div className="dl-tpl-list">
            {CIRCUIT_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="dl-tpl-btn"
                aria-pressed={activeTemplateId === tpl.id}
                onClick={() => handleLoadTemplate(tpl.id)}
              >
                <strong>{tpl.name}</strong>
                <small>{tpl.summary}</small>
              </button>
            ))}
          </div>
        </div>
      </aside>

      {/* ② 中央：宽阔可编辑电路画布 */}
      <main className="dl-canvas-column" aria-label="电路编辑画布">
        <div className="dl-stage-bar">
          <span className="dl-stage-hint" data-placing={placingKind ? "true" : "false"}>
            {placingKind
              ? `放置「${PALETTE_ITEMS.find((p) => p.kind === placingKind)?.label ?? placingKind}」· 点击画布任意处放置，Esc/右键取消`
              : "拖引脚直接连线 · 拖器件自动对齐 · Shift+拖框选 · 方向键微调"}
          </span>

          <div className="dl-stage-actions">
            <button type="button" className="dl-ghost-btn" disabled={history.length === 0} onClick={handleUndo} title="撤销 (Ctrl+Z)">
              撤销
            </button>
            <button type="button" className="dl-ghost-btn" disabled={future.length === 0} onClick={handleRedo} title="重做 (Ctrl+Y)">
              重做
            </button>
            <button type="button" className="dl-ghost-btn" disabled={graph.nodes.length === 0} onClick={handleAutoTidy} title="按拓扑层级自动整理器件位置">
              整理
            </button>
            <div className="dl-seg" role="group" aria-label="门符号标准">
              <button type="button" aria-pressed={symbolStandard === "ansi"} onClick={() => setSymbolStandard("ansi")}>
                美标
              </button>
              <button type="button" aria-pressed={symbolStandard === "gb"} onClick={() => setSymbolStandard("gb")}>
                国标
              </button>
            </div>
            <button type="button" className="dl-ghost-btn" onClick={handleClearCanvas}>
              清空
            </button>
            <button type="button" className="dl-ghost-btn" onClick={handleExportSvg}>
              SVG
            </button>
            <button type="button" className="dl-ghost-btn" onClick={handleExportPng}>
              PNG
            </button>
            {onToggleCopilot && (
              <button
                type="button"
                className="dl-ai-btn"
                aria-expanded={copilotOpen}
                onClick={onToggleCopilot}
                title={copilotOpen ? "收起同屏 AI 助手" : "展开同屏 AI 助手（自然语言设计/化简/查错）"}
              >
                ✨ AI 助手
              </button>
            )}
          </div>
        </div>

        <div className="dl-circuit-stage">
          {graph.nodes.length === 0 && !placingKind && (
            <div className="dl-empty-tip">
              从左侧拖拽器件到画布，或直接在右侧输入表达式生成电路
            </div>
          )}
          {agentNotice && (
            <div className="dl-agent-toast" role="status" aria-live="polite">
              <span className="dl-agent-toast-text">✨ {agentNotice.summary}</span>
              <button
                type="button"
                className="dl-agent-toast-undo"
                disabled={history.length === 0}
                onClick={handleUndo}
              >
                撤销
              </button>
              <button
                type="button"
                className="dl-agent-toast-close"
                aria-label="关闭提示"
                onClick={clearAgentNotice}
              >
                ×
              </button>
            </div>
          )}
          <CircuitEditorCanvas
            graph={graph}
            evaluation={evaluation}
            standard={symbolStandard}
            selection={selection}
            placingKind={placingKind}
            fitTrigger={fitTrigger}
            onSelect={setSelection}
            onPlaceNode={handlePlaceNode}
            onMoveNodes={handleMoveNodes}
            onCommitMove={handleCommitMove}
            onConnectEdge={handleConnectEdge}
            onToggleInputNode={handleToggleInputNode}
            onCancelMode={() => setPlacingKind(null)}
            onDuplicateSelected={handleDuplicateSelected}
            onDeleteSelection={handleDeleteSelection}
            onAutoTidy={handleAutoTidy}
            onSelectAll={handleSelectAll}
            onFocusLabelInput={() => {
              setTimeout(() => {
                labelInputRef.current?.focus()
                labelInputRef.current?.select()
              }, 0)
            }}
          />
        </div>

        <footer className="dl-sim-bar" aria-label="实时仿真电平">
          <div className="dl-sim-switches">
            {analysis.inputs.length === 0 ? (
              <span className="dl-sim-empty">添加输入端（IN）即可交互仿真</span>
            ) : (
              analysis.inputs.map((inp) => {
                const bit = inp.value ? 1 : 0
                return (
                  <button
                    key={inp.id}
                    type="button"
                    className="dl-switch-btn"
                    data-high={bit === 1 ? "true" : "false"}
                    aria-pressed={bit === 1}
                    onClick={() => handleToggleInputNode(inp.id)}
                  >
                    <span className="dl-switch-var">{inp.label}</span>
                    <span className="dl-switch-val">{bit}</span>
                  </button>
                )
              })
            )}
          </div>

          <div className="dl-sim-output">
            <span className="dl-gate-count">{gateCount} 门</span>
            {analysis.outputs.map((out) => {
              const val = evaluation.nodeValues[out.id] ?? 0
              return (
                <span
                  key={out.id}
                  className="dl-output-pill"
                  data-high={val === 1 ? "true" : "false"}
                  data-testid={`live-output-${out.label}`}
                >
                  <span className="dl-switch-var">{out.label}</span>={val}
                </span>
              )
            })}
          </div>
        </footer>
      </main>

      {/* ③ 右侧：属性与逻辑分析栏（卡诺图 / 真值表 / 波形 / 表达式综合） */}
      <aside className="dl-inspector" aria-label="属性与逻辑分析">
        {/* 1. 选中器件属性（仅选中时出现，常态不占位） */}
        {selection && (
          <section className="dl-card dl-card-props" aria-label="选中对象属性">
            <div className="dl-card-head">
              <h3>
                {selectedNode
                  ? `器件属性 · ${selectedNode.label}`
                  : selection.type === "nodes"
                    ? `已选中 ${selection.ids.length} 个器件`
                    : "已选中导线"}
              </h3>
              <div className="dl-prop-head-actions">
                {selection.type === "nodes" && (
                  <button type="button" className="dl-ghost-btn" onClick={handleDuplicateSelected} title="复制选中器件 (Ctrl+D)">
                    复制
                  </button>
                )}
                <button type="button" className="dl-danger-btn" onClick={handleDeleteSelection}>
                  删除
                </button>
              </div>
            </div>
            {selectedNode && (
              <div className="dl-prop-grid">
                <label className="dl-prop-row">
                  <span>标签名</span>
                  <input
                    ref={labelInputRef}
                    type="text"
                    aria-label="器件标签名"
                    value={selectedNode.label}
                    onChange={(e) => handleUpdateSelectedNode({ label: e.target.value })}
                  />
                </label>
                {GATE_KIND_OPTIONS.includes(selectedNode.kind) && (
                  <>
                    <label className="dl-prop-row">
                      <span>门类型</span>
                      <select
                        aria-label="门类型"
                        value={selectedNode.kind}
                        onChange={(e) => {
                          const nextKind = e.target.value as CircuitNodeKind
                          handleUpdateSelectedNode({
                            kind: nextKind,
                            label: nextKind,
                            inputCount: nextKind === "NOT" ? 1 : Math.max(2, selectedNode.inputCount)
                          })
                        }}
                      >
                        {GATE_KIND_OPTIONS.map((k) => (
                          <option key={k} value={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                    {selectedNode.kind !== "NOT" && (
                      <div className="dl-prop-row">
                        <span>输入脚数</span>
                        <div className="dl-seg" role="group" aria-label="输入脚数">
                          {[2, 3, 4].map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              aria-pressed={selectedNode.inputCount === cnt}
                              onClick={() => handleUpdateSelectedNode({ inputCount: cnt })}
                            >
                              {cnt} 脚
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* 2. 实时逻辑分析卡（多输出切换 + 卡诺图 / 真值表 / 波形） */}
        <section className="dl-card dl-card-analysis" aria-label="实时逻辑分析">
          <div className="dl-card-head">
            <h3>逻辑分析</h3>
            {analysis.outputs.length > 1 && (
              <div className="dl-output-tabs" role="group" aria-label="选择要分析的输出端">
                {analysis.outputAnalyses.map((item) => (
                  <button
                    key={item.outputNodeId}
                    type="button"
                    className="dl-out-pill-btn"
                    aria-pressed={activeOutputAnalysis?.outputNodeId === item.outputNodeId}
                    onClick={() => setSelectedOutputId(item.outputNodeId)}
                  >
                    {item.outputLabel}
                  </button>
                ))}
              </div>
            )}
          </div>

          {analysis.hasCycle && (
            <p className="dl-warn-note" role="status">
              检测到组合环路，真值表仅供参考。
            </p>
          )}

          <div className="dl-pane-head">
            <div
              className="dl-tablist"
              role="tablist"
              aria-label="分析视图切换"
              onKeyDown={handleTabKeyDown}
            >
              {INSPECTOR_TABS.map((tab) => {
                const selected = inspectorTab === tab.id
                return (
                  <button
                    key={tab.id}
                    ref={(el) => { tabRefs.current[tab.id] = el }}
                    id={`${idPrefix}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    tabIndex={selected ? 0 : -1}
                    aria-selected={selected}
                    onClick={() => setInspectorTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
            {inspectorTab === "kmap" && kmapData && (
              <div className="dl-seg dl-seg-xs" role="group" aria-label="化简形式">
                <button type="button" aria-pressed={formulaMode === "sop"} onClick={() => setFormulaMode("sop")}>
                  SOP
                </button>
                <button type="button" aria-pressed={formulaMode === "pos"} onClick={() => setFormulaMode("pos")}>
                  POS
                </button>
              </div>
            )}
          </div>

          <div className="dl-tabpanels">
            {/* 卡诺图面板 */}
            <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-kmap`} hidden={inspectorTab !== "kmap"}>
              <div className="dl-panel-inner">
                {!activeOutputAnalysis ? (
                  <p className="dl-empty-analysis">画布中添加输出端（OUT）后自动生成卡诺图与表达式。</p>
                ) : kmapData ? (
                  <KarnaughMapView
                    varCount={kmapData.varCount}
                    variableLabels={analysis.inputLabels}
                    cells={kmapData.cells}
                    groups={activeGroups}
                    activeMinterm={activeRowIndex}
                    highlightedGroupId={highlightedGroupId}
                    onToggleCell={(m) => handleFlipOutputTruthCell(activeOutputAnalysis.outputNodeId, m)}
                    onSelectMinterm={handleSelectRow}
                  />
                ) : (
                  <p className="dl-empty-analysis">
                    当前为 {analysis.inputs.length} 个输入变量（卡诺图支持 2–4 变量），请切至「真值表」查看完整结果。
                  </p>
                )}
              </div>
            </div>

            {/* 多输入多输出真值表面板 */}
            <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-truth`} hidden={inspectorTab !== "truth"}>
              <div className="dl-panel-inner">
                {analysis.outputs.length === 0 ? (
                  <p className="dl-empty-analysis">画布中暂无输出端（OUT）。</p>
                ) : analysis.tooManyInputs ? (
                  <p className="dl-empty-analysis">输入超过 6 个（超过 64 行），请通过底部开关做交互仿真。</p>
                ) : (
                  <div className="dl-table-wrap" tabIndex={0} role="region" aria-label="多输出逻辑真值表">
                    <table className="dl-truth-table">
                      <thead>
                        <tr>
                          <th scope="col">#</th>
                          {analysis.inputLabels.map((name, i) => (
                            <th key={`in-${i}`} scope="col" className="dl-th-var">{name}</th>
                          ))}
                          {analysis.outputAnalyses.map((out) => (
                            <th key={out.outputNodeId} scope="col" className="dl-th-var dl-th-out">
                              {out.outputLabel}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {Array.from({ length: analysis.rowCount }, (_, row) => {
                          const n = analysis.inputs.length
                          const isActive = row === activeRowIndex
                          return (
                            <tr
                              key={row}
                              data-active={isActive ? "true" : "false"}
                              onClick={() => handleSelectRow(row)}
                            >
                              <th scope="row" className="dl-row-idx">{row}</th>
                              {Array.from({ length: n }, (_, bIdx) => (
                                <td key={bIdx}>{(row >> (n - 1 - bIdx)) & 1}</td>
                              ))}
                              {analysis.outputAnalyses.map((out) => {
                                const val = out.column[row] ?? 0
                                const editable = n >= 2 && n <= 4
                                return (
                                  <td key={out.outputNodeId}>
                                    {editable ? (
                                      <button
                                        type="button"
                                        className="dl-truth-toggle"
                                        data-value={String(val)}
                                        aria-label={`${out.outputLabel} 第 ${row} 行输出 ${val}`}
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          handleFlipOutputTruthCell(out.outputNodeId, row)
                                          handleSelectRow(row)
                                        }}
                                      >
                                        {val}
                                      </button>
                                    ) : (
                                      <span className="dl-truth-val" data-value={String(val)}>{val}</span>
                                    )}
                                  </td>
                                )
                              })}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* 多输出时序波形面板 */}
            <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-wave`} hidden={inspectorTab !== "wave"}>
              <div className="dl-panel-inner">
                {analysis.outputs.length === 0 || analysis.tooManyInputs ? (
                  <p className="dl-empty-analysis">需要 1–6 个输入端与至少 1 个输出端以生成波形。</p>
                ) : (
                  <TimingWaveformSvg
                    inputLabels={analysis.inputLabels}
                    outputs={analysis.outputAnalyses.map((o) => ({
                      id: o.outputNodeId,
                      label: o.outputLabel,
                      column: o.column
                    }))}
                    rowCount={analysis.rowCount}
                    activeRow={activeRowIndex}
                    onSelectRow={handleSelectRow}
                  />
                )}
              </div>
            </div>
          </div>

          {/* 底部反推最简式摘要 */}
          {activeOutputAnalysis && (
            <div className="dl-result-card" aria-live="polite">
              <div className="dl-formula-line" data-testid="simplified-formula">
                <span className="dl-lit">{activeOutputAnalysis.outputLabel}</span>
                <span className="dl-op">=</span>
                {kmapData ? (
                  activeGroups.length === 0 ? (
                    <span className="dl-const-val">{formulaMode === "pos" ? "1" : "0"}</span>
                  ) : (
                    activeGroups.map((g, idx) => {
                      const color = KMAP_LOOP_PALETTE[g.colorIndex % KMAP_LOOP_PALETTE.length]
                      return (
                        <span key={g.id} className="dl-term-cluster">
                          {idx > 0 && <span className="dl-op">{formulaMode === "pos" ? "·" : "+"}</span>}
                          <span
                            className="dl-term-chip"
                            style={{
                              borderColor: highlightedGroupId === g.id ? color.stroke : "transparent",
                              background: color.fill
                            }}
                            onMouseEnter={() => setHighlightedGroupId(g.id)}
                            onMouseLeave={() => setHighlightedGroupId(null)}
                          >
                            <TermFormula group={g} mode={formulaMode} inputLabels={analysis.inputLabels} />
                          </span>
                        </span>
                      )
                    })
                  )
                ) : (
                  <span className="dl-const-val">{activeOutputAnalysis.sopDisplay}</span>
                )}
              </div>

              {kmapData && (
                <div className="dl-meta-line">
                  <span className="dl-minterm-text">{kmapData.mintermNotation}</span>
                  {formulaMode === "sop" && kmapData.hazards.length > 0 && (
                    <button
                      type="button"
                      className="dl-hazard-pill"
                      onClick={handleEliminateHazards}
                      title="点击自动补入共识冗余项并重绘无冒险电路"
                    >
                      静态 1 冒险 · 点击消冒险 (+{kmapData.hazards[0].consensusTerm})
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 3. 多输出表达式快速综合卡 */}
        <section className="dl-card dl-card-synth" aria-label="表达式生成电路">
          <div className="dl-card-head">
            <h3>表达式生成电路</h3>
            <span className="dl-card-sub">支持多行多输出</span>
          </div>
          <textarea
            className="dl-synth-textarea"
            aria-label="多输出布尔表达式"
            rows={2}
            value={synthText}
            onChange={(e) => setSynthText(e.target.value)}
            placeholder={"S = A ^ B ^ C\nCout = AB + BC + AC"}
            spellCheck={false}
          />
          {synthError && <p className="dl-synth-err" role="alert">{synthError}</p>}
          <div className="dl-synth-actions">
            <select
              className="dl-synth-select"
              aria-label="综合门型"
              value={synthTopology}
              onChange={(e) => setSynthTopology(e.target.value as CircuitTopology)}
            >
              {TOPOLOGY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>
            <button type="button" className="dl-primary-btn" onClick={handleSynthesizeFromText}>
              生成电路
            </button>
          </div>
        </section>
      </aside>

      {/* ④ 可选同屏 AI 助手抽屉（默认收起，保持页面简洁） */}
      {copilotDrawer}
    </div>
  )
}
