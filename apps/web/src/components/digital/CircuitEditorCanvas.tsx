import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from "react"
import {
  computeGraphRect,
  gateShapeAnsi,
  gbGateSymbol,
  getInputPinPos,
  getOutputPinPos,
  nodeMetrics,
  routeOrthogonalWire,
  snapToGrid,
  type CircuitGraph,
  type CircuitNode,
  type CircuitNodeKind,
  type GraphEvaluation,
  type Point2
} from "../../digital/circuitGraph"
import { computeWireJunctionDots, routeAllCircuitEdges } from "../../digital/wireRouter"
import type { GateSymbolStandard } from "../../digital/circuitSynthesizer"

export type CanvasSelection =
  | { type: "nodes"; ids: string[] }
  | { type: "edge"; id: string }
  | null

interface ViewportCamera {
  x: number
  y: number
  zoom: number
}

interface WiringSession {
  /** 从输出脚拉出 ("out") 或从输入脚反向拉出 ("in") */
  fromSide: "out" | "in"
  nodeId: string
  pinIndex: number
  startClientX: number
  startClientY: number
  dragged: boolean
}

interface SnappedTargetPort {
  side: "in" | "out"
  nodeId: string
  pinIndex: number
  pos: Point2
}

interface ContextMenuState {
  x: number
  y: number
  target: "node" | "edge" | "canvas"
}

const MIN_ZOOM = 0.35
const MAX_ZOOM = 2.5
const PORT_MAGNET_RADIUS = 18

interface CircuitEditorCanvasProps {
  graph: CircuitGraph
  evaluation: GraphEvaluation
  standard: GateSymbolStandard
  selection: CanvasSelection
  placingKind: CircuitNodeKind | null
  fitTrigger: number
  onSelect: (selection: CanvasSelection) => void
  onPlaceNode: (kind: CircuitNodeKind, x: number, y: number) => void
  onMoveNodes: (deltas: { id: string; x: number; y: number }[]) => void
  onCommitMove: () => void
  onConnectEdge: (fromNodeId: string, toNodeId: string, toPinIndex: number) => void
  onToggleInputNode: (nodeId: string) => void
  onCancelMode: () => void
  onDuplicateSelected: () => void
  onDeleteSelection: () => void
  onAutoTidy: () => void
  onSelectAll: () => void
  onFocusLabelInput?: () => void
}

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z))
}

function computeFitCamera(graph: CircuitGraph, stageW: number, stageH: number): ViewportCamera {
  if (graph.nodes.length === 0) return { x: 0, y: 0, zoom: 1 }
  const rect = computeGraphRect(graph)
  const pad = 48
  const fitZoom = clampZoom(
    Math.min(
      1.15,
      (stageW - pad * 2) / Math.max(120, rect.width),
      (stageH - pad * 2) / Math.max(100, rect.height)
    )
  )
  const viewW = stageW / fitZoom
  const viewH = stageH / fitZoom
  const cx = rect.minX + rect.width / 2
  const cy = rect.minY + rect.height / 2
  return {
    x: Math.round(cx - viewW / 2),
    y: Math.round(cy - viewH / 2),
    zoom: fitZoom
  }
}

export function CircuitEditorCanvas({
  graph,
  evaluation,
  standard,
  selection,
  placingKind,
  fitTrigger,
  onSelect,
  onPlaceNode,
  onMoveNodes,
  onCommitMove,
  onConnectEdge,
  onToggleInputNode,
  onCancelMode,
  onDuplicateSelected,
  onDeleteSelection,
  onAutoTidy,
  onSelectAll,
  onFocusLabelInput
}: CircuitEditorCanvasProps) {
  const patternPrefix = useId().replaceAll(":", "")
  const containerRef = useRef<HTMLDivElement | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)

  const [stageSize, setStageSize] = useState({ width: 720, height: 420 })
  const [camera, setCamera] = useState<ViewportCamera>({ x: -24, y: -16, zoom: 1 })
  const [canvasTool, setCanvasTool] = useState<"pan" | "select">("pan")
  const [spacePressed, setSpacePressed] = useState(false)

  const [dragging, setDragging] = useState<{
    anchorNodeId: string
    startWorldX: number
    startWorldY: number
    origins: { id: string; x: number; y: number }[]
    moved: boolean
  } | null>(null)

  const [panning, setPanning] = useState<{
    startClientX: number
    startClientY: number
    startCamX: number
    startCamY: number
    moved: boolean
  } | null>(null)

  const [marquee, setMarquee] = useState<{
    startX: number
    startY: number
    curX: number
    curY: number
  } | null>(null)

  const [wiring, setWiring] = useState<WiringSession | null>(null)
  const [cursorWorld, setCursorWorld] = useState<Point2 | null>(null)
  const [snapGuideY, setSnapGuideY] = useState<number | null>(null)
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)

  const selectedNodeSet = useMemo(
    () => new Set(selection?.type === "nodes" ? selection.ids : []),
    [selection]
  )

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const updateSize = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 20 && rect.height > 20) {
        setStageSize({ width: Math.round(rect.width), height: Math.round(rect.height) })
      }
    }
    updateSize()
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateSize)
      ro.observe(el)
      return () => ro.disconnect()
    }
    window.addEventListener("resize", updateSize)
    return () => window.removeEventListener("resize", updateSize)
  }, [])

  // Space 临时抓手平移 & Esc 取消连线/右键菜单
  useEffect(() => {
    const isTextTarget = (t: EventTarget | null) => {
      const el = t as HTMLElement | null
      return Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable))
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWiring(null)
        setContextMenu(null)
        return
      }
      if (e.code === "Space" && !e.repeat && !isTextTarget(e.target)) {
        setSpacePressed(true)
      }
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false)
    }
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("keyup", onKeyUp)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("keyup", onKeyUp)
    }
  }, [])

  const graphRef = useRef(graph)
  graphRef.current = graph
  const stageSizeRef = useRef(stageSize)
  stageSizeRef.current = stageSize

  useEffect(() => {
    setCamera(computeFitCamera(graphRef.current, stageSizeRef.current.width, stageSizeRef.current.height))
  }, [fitTrigger])

  const clientToWorld = useCallback(
    (clientX: number, clientY: number): Point2 => {
      const svg = svgRef.current
      if (!svg) return { x: 0, y: 0 }
      const rect = svg.getBoundingClientRect()
      const sx = rect.width > 0 ? clientX - rect.left : 0
      const sy = rect.height > 0 ? clientY - rect.top : 0
      return {
        x: camera.x + sx / camera.zoom,
        y: camera.y + sy / camera.zoom
      }
    },
    [camera]
  )

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = svg.getBoundingClientRect()
      const sx = event.clientX - rect.left
      const sy = event.clientY - rect.top
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      setCamera((prev) => {
        const nextZoom = clampZoom(prev.zoom * factor)
        if (Math.abs(nextZoom - prev.zoom) < 1e-4) return prev
        const worldX = prev.x + sx / prev.zoom
        const worldY = prev.y + sy / prev.zoom
        return {
          x: worldX - sx / nextZoom,
          y: worldY - sy / nextZoom,
          zoom: nextZoom
        }
      })
    }
    svg.addEventListener("wheel", onWheel, { passive: false })
    return () => svg.removeEventListener("wheel", onWheel)
  }, [])

  const zoomAtCenter = (factor: number) => {
    setCamera((prev) => {
      const nextZoom = clampZoom(prev.zoom * factor)
      const cx = prev.x + stageSize.width / (2 * prev.zoom)
      const cy = prev.y + stageSize.height / (2 * prev.zoom)
      return {
        x: cx - stageSize.width / (2 * nextZoom),
        y: cy - stageSize.height / (2 * nextZoom),
        zoom: nextZoom
      }
    })
  }

  const handleFitView = () => {
    setCamera(computeFitCamera(graph, stageSize.width, stageSize.height))
  }

  const handleResetZoom = () => {
    setCamera((prev) => {
      const cx = prev.x + stageSize.width / (2 * prev.zoom)
      const cy = prev.y + stageSize.height / (2 * prev.zoom)
      return {
        x: Math.round(cx - stageSize.width / 2),
        y: Math.round(cy - stageSize.height / 2),
        zoom: 1
      }
    })
  }

  const nodeMap = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph.nodes])
  const routedEdges = useMemo(() => routeAllCircuitEdges(graph), [graph])
  const junctionDots = useMemo(() => computeWireJunctionDots(graph, routedEdges), [graph, routedEdges])

  /** 连线时磁吸寻找鼠标附近 18px 内最近的可兼容对端引脚 */
  const snappedTargetPort = useMemo<SnappedTargetPort | null>(() => {
    if (!wiring || !cursorWorld) return null
    let best: SnappedTargetPort | null = null
    let bestDist = PORT_MAGNET_RADIUS / Math.max(0.6, camera.zoom)

    for (const node of graph.nodes) {
      if (node.id === wiring.nodeId) continue
      if (wiring.fromSide === "out") {
        for (let p = 0; p < node.inputCount; p += 1) {
          const pos = getInputPinPos(node, p)
          const d = Math.hypot(pos.x - cursorWorld.x, pos.y - cursorWorld.y)
          if (d < bestDist) {
            bestDist = d
            best = { side: "in", nodeId: node.id, pinIndex: p, pos }
          }
        }
      } else {
        const pos = getOutputPinPos(node)
        if (!pos) continue
        const d = Math.hypot(pos.x - cursorWorld.x, pos.y - cursorWorld.y)
        if (d < bestDist) {
          bestDist = d
          best = { side: "out", nodeId: node.id, pinIndex: 0, pos }
        }
      }
    }
    return best
  }, [camera.zoom, cursorWorld, graph.nodes, wiring])

  const commitWiringToTarget = useCallback(
    (session: WiringSession, target: SnappedTargetPort) => {
      if (session.fromSide === "out" && target.side === "in") {
        onConnectEdge(session.nodeId, target.nodeId, target.pinIndex)
      } else if (session.fromSide === "in" && target.side === "out") {
        onConnectEdge(target.nodeId, session.nodeId, session.pinIndex)
      }
    },
    [onConnectEdge]
  )

  const snapYWithConnectedPins = useCallback(
    (anchorNodeId: string, rawY: number, movingIds: ReadonlySet<string>): { y: number; guideY: number | null } => {
      const node = nodeMap.get(anchorNodeId)
      if (!node) return { y: snapToGrid(rawY), guideY: null }
      const m = nodeMetrics(node)
      const snappedGridY = snapToGrid(rawY)

      let bestY = snappedGridY
      let bestDist = 7
      let guideY: number | null = null

      for (const edge of graph.edges) {
        if (edge.toNodeId === anchorNodeId && !movingIds.has(edge.fromNodeId)) {
          const fromNode = nodeMap.get(edge.fromNodeId)
          if (!fromNode) continue
          const srcPin = getOutputPinPos(fromNode)
          if (!srcPin) continue
          const pinOffset = node.inputCount <= 1 ? m.height / 2 : (edge.toPinIndex + 1) * 16
          const alignedNodeY = srcPin.y - pinOffset
          const dist = Math.abs(rawY - alignedNodeY)
          if (dist < bestDist) {
            bestDist = dist
            bestY = alignedNodeY
            guideY = srcPin.y
          }
        } else if (edge.fromNodeId === anchorNodeId && m.hasOutput && !movingIds.has(edge.toNodeId)) {
          const toNode = nodeMap.get(edge.toNodeId)
          if (!toNode) continue
          const dstPin = getInputPinPos(toNode, edge.toPinIndex)
          const alignedNodeY = dstPin.y - m.height / 2
          const dist = Math.abs(rawY - alignedNodeY)
          if (dist < bestDist) {
            bestDist = dist
            bestY = alignedNodeY
            guideY = dstPin.y
          }
        }
      }

      return { y: bestY, guideY }
    },
    [graph.edges, nodeMap]
  )

  const handleCanvasPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    setContextMenu(null)
    if (event.button === 2) return
    const pt = clientToWorld(event.clientX, event.clientY)

    if (event.button === 1 || spacePressed) {
      event.preventDefault()
      setPanning({
        startClientX: event.clientX,
        startClientY: event.clientY,
        startCamX: camera.x,
        startCamY: camera.y,
        moved: false
      })
      return
    }

    if (placingKind) {
      const m = nodeMetrics({
        kind: placingKind,
        inputCount: placingKind === "NOT" || placingKind === "OUTPUT" ? 1 : 2
      })
      onPlaceNode(placingKind, snapToGrid(pt.x - m.width / 2), snapToGrid(pt.y - m.height / 2))
      return
    }

    if (wiring) {
      if (snappedTargetPort) {
        commitWiringToTarget(wiring, snappedTargetPort)
      }
      setWiring(null)
      return
    }

    // Shift+拖动空白 或处于「框选」工具时，拉出蓝色多选框
    if (event.shiftKey || canvasTool === "select") {
      setMarquee({ startX: pt.x, startY: pt.y, curX: pt.x, curY: pt.y })
      return
    }

    setPanning({
      startClientX: event.clientX,
      startClientY: event.clientY,
      startCamX: camera.x,
      startCamY: camera.y,
      moved: false
    })
  }

  const handleCanvasPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (panning) {
      const dx = event.clientX - panning.startClientX
      const dy = event.clientY - panning.startClientY
      const moved = panning.moved || Math.hypot(dx, dy) > 3
      if (moved) {
        setCamera((prev) => ({
          ...prev,
          x: panning.startCamX - dx / prev.zoom,
          y: panning.startCamY - dy / prev.zoom
        }))
        if (!panning.moved) setPanning((prev) => (prev ? { ...prev, moved: true } : null))
      }
      return
    }

    const pt = clientToWorld(event.clientX, event.clientY)
    setCursorWorld(pt)

    if (wiring && !wiring.dragged) {
      if (Math.hypot(event.clientX - wiring.startClientX, event.clientY - wiring.startClientY) > 6) {
        setWiring((prev) => (prev ? { ...prev, dragged: true } : null))
      }
    }

    if (marquee) {
      setMarquee((prev) => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null))
      return
    }

    if (dragging) {
      const anchorOrigin = dragging.origins.find((o) => o.id === dragging.anchorNodeId)
      if (!anchorOrigin) return
      const movingIds = new Set(dragging.origins.map((o) => o.id))
      const rawAnchorX = anchorOrigin.x + (pt.x - dragging.startWorldX)
      const rawAnchorY = anchorOrigin.y + (pt.y - dragging.startWorldY)
      const snappedX = snapToGrid(rawAnchorX)
      const { y: snappedY, guideY } = snapYWithConnectedPins(dragging.anchorNodeId, rawAnchorY, movingIds)
      const deltaX = snappedX - anchorOrigin.x
      const deltaY = snappedY - anchorOrigin.y
      setSnapGuideY(guideY)
      onMoveNodes(dragging.origins.map((o) => ({ id: o.id, x: o.x + deltaX, y: o.y + deltaY })))
      if (!dragging.moved && (deltaX !== 0 || deltaY !== 0)) {
        setDragging((prev) => (prev ? { ...prev, moved: true } : null))
      }
    }
  }

  const handleCanvasPointerUp = () => {
    if (wiring && wiring.dragged) {
      if (snappedTargetPort) {
        commitWiringToTarget(wiring, snappedTargetPort)
      }
      setWiring(null)
    }

    if (marquee) {
      const x1 = Math.min(marquee.startX, marquee.curX)
      const x2 = Math.max(marquee.startX, marquee.curX)
      const y1 = Math.min(marquee.startY, marquee.curY)
      const y2 = Math.max(marquee.startY, marquee.curY)
      if (x2 - x1 > 4 || y2 - y1 > 4) {
        const hitIds = graph.nodes
          .filter((n) => {
            const m = nodeMetrics(n)
            return n.x + m.width >= x1 && n.x <= x2 && n.y + m.height >= y1 && n.y <= y2
          })
          .map((n) => n.id)
        onSelect(hitIds.length > 0 ? { type: "nodes", ids: hitIds } : null)
      } else {
        onSelect(null)
      }
      setMarquee(null)
    }

    if (panning) {
      if (!panning.moved) onSelect(null)
      setPanning(null)
    }
    if (dragging) {
      if (dragging.moved) onCommitMove()
      setDragging(null)
      setSnapGuideY(null)
    }
  }

  const startNodeDrag = (event: ReactPointerEvent, node: CircuitNode) => {
    setContextMenu(null)
    if (event.button === 1 || event.button === 2 || spacePressed || placingKind) return
    event.stopPropagation()

    // 若正在点击式连线，且点到节点本身时放过（端口热区已单独拦截）
    if (wiring) return

    const pt = clientToWorld(event.clientX, event.clientY)
    let activeIds: string[]
    if (event.shiftKey) {
      const next = new Set(selectedNodeSet)
      if (next.has(node.id)) next.delete(node.id)
      else next.add(node.id)
      activeIds = [...next]
      onSelect(activeIds.length > 0 ? { type: "nodes", ids: activeIds } : null)
      if (!next.has(node.id)) return
    } else if (selectedNodeSet.has(node.id)) {
      activeIds = [...selectedNodeSet]
    } else {
      activeIds = [node.id]
      onSelect({ type: "nodes", ids: activeIds })
    }

    const origins = activeIds
      .map((id) => nodeMap.get(id))
      .filter((n): n is CircuitNode => Boolean(n))
      .map((n) => ({ id: n.id, x: n.x, y: n.y }))

    setDragging({
      anchorNodeId: node.id,
      startWorldX: pt.x,
      startWorldY: pt.y,
      origins,
      moved: false
    })
  }

  // 支持从左侧器件库直接拖拽放置到画布精准网格点
  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes("application/x-mathcanvas-digital-kind")) {
      event.preventDefault()
      event.dataTransfer.dropEffect = "copy"
    }
  }

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    const kind = event.dataTransfer.getData("application/x-mathcanvas-digital-kind") as CircuitNodeKind
    if (!kind) return
    event.preventDefault()
    const pt = clientToWorld(event.clientX, event.clientY)
    const m = nodeMetrics({
      kind,
      inputCount: kind === "NOT" || kind === "OUTPUT" ? 1 : 2
    })
    onPlaceNode(kind, snapToGrid(pt.x - m.width / 2), snapToGrid(pt.y - m.height / 2))
  }

  const openContextMenu = (event: ReactMouseEvent, target: "node" | "edge" | "canvas") => {
    event.preventDefault()
    event.stopPropagation()
    if (wiring || placingKind) {
      setWiring(null)
      onCancelMode()
      return
    }
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    setContextMenu({
      x: Math.min(rect.width - 150, Math.max(8, event.clientX - rect.left)),
      y: Math.min(rect.height - 130, Math.max(8, event.clientY - rect.top)),
      target
    })
  }

  const wiringPreviewPoints = useMemo(() => {
    if (!wiring || !cursorWorld) return null
    const srcNode = nodeMap.get(wiring.nodeId)
    if (!srcNode) return null
    const startPt =
      wiring.fromSide === "out"
        ? getOutputPinPos(srcNode)
        : getInputPinPos(srcNode, wiring.pinIndex)
    if (!startPt) return null
    const endPt = snappedTargetPort
      ? snappedTargetPort.pos
      : { x: Math.round(cursorWorld.x), y: Math.round(cursorWorld.y) }
    return wiring.fromSide === "out"
      ? routeOrthogonalWire(startPt, endPt)
      : routeOrthogonalWire(endPt, startPt)
  }, [cursorWorld, nodeMap, snappedTargetPort, wiring])

  const ghostNode = useMemo(() => {
    if (!placingKind || !cursorWorld) return null
    const inputCount =
      placingKind === "INPUT" || placingKind === "CONST0" || placingKind === "CONST1"
        ? 0
        : placingKind === "NOT" || placingKind === "OUTPUT"
          ? 1
          : 2
    const m = nodeMetrics({ kind: placingKind, inputCount })
    return {
      kind: placingKind,
      x: snapToGrid(cursorWorld.x - m.width / 2),
      y: snapToGrid(cursorWorld.y - m.height / 2),
      width: m.width,
      height: m.height
    }
  }, [cursorWorld, placingKind])

  const viewWidth = stageSize.width / camera.zoom
  const viewHeight = stageSize.height / camera.zoom
  const zoomPercent = `${Math.round(camera.zoom * 100)}%`
  const minorGridId = `dl-grid-minor-${patternPrefix}`
  const majorGridId = `dl-grid-major-${patternPrefix}`
  const effectiveMode = spacePressed ? "pan" : canvasTool

  return (
    <div
      ref={containerRef}
      className="dl-stage-viewport"
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* 悬浮模式切换 + 缩放控件 */}
      <div className="dl-viewport-controls" role="group" aria-label="电路画布视图控制">
        <button
          type="button"
          aria-pressed={effectiveMode === "pan"}
          title="拖空白平移画布（随时可按住 Space 临时平移）"
          onClick={() => setCanvasTool("pan")}
        >
          平移
        </button>
        <button
          type="button"
          aria-pressed={effectiveMode === "select"}
          title="拖空白框选多个器件（也可按住 Shift 临时框选）"
          onClick={() => setCanvasTool("select")}
        >
          框选
        </button>
        <span className="dl-vc-sep" aria-hidden="true" />
        <button type="button" aria-label="缩小电路画布" title="缩小（滚轮向下）" onClick={() => zoomAtCenter(1 / 1.2)}>
          −
        </button>
        <button
          type="button"
          className="dl-zoom-readout"
          data-zoom-readout="true"
          title="点击恢复 100% 缩放"
          onClick={handleResetZoom}
        >
          {zoomPercent}
        </button>
        <button type="button" aria-label="放大电路画布" title="放大（滚轮向上）" onClick={() => zoomAtCenter(1.2)}>
          ＋
        </button>
        <button type="button" aria-label="适应画布" title="居中并适配所有器件" onClick={handleFitView}>
          适应
        </button>
      </div>

      {/* 简洁右键菜单 */}
      {contextMenu && (
        <div
          className="dl-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {contextMenu.target === "node" && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDuplicateSelected()
                  setContextMenu(null)
                }}
              >
                复制器件 <kbd>Ctrl+D</kbd>
              </button>
              <button
                type="button"
                role="menuitem"
                className="is-danger"
                onClick={() => {
                  onDeleteSelection()
                  setContextMenu(null)
                }}
              >
                删除 <kbd>Del</kbd>
              </button>
            </>
          )}
          {contextMenu.target === "edge" && (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() => {
                onDeleteSelection()
                setContextMenu(null)
              }}
            >
              删除导线 <kbd>Del</kbd>
            </button>
          )}
          {contextMenu.target === "canvas" && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  handleFitView()
                  setContextMenu(null)
                }}
              >
                适应画布
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onAutoTidy()
                  setContextMenu(null)
                }}
              >
                一键整理布局
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onSelectAll()
                  setContextMenu(null)
                }}
              >
                全选器件 <kbd>Ctrl+A</kbd>
              </button>
            </>
          )}
        </div>
      )}

      <svg
        ref={svgRef}
        className="dl-circuit-svg"
        data-placing={placingKind ? "true" : "false"}
        data-wiring={wiring ? "true" : "false"}
        data-panning={panning?.moved ? "true" : "false"}
        data-tool={effectiveMode}
        data-zoom={camera.zoom.toFixed(2)}
        viewBox={`${camera.x} ${camera.y} ${viewWidth} ${viewHeight}`}
        role="img"
        aria-label="可编辑数字逻辑电路画布"
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onContextMenu={(e) => openContextMenu(e, "canvas")}
        onPointerLeave={() => {
          setCursorWorld(null)
          setPanning(null)
          setMarquee(null)
          if (dragging) {
            if (dragging.moved) onCommitMove()
            setDragging(null)
            setSnapGuideY(null)
          }
        }}
      >
        <defs>
          <pattern id={minorGridId} width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M 16 0 L 0 0 0 16" fill="none" stroke="#edf2f7" strokeWidth="1" />
          </pattern>
          <pattern id={majorGridId} width="80" height="80" patternUnits="userSpaceOnUse">
            <rect width="80" height="80" fill={`url(#${minorGridId})`} />
            <path d="M 80 0 L 0 0 0 80" fill="none" stroke="#dfe7f1" strokeWidth="1" />
          </pattern>
        </defs>

        <rect
          x={camera.x - 160}
          y={camera.y - 160}
          width={viewWidth + 320}
          height={viewHeight + 320}
          fill={`url(#${majorGridId})`}
        />

        {snapGuideY !== null && (
          <line
            x1={camera.x}
            y1={snapGuideY}
            x2={camera.x + viewWidth}
            y2={snapGuideY}
            stroke="#0ea5e9"
            strokeWidth={1 / camera.zoom}
            strokeDasharray="4 4"
            opacity="0.72"
            pointerEvents="none"
          />
        )}

        {/* 避障正交导线 */}
        {graph.edges.map((edge) => {
          const pts = routedEdges.get(edge.id)
          if (!pts || pts.length < 2) return null
          const high = evaluation.nodeValues[edge.fromNodeId] === 1
          const isSelected = selection?.type === "edge" && selection.id === edge.id
          const isHovered = hoveredEdgeId === edge.id
          const stroke = isSelected ? "#0f766e" : high ? "#2563eb" : isHovered ? "#334155" : "#64748b"
          const ptsAttr = pts.map((p) => `${p.x},${p.y}`).join(" ")

          return (
            <g
              key={edge.id}
              className="dl-edge-group"
              onPointerEnter={() => setHoveredEdgeId(edge.id)}
              onPointerLeave={() => setHoveredEdgeId((prev) => (prev === edge.id ? null : prev))}
              onPointerDown={(e) => {
                setContextMenu(null)
                if (e.button === 1 || e.button === 2 || spacePressed || placingKind) return
                e.stopPropagation()
                onSelect({ type: "edge", id: edge.id })
              }}
              onContextMenu={(e) => {
                onSelect({ type: "edge", id: edge.id })
                openContextMenu(e, "edge")
              }}
            >
              <polyline points={ptsAttr} fill="none" stroke="transparent" strokeWidth="14" />
              <polyline
                points={ptsAttr}
                fill="none"
                stroke={stroke}
                strokeWidth={isSelected ? 3.1 : isHovered ? 2.6 : high ? 2.2 : 1.7}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          )
        })}

        {/* 同网络分支焊点（IEEE/IEC 规范 ●） */}
        {junctionDots.map((dot, idx) => {
          const high = evaluation.nodeValues[dot.sourceNodeId] === 1
          return (
            <circle
              key={`junc-${idx}`}
              cx={dot.x}
              cy={dot.y}
              r="3.4"
              fill={high ? "#2563eb" : "#64748b"}
              pointerEvents="none"
            />
          )
        })}

        {/* 拉线预览 + 磁吸目标端口脉冲光圈 */}
        {wiringPreviewPoints && (
          <polyline
            points={wiringPreviewPoints.map((p) => `${p.x},${p.y}`).join(" ")}
            fill="none"
            stroke={snappedTargetPort ? "#0f766e" : "#2563eb"}
            strokeWidth="2.1"
            strokeDasharray={snappedTargetPort ? undefined : "5 4"}
            pointerEvents="none"
          />
        )}
        {snappedTargetPort && (
          <circle
            cx={snappedTargetPort.pos.x}
            cy={snappedTargetPort.pos.y}
            r="8.5"
            fill="rgb(15 118 110 / 16%)"
            stroke="#0f766e"
            strokeWidth="1.8"
            pointerEvents="none"
          />
        )}

        {/* 框选多选矩形 */}
        {marquee && (
          <rect
            x={Math.min(marquee.startX, marquee.curX)}
            y={Math.min(marquee.startY, marquee.curY)}
            width={Math.abs(marquee.curX - marquee.startX)}
            height={Math.abs(marquee.curY - marquee.startY)}
            fill="rgb(37 99 235 / 10%)"
            stroke="#2563eb"
            strokeWidth={1.2 / camera.zoom}
            strokeDasharray="4 3"
            pointerEvents="none"
          />
        )}

        {/* 放置虚影 */}
        {ghostNode && (
          <g opacity="0.48" pointerEvents="none">
            <rect
              x={ghostNode.x}
              y={ghostNode.y}
              width={ghostNode.width}
              height={ghostNode.height}
              rx="6"
              fill="rgb(37 99 235 / 12%)"
              stroke="#2563eb"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          </g>
        )}

        {/* 器件与端口 */}
        {graph.nodes.map((node) => {
          const m = nodeMetrics(node)
          const midY = node.y + m.height / 2
          const high = evaluation.nodeValues[node.id] === 1
          const isSelected = selectedNodeSet.has(node.id)
          const stroke = isSelected ? "#0f766e" : high ? "#1d4ed8" : "#1e293b"
          const outPin = getOutputPinPos(node)

          const isTerminal =
            node.kind === "INPUT" || node.kind === "OUTPUT" || node.kind === "CONST0" || node.kind === "CONST1"
          const hasBubble =
            node.kind === "NOT" || node.kind === "NAND" || node.kind === "NOR" || node.kind === "XNOR"

          return (
            <g
              key={node.id}
              data-node-id={node.id}
              data-node-kind={node.kind}
              data-selected={isSelected ? "true" : "false"}
              className="dl-node-group"
              onPointerDown={(e) => startNodeDrag(e, node)}
              onDoubleClick={(e) => {
                if (isTerminal) {
                  e.stopPropagation()
                  onSelect({ type: "nodes", ids: [node.id] })
                  onFocusLabelInput?.()
                }
              }}
              onContextMenu={(e) => {
                if (!selectedNodeSet.has(node.id)) {
                  onSelect({ type: "nodes", ids: [node.id] })
                }
                openContextMenu(e, "node")
              }}
            >
              {isSelected && (
                <rect
                  x={node.x - 5}
                  y={node.y - 5}
                  width={m.width + 10}
                  height={m.height + 10}
                  rx="10"
                  fill="rgb(15 118 110 / 7%)"
                  stroke="#0f766e"
                  strokeWidth="1.4"
                  strokeDasharray="4 3"
                  pointerEvents="none"
                />
              )}

              {isTerminal ? (
                <g>
                  <rect
                    x={node.x}
                    y={node.y}
                    width={m.width}
                    height={m.height}
                    rx="8"
                    fill={node.kind === "OUTPUT" && high ? "#2563eb" : high ? "#eff6ff" : "#ffffff"}
                    stroke={stroke}
                    strokeWidth={isSelected ? 2.1 : 1.7}
                  />
                  {node.kind === "INPUT" ? (
                    <>
                      <text
                        x={node.x + 20}
                        y={midY + 5}
                        textAnchor="middle"
                        className="dl-svg-var-label"
                        fill={high ? "#1d4ed8" : "#1e293b"}
                      >
                        {node.label}
                      </text>
                      <g
                        className="dl-svg-bit-badge"
                        role="button"
                        tabIndex={0}
                        aria-label={`切换输入 ${node.label}，当前 ${high ? 1 : 0}`}
                        onPointerDown={(e) => {
                          e.stopPropagation()
                          onToggleInputNode(node.id)
                        }}
                      >
                        <rect
                          x={node.x + 38}
                          y={node.y + 6}
                          width="20"
                          height="20"
                          rx="5"
                          fill={high ? "#2563eb" : "#e2e8f0"}
                        />
                        <text
                          x={node.x + 48}
                          y={midY + 4}
                          textAnchor="middle"
                          className="dl-svg-bit-text"
                          fill={high ? "#ffffff" : "#475569"}
                        >
                          {high ? "1" : "0"}
                        </text>
                      </g>
                    </>
                  ) : node.kind === "OUTPUT" ? (
                    <text
                      x={Math.round(node.x + m.width / 2)}
                      y={midY + 5}
                      textAnchor="middle"
                      className="dl-svg-var-label-clean"
                      fill={high ? "#ffffff" : "#1e293b"}
                    >
                      {node.label}={high ? 1 : 0}
                    </text>
                  ) : (
                    <text
                      x={Math.round(node.x + m.width / 2)}
                      y={midY + 5}
                      textAnchor="middle"
                      className="dl-svg-gb-label"
                      fill={high ? "#1d4ed8" : "#475569"}
                    >
                      {node.kind === "CONST1" ? "1" : "0"}
                    </text>
                  )}
                </g>
              ) : standard === "ansi" ? (
                (() => {
                  const shape = gateShapeAnsi(node.kind, node.x, node.y, m.width, m.height)
                  return (
                    <g>
                      {shape.extraArc && (
                        <path
                          d={shape.extraArc}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={isSelected ? 2.1 : 1.8}
                          strokeLinecap="round"
                        />
                      )}
                      <path
                        d={shape.bodyPath}
                        fill="#ffffff"
                        stroke={stroke}
                        strokeWidth={isSelected ? 2.1 : 1.8}
                        strokeLinejoin="round"
                      />
                      {shape.bubble && (
                        <circle
                          cx={shape.bubble.cx}
                          cy={shape.bubble.cy}
                          r={shape.bubble.r}
                          fill="#ffffff"
                          stroke={stroke}
                          strokeWidth="1.6"
                        />
                      )}
                    </g>
                  )
                })()
              ) : (
                (() => {
                  const r = hasBubble ? 4.2 : 0
                  const bw = m.width - r * 2
                  return (
                    <g>
                      <rect
                        x={node.x}
                        y={node.y}
                        width={bw}
                        height={m.height}
                        rx="3"
                        fill="#ffffff"
                        stroke={stroke}
                        strokeWidth={isSelected ? 2.1 : 1.8}
                      />
                      {hasBubble && (
                        <circle
                          cx={node.x + bw + r}
                          cy={midY}
                          r={r}
                          fill="#ffffff"
                          stroke={stroke}
                          strokeWidth="1.6"
                        />
                      )}
                      <text
                        x={Math.round(node.x + bw / 2)}
                        y={midY + 5}
                        textAnchor="middle"
                        className="dl-svg-gb-label"
                        fill={stroke}
                      >
                        {gbGateSymbol(node.kind)}
                      </text>
                    </g>
                  )
                })()
              )}

              {/* 输入引脚（支持正向落线 & 反向拖起连线） */}
              {Array.from({ length: node.inputCount }, (_, pIdx) => {
                const pin = getInputPinPos(node, pIdx)
                const canAccept = wiring !== null && wiring.fromSide === "out" && wiring.nodeId !== node.id
                const isWiringSrc = wiring?.fromSide === "in" && wiring.nodeId === node.id && wiring.pinIndex === pIdx
                return (
                  <g
                    key={`in-${pIdx}`}
                    className="dl-port-hit"
                    data-port="in"
                    data-can-accept={canAccept ? "true" : "false"}
                    aria-label={`${node.label} 输入脚 ${pIdx + 1}`}
                    onPointerDown={(e) => {
                      if (e.button === 1 || e.button === 2 || spacePressed || placingKind) return
                      e.stopPropagation()
                      setContextMenu(null)
                      if (wiring && wiring.fromSide === "out" && wiring.nodeId !== node.id) {
                        onConnectEdge(wiring.nodeId, node.id, pIdx)
                        setWiring(null)
                        return
                      }
                      if (isWiringSrc) {
                        setWiring(null)
                        return
                      }
                      setWiring({
                        fromSide: "in",
                        nodeId: node.id,
                        pinIndex: pIdx,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        dragged: false
                      })
                    }}
                  >
                    <circle cx={pin.x} cy={pin.y} r="11" fill="transparent" />
                    <circle
                      className="dl-port-dot"
                      cx={pin.x}
                      cy={pin.y}
                      r={canAccept || isWiringSrc ? 5 : 3.6}
                      fill={canAccept || isWiringSrc ? "#dbeafe" : "#ffffff"}
                      stroke={canAccept || isWiringSrc ? "#2563eb" : "#64748b"}
                      strokeWidth="1.6"
                    />
                  </g>
                )
              })}

              {/* 输出引脚（支持拖线直连 & 点击式连线 & 接收反向连线） */}
              {outPin && (
                <g
                  className="dl-port-hit"
                  data-port="out"
                  data-wiring-src={wiring?.fromSide === "out" && wiring.nodeId === node.id ? "true" : "false"}
                  aria-label={`${node.label} 输出脚`}
                  onPointerDown={(e) => {
                    if (e.button === 1 || e.button === 2 || spacePressed || placingKind) return
                    e.stopPropagation()
                    setContextMenu(null)
                    if (wiring && wiring.fromSide === "in" && wiring.nodeId !== node.id) {
                      onConnectEdge(node.id, wiring.nodeId, wiring.pinIndex)
                      setWiring(null)
                      return
                    }
                    if (wiring && wiring.fromSide === "out" && wiring.nodeId === node.id) {
                      setWiring(null)
                      return
                    }
                    setWiring({
                      fromSide: "out",
                      nodeId: node.id,
                      pinIndex: 0,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      dragged: false
                    })
                  }}
                >
                  <circle cx={outPin.x} cy={outPin.y} r="11" fill="transparent" />
                  <circle
                    className="dl-port-dot"
                    cx={outPin.x}
                    cy={outPin.y}
                    r={
                      (wiring?.fromSide === "out" && wiring.nodeId === node.id) ||
                      (wiring?.fromSide === "in" && wiring.nodeId !== node.id)
                        ? 5.2
                        : 3.8
                    }
                    fill={high || (wiring?.fromSide === "out" && wiring.nodeId === node.id) ? "#2563eb" : "#ffffff"}
                    stroke={high || wiring ? "#2563eb" : "#475569"}
                    strokeWidth="1.7"
                  />
                </g>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
