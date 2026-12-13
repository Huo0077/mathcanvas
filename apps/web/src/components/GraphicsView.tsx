import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react"

import { canvasEvidenceAttributes, canvasEvidenceOf, LABEL_BOX_SIZE, type CanvasEvidence } from "../canvasEvidence"
import { adjustLayoutWithoutMutatingMath, type LayoutBox } from "@draw/agent-core"
import type { Coordinate, GeometryDocument, PrimitiveSpec } from "@draw/dsl"
import { adaptiveSampleFunctionSegments, createTransientTrace, evaluateParameterExpression, hyperbolaDomain, sampleEllipse, sampleHyperbolaBranches, sampleParabola } from "@draw/geometry-kernel"
import { applyOperation, getAffectedPrimitiveIds, pathConstraint, type DomainOperation } from "@draw/scene-graph"
import type { BoxSelectionMode } from "@draw/geometry-kernel"

import { buildDocumentGraph, evaluateDocumentGraph, locusDriverParameterId, sampleLocusThroughGraph, type DocumentGraph } from "../reactivePreview"

import { createDragAction, getDragHandle, primitiveHandlePoints, type DragAction, type DragHandle, type DragRotationTarget, type DragTangentTarget } from "../interaction"
import { isRotatableCurve, placementPivot } from "../curveRotation"
import { CONNECTION_HIT_INSET_PX, insetSegment } from "../connectionHitBand"
import { resolveAnnotationPoint } from "../annotations"
import { clipFunctionSegmentsToBounds } from "../functionGraph"
import { computeIntersectionPreviews, nearestPreview, PREVIEW_HIT_RADIUS, type IntersectionPreview } from "../intersectionPreview"
import { dashFor, fillFor, opacityFor, strokeFor, strokeWidthFor } from "../primitiveStyle"
import { planarMeasurementVisuals } from "../planarMeasurementVisuals"
import { DEFAULT_VIEWPORT, VIEWBOX, applyPinchGesture, fitViewportToPoints, gridLinePositions, rayToViewport, svgToWorld, visibleWorldBounds, worldToSvg, zoomViewport, zoomViewportAt, type Viewport } from "../viewport"
import { GRID_CELL, GRID_MAJOR_EVERY } from "../sceneGrid"
import { isTextEditingTarget } from "../documentIds"
import type { CreationMode, CreationStep } from "../draftingCommands"
import { creationPreviewShapes, creationSnapTarget, snapCandidatesOf } from "../creationPreview"
import { findNearestCurveTarget } from "../curveBinding"
import { parseMathLabelRuns } from "../mathLabelTypography"
import { CANVAS_LABEL_PREFS_EVENT, loadCanvasLabelPrefs } from "../uiPreferences"

const COMPACT_ITALIC_LABEL = /^[A-Za-z\u03b1-\u03c9][\u2080-\u2089'′″]*$/

function formatSvgMathLabel(text: string, mathItalic: boolean): { wholeItalic: boolean; content: ReactNode } {
  if (!text) return { wholeItalic: false, content: null }
  if (COMPACT_ITALIC_LABEL.test(text)) {
    return { wholeItalic: mathItalic, content: text }
  }
  const runs = parseMathLabelRuns(text, mathItalic)
  if (runs.length === 0) return { wholeItalic: false, content: null }
  if (runs.length === 1) {
    return { wholeItalic: runs[0].kind === "italic", content: runs[0].text }
  }
  let inSub = false
  const nodes = runs.map((run, index) => {
    if (run.kind === "sub") {
      const dy = inSub ? undefined : 2.5
      inSub = true
      return <tspan key={index} className="canvas-math-sub" dy={dy}>{run.text}</tspan>
    }
    const dy = inSub ? -2.5 : undefined
    inSub = false
    if (run.kind === "italic") {
      return <tspan key={index} className="canvas-math-italic" dy={dy}>{run.text}</tspan>
    }
    return dy === undefined ? run.text : <tspan key={index} dy={dy}>{run.text}</tspan>
  })
  return { wholeItalic: false, content: nodes }
}

function mathLabelClass(base: string, wholeItalic: boolean): string {
  return wholeItalic ? `${base} canvas-math-italic` : base
}

/**
 * 点的可见半径（屏幕像素）。
 *
 * 两轮用户反馈：先"点的模型都过大了"（6 → 4），再"点也还是过大"（4 → 2.5）。
 * 现在直径 5px，与 1.5px 的线宽相称；密一点的作图里点不会再盖住曲线。
 * 命中区**不跟着缩** —— 那决定的是"点不点得中"，不是"看起来多大"（见下面的 `r="12"`）。
 */
const POINT_MARKER_RADIUS = 2.5

interface GraphicsViewProps {
  document: GeometryDocument
  ghostCandidate?: GeometryDocument | null
  selectedIds: string[]
  creationMode: CreationMode
  onSelect: (id: string | null, additive?: boolean) => void
  onCanvasClick: (coordinate: Coordinate) => void
  onCanvasDoubleClick: (coordinate: Coordinate) => void
  onBoxSelect: (bounds: { minX: number; minY: number; maxX: number; maxY: number }, mode: BoxSelectionMode) => void
  onDragEnd: (id: string, action: DragAction) => void
  onCreateIntersection: (preview: IntersectionPreview) => void
  onPointerCoordinate?: (coordinate: Coordinate | null) => void
  /**
   * 当前多步创建进行到哪一步（已放下的圆心 / 起点 / 折线顶点）。
   * 给了它，画布就画"橡皮筋"预览：第一下点完之后，线 / 圆随指针实时拉伸，
   * 而不是一直空白到第二下点完才突然出现（主流几何软件的基本手感）。
   */
  creationStep?: CreationStep | null
  /** 右键或取消创建会话时的回调（UI/UX 连贯心流解脱）。 */
  onCancelCreation?: () => void
  /** 右键上下文菜单回调（Block 5）。 */
  onCanvasContextMenu?: (event: { clientX: number; clientY: number; targetId: string | null }) => void
  /** 双击图元内联重命名（Block 5）。 */
  onDoubleClickPrimitive?: (id: string, screenPoint: { x: number; y: number }) => void
  /** 用户口径：空白画布上**不要**任何说明文字或快捷入口，画布保持干净。 */
}

/** Pointer position in the SVG's own coordinate system, which is fixed by `viewBox` and independent of zoom. */
function pointToSvg(svg: SVGSVGElement, clientX: number, clientY: number): Coordinate {
  const matrix = svg.getScreenCTM?.()
  if (matrix && typeof DOMPoint !== "undefined") {
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse())
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) return { x: point.x, y: point.y }
  }
  const bounds = svg.getBoundingClientRect()
  const width = bounds.width || VIEWBOX.width
  const height = bounds.height || VIEWBOX.height
  return { x: ((clientX - bounds.left) / width) * VIEWBOX.width, y: ((clientY - bounds.top) / height) * VIEWBOX.height }
}

function eventToSvg(event: ReactMouseEvent<SVGElement> | ReactPointerEvent<SVGElement>): Coordinate {
  const svg = event.currentTarget.ownerSVGElement ?? event.currentTarget as SVGSVGElement
  return pointToSvg(svg, event.clientX, event.clientY)
}

function eventToWorld(event: ReactMouseEvent<SVGElement> | ReactPointerEvent<SVGElement>, viewport: Viewport): Coordinate {
  return svgToWorld(eventToSvg(event), viewport)
}

function rotateFeature(center: Coordinate, x: number, y: number, rotation: number): Coordinate {
  return { x: center.x + x * Math.cos(rotation) - y * Math.sin(rotation), y: center.y + x * Math.sin(rotation) + y * Math.cos(rotation) }
}

/** 连线命中带在两端各让出的屏幕像素（几何在 `connectionHitBand.ts`，见那里的说明）。 */

function conicFeatures(primitive: Extract<PrimitiveSpec, { type: "parabola" | "ellipse" | "hyperbola" }>): Array<{ label: string; point: Coordinate }> {
  if (primitive.type === "parabola") {
    const distance = primitive.focalParameter / 2
    return [
      { label: "V", point: primitive.vertex },
      { label: "F", point: rotateFeature(primitive.vertex, primitive.axis === "x" ? distance : 0, primitive.axis === "y" ? distance : 0, primitive.rotation ?? 0) }
    ]
  }
  const major = Math.max(primitive.radiusX, primitive.radiusY)
  const minor = Math.min(primitive.radiusX, primitive.radiusY)
  const distance = primitive.type === "ellipse" ? Math.sqrt(Math.max(major ** 2 - minor ** 2, 0)) : Math.sqrt(primitive.radiusX ** 2 + primitive.radiusY ** 2)
  const alongX = primitive.type === "hyperbola" ? primitive.axis === "x" : primitive.radiusX >= primitive.radiusY
  return [
    { label: "C", point: primitive.center },
    { label: "F₁", point: rotateFeature(primitive.center, alongX ? distance : 0, alongX ? 0 : distance, primitive.rotation ?? 0) },
    { label: "F₂", point: rotateFeature(primitive.center, alongX ? -distance : 0, alongX ? 0 : -distance, primitive.rotation ?? 0) }
  ]
}

function pointsAttribute(points: Coordinate[], viewport: Viewport): string {
  return points.map((point) => `${worldToSvg({ x: point.x, y: 0 }, viewport).x},${worldToSvg({ x: 0, y: point.y }, viewport).y}`).join(" ")
}

function collectPlanarViewportPoints(primitives: readonly PrimitiveSpec[]): Coordinate[] {
  const points: Coordinate[] = []
  const push = (x: number, y: number) => {
    if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y })
  }
  for (const primitive of primitives) {
    if (primitive.visible === false) continue
    switch (primitive.type) {
      case "point":
      case "intersection":
      case "lineCircleIntersection":
      case "circleIntersection":
      case "curveIntersection":
        push(primitive.x, primitive.y)
        break
      case "intersectionSet":
        primitive.points.forEach((pt) => push(pt.x, pt.y))
        break
      case "segment":
      case "line":
      case "ray":
      case "tangent":
      case "normal":
      case "secant":
        push(primitive.a.x, primitive.a.y)
        push(primitive.b.x, primitive.b.y)
        break
      case "polyline":
        primitive.points.forEach((pt) => push(pt.x, pt.y))
        break
      case "circle":
      case "arc":
        push(primitive.center.x - primitive.radius, primitive.center.y)
        push(primitive.center.x + primitive.radius, primitive.center.y)
        push(primitive.center.x, primitive.center.y - primitive.radius)
        push(primitive.center.x, primitive.center.y + primitive.radius)
        break
      case "ellipse": {
        const span = Math.max(primitive.radiusX, primitive.radiusY)
        push(primitive.center.x - span, primitive.center.y - span)
        push(primitive.center.x + span, primitive.center.y + span)
        break
      }
      case "hyperbola": {
        const span = Math.max(primitive.radiusX, primitive.radiusY) * 2
        push(primitive.center.x - span, primitive.center.y - span)
        push(primitive.center.x + span, primitive.center.y + span)
        break
      }
      case "parabola": {
        const span = Math.max(2, Math.abs(primitive.focalParameter ?? 1) * 2)
        push(primitive.vertex.x - span, primitive.vertex.y - span)
        push(primitive.vertex.x + span, primitive.vertex.y + span)
        break
      }
      default:
        break
    }
  }
  return points
}

export function GraphicsView({ document, ghostCandidate = null, selectedIds, creationMode, onSelect, onCanvasClick, onCanvasDoubleClick, onCancelCreation, onCanvasContextMenu, onDoubleClickPrimitive, onBoxSelect, onDragEnd, onCreateIntersection, onPointerCoordinate, creationStep = null }: GraphicsViewProps) {
  const workspace = document.workspace
  const [viewport, setViewport] = useState<Viewport>(DEFAULT_VIEWPORT)
  useEffect(() => {
    if (!ghostCandidate) return
    const points = collectPlanarViewportPoints(ghostCandidate.primitives)
    setViewport(fitViewportToPoints(points))
  }, [ghostCandidate])
  const [dragStart, setDragStart] = useState<Coordinate | null>(null)
  const [dragCurrent, setDragCurrent] = useState<Coordinate | null>(null)
  const [dragState, setDragState] = useState<{ id: string; handle: DragHandle; origin: Coordinate; pointerId: number; tangentOffset: number } | null>(null)
  const [panState, setPanState] = useState<{ start: Coordinate; center: Coordinate; pointerId: number } | null>(null)
  const [spacePressed, setSpacePressed] = useState(false)
  const [hoverCoordinate, setHoverCoordinate] = useState<Coordinate | null>(null)
  const [hoverPrimitiveType, setHoverPrimitiveType] = useState<string | null>(null)
  useEffect(() => {
    if (!creationMode) setHoverCoordinate(null)
  }, [creationMode])
  const suppressClick = useRef(false)
  /**
   * 这一次指针按下已经在 `beginDrag` 里处理过选择了，随后的 `click` 不要**再处理一遍**。
   *
   * 用户反馈："选中一个点 → Shift 选中一个圆或椭圆 → 点「绕定点旋转」无法实现"。
   * 探针读代数区的选中行发现：`pointerDown` 按加选把圆加进去，紧接着 `click` 又按加选处理一次，
   * 而"加选"的语义是**切换** —— 同一个对象被加了又删，选择最终变成空集，命令一直禁用。
   */
  const selectionHandled = useRef(false)
  const touchPointersRef = useRef(new Map<number, { clientX: number; clientY: number }>())
  const pinchStateRef = useRef<{ centroid: Coordinate; distance: number } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  /** 上一次算出的交点（含被"已保存交点"过滤掉的那些），作为拖动时增量计算的基准。 */
  const previousPreviewsRef = useRef<IntersectionPreview[]>([])
  /** 最近一次交点评算的读数：重算了几对、沿用了几个（e2e 与排查都读它）。 */
  const previewStatsRef = useRef({ recomputedPairs: 0, reusedPreviews: 0 })
  /**
   * **Reactive DAG 的文档视图**（Reactive DAG 切片 Task 4）。
   *
   * 按**文档对象**缓存（`WeakMap`），因为一次拖动里会同时存在两份文档：提交态 `document`
   * （拖动 effect 用它，整次拖动稳定不变 ⇒ 整次拖动共用一张图、只重算下游闭包）与预览态
   * `previewDocument`（每帧新建，轨迹渲染在渲染期用它采样）。
   *
   * 单个槽位是不够的（评审 I4）：两份文档轮流覆盖同一个槽，每帧都要全量重建两次，`signatures`
   * 永远是空的，于是"只重算下游"在含轨迹的文档里退化成整图求值。`WeakMap` 让两份文档各留一张图，
   * 拖动那条路径的图在整个手势期间保持不变。
   */
  const documentGraphsRef = useRef(new WeakMap<GeometryDocument, DocumentGraph>())
  const documentGraphFor = (source: GeometryDocument): DocumentGraph => {
    const cached = documentGraphsRef.current.get(source)
    if (cached) return cached
    const built = buildDocumentGraph(source)
    documentGraphsRef.current.set(source, built)
    return built
  }
  /**
   * **拖动期间的临时轨迹**：只在内存里滚动保留最近若干个点。
   *
   * 规格 §4.4：交互中的 Trace 不产生历史节点，抬手即弃；"未确认的拖动预览不得进入撤销历史"
   * 在轨迹上的体现就是——它根本没有被写进文档的机会。
   */
  const transientTraceRef = useRef(createTransientTrace({ maxPoints: 256 }))
  /**
   * 上一帧拖动路径用的那张图。用来把"整次拖动共用一张图"这条**可测**性质报出来
   * （`data-reactive-graph-reused`）：它是 I4 的真正判据 —— 单个缓存槽位时，渲染期那份
   * 预览文档的图会把提交态的图挤掉，于是每帧都重建一次（读数恒为 false）。
   */
  const draggedGraphRef = useRef<DocumentGraph | null>(null)
  const [labelMathItalic, setLabelMathItalic] = useState(() => loadCanvasLabelPrefs().mathItalic)
  useEffect(() => {
    const onLabelPrefsChange = () => setLabelMathItalic(loadCanvasLabelPrefs().mathItalic)
    globalThis.addEventListener(CANVAS_LABEL_PREFS_EVENT, onLabelPrefsChange)
    return () => globalThis.removeEventListener(CANVAS_LABEL_PREFS_EVENT, onLabelPrefsChange)
  }, [])
  const worldBounds = visibleWorldBounds(viewport)
  const toX = (x: number) => worldToSvg({ x, y: 0 }, viewport).x
  const toY = (y: number) => worldToSvg({ x: 0, y }, viewport).y
  /**
   * 曲线绕的定点与基准中心（拖动、手柄、拖动预览都要用）。
   *
   * 定点的两种写法都在这里解析掉：固定坐标直接用；点图元引用去文档里取当前位置，
   * 于是"在圆上取一个动点、让圆绕它转"时定点随手拖动，而曲线始终过它。
   */
  const rotationTargetOf = (primitive: PrimitiveSpec, source: readonly PrimitiveSpec[]): DragRotationTarget | null => {
    if (!isRotatableCurve(primitive) || !primitive.rotationAbout) return null
    const pivot = placementPivot(primitive, (id) => source.find((candidate) => candidate.id === id))
    if (!pivot) return null
    return {
      pivot,
      baseCenter: { x: primitive.rotationAbout.baseCenter.x, y: primitive.rotationAbout.baseCenter.y },
      pivotPrimitiveId: primitive.rotationAbout.pivot.kind === "primitive" ? primitive.rotationAbout.pivot.primitiveId : null,
      angle: primitive.rotationAbout.angle
    }
  }
  /**
   * 曲线切线的拖动目标：把指针投影回来源曲线，算出"切点该挪到哪个参数"。
   *
   * 投影用内核的 `pathConstraint(...).project` —— 与动点、与检查器里切换切点定位方式**同一份定义**，
   * 所以拖出来的切点与算出来的切点永远落在同一条曲线上、同一套参数上。
   *
   * 给了 `grabOrigin`（指针按下的世界坐标）就顺带算出"按下偏移"，拖起来切点才不会跳到指针脚下。
   * `previousParameter` 用当前切点参数：拖动过程中切线不会跳到双曲线的另一支或曲线上另一个局部最近点。
   */
  const tangentTargetOf = (primitive: PrimitiveSpec, source: readonly PrimitiveSpec[], parameters: GeometryDocument["parameters"], grabOrigin?: Coordinate): DragTangentTarget | null => {
    if (primitive.type !== "tangent" && primitive.type !== "normal") return null
    const anchor = primitive.anchor
    if (anchor?.kind !== "parameter") return null
    const path = source.find((candidate) => candidate.id === primitive.sourceId)
    const constraint = path ? pathConstraint(path, parameters) : null
    if (!constraint) return null
    const parameterAt = (point: Coordinate) => {
      const projection = constraint.project(point, { previousParameter: anchor.parameter, previousBranch: anchor.branch ?? 0 })
      return projection ? { parameter: projection.parameter, branch: projection.branch } : null
    }
    const projectedGrab = grabOrigin ? parameterAt(grabOrigin) : null
    return { parameterAt, parameterOffset: projectedGrab ? anchor.parameter - projectedGrab.parameter : 0 }
  }
  const previewDocument = useMemo(() => {
    if (!dragState || !dragCurrent) return document
    const primitive = document.primitives.find((candidate) => candidate.id === dragState.id)
    if (!primitive) return document
    const tangent = tangentTargetOf(primitive, document.primitives, document.parameters)
    const action = createDragAction(primitive, dragState.handle, dragState.origin, dragCurrent, rotationTargetOf(primitive, document.primitives) ?? undefined, tangent ? { ...tangent, parameterOffset: dragState.tangentOffset } : undefined)
    if (!action || action.kind === "bindToPath") return document
    if (action.kind === "translate" && primitive.type === "circle" && primitive.centerPointId) {
      const result = applyOperation(document, { op: "translatePrimitive", id: primitive.centerPointId, delta: action.delta })
      return result.changed ? result.document : document
    }
    if (action.kind === "translate" && (primitive.type === "tangent" || primitive.type === "normal") && primitive.anchor?.kind === "point") {
      const result = applyOperation(document, { op: "translatePrimitive", id: primitive.anchor.pointId, delta: action.delta })
      return result.changed ? result.document : document
    }
    if (action.kind === "translate" && (primitive.type === "tangent" || primitive.type === "normal") && !primitive.anchor && action.delta.x !== 0) {
      const result = applyOperation(document, { op: "updatePrimitive", id: primitive.id, patch: { x: primitive.x + action.delta.x } })
      return result.changed ? result.document : document
    }
    const operation: DomainOperation = action.kind === "translate"
      ? { op: "translatePrimitive", id: primitive.id, delta: action.delta }
      : { op: "updatePrimitive", id: primitive.id, patch: action.patch }
    const result = applyOperation(document, operation)
    if (!result.changed) return document
    if (action.kind === "translate" && primitive.type === "point") {
      const moved = result.document.primitives.find((candidate) => candidate.id === primitive.id)
      if (moved?.type === "point") {
        const delta = { x: moved.x - primitive.x, y: moved.y - primitive.y }
        if (delta.x !== 0 || delta.y !== 0) {
          let nextDoc = result.document
          for (const candidate of result.document.primitives) {
            if (candidate.type !== "circle" && candidate.type !== "ellipse") continue
            const placement = candidate.rotationAbout
            if (placement?.pivot.kind === "primitive" && placement.pivot.primitiveId === primitive.id) {
              const follow = applyOperation(nextDoc, {
                op: "updatePrimitive",
                id: candidate.id,
                patch: {
                  center: { x: candidate.center.x + delta.x, y: candidate.center.y + delta.y },
                  rotationAbout: {
                    ...placement,
                    baseCenter: { x: placement.baseCenter.x + delta.x, y: placement.baseCenter.y + delta.y }
                  }
                }
              })
              if (follow.changed) nextDoc = follow.document
            }
          }
          return nextDoc
        }
      }
    }
    return result.document
  }, [document, dragCurrent, dragState])
  const displayDocument = ghostCandidate ?? previewDocument
  const displayPrimitives = displayDocument.primitives
  const ghostPrimitives = useMemo(() => {
    if (!ghostCandidate) return []
    const existingById = new Map(document.primitives.map((p) => [p.id, p]))
    return ghostCandidate.primitives.filter((p) => {
      const prev = existingById.get(p.id)
      return !prev || JSON.stringify(prev) !== JSON.stringify(p)
    })
  }, [document.primitives, ghostCandidate])
  /**
   * A saved intersection must hide only the solution it captured. Filtering the whole pair instead dropped the
   * sibling crossing of a line and a circle the moment one of them became a persistent point.
   *
   * 拖动时走**增量**：只有一个图元（及它的下游闭包）会变，其余图元对的交点沿用上一次的结果。
   * 全量两两求交在一次 pointermove 里要 ~49ms（52 个图元 / 6 条采样曲线实测），
   * 这正是"动点拖起来不流畅"的根源；拖动时那一步现在只重算与改动相关的对。
   */
  const previewResult = useMemo(() => {
    const affected = dragState ? getAffectedPrimitiveIds(displayDocument, [dragState.id]) : null
    return computeIntersectionPreviews(displayDocument, affected ? { recomputeFor: affected, previous: previousPreviewsRef.current } : {})
  }, [displayDocument, dragState])
  // 缓存要在渲染之后写入：useMemo 里写 ref 在并发渲染下可能被丢弃。
  useEffect(() => {
    previousPreviewsRef.current = previewResult.previews
    previewStatsRef.current = { recomputedPairs: previewResult.recomputedPairs, reusedPreviews: previewResult.reusedPreviews }
    const svg = svgRef.current
    if (!svg) return
    svg.dataset.previewPairs = String(previewResult.recomputedPairs)
    svg.dataset.previewReused = String(previewResult.reusedPreviews)
    svg.dataset.previewCount = String(previewResult.previews.length)
  }, [previewResult])
  /**
   * Reactive DAG 在拖动路径上的落点。
   *
   * 每次指针移动：把预览文档里的新参数值同步进图（`evaluateDocumentGraph` 的方向是文档 → 图），
   * 求一次**下游闭包**，然后用**图算出来的坐标**记一个临时轨迹点。
   * 轨迹是屏幕上看得见的东西，所以"参数 → 约束 evaluator → 坐标"这条链真的参与了渲染，
   * 而不是只在单测里跑过。
   *
   * 图没有给出坐标时（宿主被删、参数非有限……）**不记点**，只把诊断数出来：
   * 宁可不画，也不拿文档里的旧坐标冒充图的结果。
   */
  useEffect(() => {
    const svg = svgRef.current
    if (!dragState || !dragCurrent) {
      if (svg) {
        svg.dataset.reactiveAffected = "0"
        svg.dataset.reactiveEvaluated = "0"
        svg.dataset.reactiveDiagnostics = "0"
        svg.dataset.reactiveTrace = "0"
        // 手势结束后把上一次拖动的求值 id 一并清掉：留着它，读数就不再描述"当前"（评审 M5）。
        svg.dataset.reactiveEvaluatedIds = ""
        svg.dataset.reactiveGraphReused = "false"
      }
      draggedGraphRef.current = null
      return
    }
    const draggedGraph = documentGraphFor(document)
    const reusedGraph = draggedGraphRef.current === draggedGraph
    draggedGraphRef.current = draggedGraph
    const report = evaluateDocumentGraph(draggedGraph.graph, previewDocument, [dragState.id])
    /**
     * 轨迹只跟**真正的动点**（坐标由 evaluator 算出来的绑定点）：
     * 自由定位的点是图里的来源节点，拖它顺手画一条轨迹不是本切片要的视觉（评审 M4）。
     */
    const draggedPrimitive = previewDocument.primitives.find((primitive) => primitive.id === dragState.id)
    const traceable = draggedPrimitive?.type === "point" && draggedPrimitive.binding?.kind === "onPath"
    const traced = traceable ? report.points.get(dragState.id) : undefined
    if (traced) transientTraceRef.current.record(traced)
    if (!svg) return
    svg.dataset.reactiveAffected = String(report.affected.length)
    svg.dataset.reactiveEvaluated = String(report.evaluated.length)
    svg.dataset.reactiveDiagnostics = String(report.diagnostics.length)
    svg.dataset.reactiveTrace = String(transientTraceRef.current.points.length)
    // 被求值的图元 id 也报出来：e2e 用它断言"只算了下游闭包"。
    svg.dataset.reactiveEvaluatedIds = report.evaluated.join(",")
    svg.dataset.reactiveGraphReused = String(reusedGraph)
  }, [dragState, dragCurrent, previewDocument, document])
  const intersectionPreviews = useMemo(() => {
    const savedPairs = new Set<string>()
    const savedPoints = new Set<string>()
    const key = (x: number, y: number) => `${Math.round(x * 1e6)}::${Math.round(y * 1e6)}`
    for (const primitive of previewDocument.primitives) {
      // Only an intersection *set* materialises every solution of a pair, so only it may hide the whole pair.
      if (primitive.type === "intersectionSet" && primitive.points.length > 0) savedPairs.add([primitive.objectA, primitive.objectB].sort().join("::"))
      if (primitive.type === "intersection") savedPoints.add(key(primitive.x, primitive.y))
      if (primitive.type === "lineCircleIntersection") savedPoints.add(key(primitive.x, primitive.y))
      if (primitive.type === "circleIntersection") savedPoints.add(key(primitive.x, primitive.y))
      if (primitive.type === "curveIntersection") savedPoints.add(key(primitive.x, primitive.y))
    }
    return previewResult.previews.filter((preview) => {
      const pair = [preview.objectA, preview.objectB].sort().join("::")
      if (savedPairs.has(pair)) return false
      return !savedPoints.has(key(preview.point.x, preview.point.y))
    })
  }, [previewDocument, previewResult])
  const pointById = new Map(displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "point" }> => primitive.type === "point").map((point) => [point.id, point]))
  const connectionEndpoints = (connection: Extract<PrimitiveSpec, { type: "connection" }>) => {
    const start = pointById.get(connection.startPointId)
    const end = pointById.get(connection.endPointId)
    return start && end ? { start, end } : null
  }
  const connectionControl = (connection: Extract<PrimitiveSpec, { type: "connection" }>) => connection.control?.thirdPointId ? pointById.get(connection.control.thirdPointId) : undefined

  /**
   * 连线的命中带要从两端**缩进**一段，别把端点盖住。
   *
   * 用户反馈："把动点放在轨道上、动点又和另一个定点连了线，移动轨道会带着定点一起移动"。
   * 取证发现真正的毛病在这里：连线在点**之后**渲染，而它的命中带是 18px 宽（±9px），
   * 于是端点（动点 / 连着的定点）正中心的那一下指针按下落在**连线**上；连线是派生对象、
   * `getDragHandle` 返回 null，拖动直接不成立，还会退化成框选——点看起来"抓不住"。
   * 命中带缩进 `CONNECTION_HIT_INSET_PX` 之后，端点那一小块归还给点本身，
   * 连线中段照旧好点好选（短连线至少保留一半长度可点）。
   */
  const connectionHitInset = (scale: number) => Math.max(0.02, CONNECTION_HIT_INSET_PX / Math.max(scale, 1e-6))
  /**
   * 轨迹采样交给内核的 `sampleLocus`。相对之前的实现有两点关键差别：
   *
   * 1. **按曲率自适应细分**，而不是把 `samples` 个点盲跑一遍。直线段上不额外加点，
   *    急弯处才二分加密，因此在同样的"整文档重算"预算下曲线更准。
   * 2. **跨越渐近线/间断点时切成多条分支**。旧实现把所有采样点连成一条折线，
   *    于是双曲线型轨迹在渐近线两侧被一条凭空出现的竖线连起来 —— 那是不存在的图形。
   *    这里返回 `Coordinate[][]`，渲染层逐条画 polyline，绝不跨分支连线。
   */
  /**
   * 轨迹采样走 **Reactive DAG**（规格 §4.4）。
   *
   * 旧实现每个采样点都 `recomputeDerivedObjects` 一次（整份文档重算一遍）；现在只驱动
   * **一个参数节点**，由图的依赖闭包算出动点坐标（`sampleLocusThroughGraph`），
   * 采样结束后参数回到原处 —— 采样是只读遍历，不能顺手改真值。
   *
   * 采样口径与旧实现**逐项一致**：域取 `locus.domain`、采样点数取 `locus.samples`、
   * 容差按可视精度给，`jumpFactor / maxDepth / breakDepth / maxEvaluations` 显式透传
   * （不传就会吃内核默认值，细分更深、每帧更贵 —— 评审 M2）。
   * 驱动哪个参数由 `locusDriverParameterId` 决定（轨迹声明的参数解析不出来时**不画**，评审 M3）。
   */
  const locusSegments = (locus: Extract<PrimitiveSpec, { type: "locus" }>): Coordinate[][] => {
    const graph = documentGraphFor(previewDocument).graph
    const parameterId = locusDriverParameterId(previewDocument, locus, (id) => graph.hasNode(id))
    if (parameterId === null) return []
    const samples = Math.max(2, Math.min(4096, locus.samples))
    // 一次求值 = 一次增量重算，代价很低，所以细分容差按"世界坐标下的可视精度"给：
    // 约 1/400 个视野宽度，肉眼分辨不出折线，同时避免为看不见的精度付钱。
    const tolerance = Math.max(1e-9, (worldBounds.maxX - worldBounds.minX) / 400)
    const result = sampleLocusThroughGraph(graph, {
      pointId: locus.sourcePointId,
      parameterId,
      domain: [locus.domain[0], locus.domain[1]],
      samples,
      tolerance,
      jumpFactor: 4,
      maxDepth: 5,
      breakDepth: 20,
      maxEvaluations: Math.max(samples * 8, 256)
    })
    return result.branches.map((branch) => [...branch])
  }

  const viewportLine = (line: Extract<PrimitiveSpec, { type: "line" }>) => {
    const deltaX = line.b.x - line.a.x
    if (Math.abs(deltaX) < 1e-9) return { a: { x: line.a.x, y: worldBounds.minY }, b: { x: line.a.x, y: worldBounds.maxY } }
    const slope = (line.b.y - line.a.y) / deltaX
    return { a: { x: worldBounds.minX, y: line.a.y + slope * (worldBounds.minX - line.a.x) }, b: { x: worldBounds.maxX, y: line.a.y + slope * (worldBounds.maxX - line.a.x) } }
  }
  const functionSegments = (primitive: Extract<PrimitiveSpec, { type: "function" }>) => {
    try { return clipFunctionSegmentsToBounds(adaptiveSampleFunctionSegments((x) => evaluateParameterExpression(primitive.expression, { x }), primitive.domain, { initialSteps: primitive.samples ?? 128, maxSteps: Math.max(primitive.samples ?? 128, 2048) }), worldBounds) } catch { return [] }
  }
  const labelBoxes: LayoutBox[] = []
  for (const primitive of displayPrimitives) {
    if (primitive.type === "point" && primitive.label) {
      labelBoxes.push({ id: `point:${primitive.id}`, kind: "label", x: toX(primitive.x) + 10, y: toY(primitive.y) + 4, ...LABEL_BOX_SIZE })
    } else if (primitive.type === "function" && primitive.label) {
      const anchor = functionSegments(primitive).at(-1)?.at(-1)
      if (anchor) labelBoxes.push({ id: `function:${primitive.id}`, kind: "label", x: toX(anchor.x) + 8, y: toY(anchor.y) - 8, ...LABEL_BOX_SIZE })
    }
  }
  const adjustedLabels = adjustLayoutWithoutMutatingMath({ width: VIEWBOX.width, height: VIEWBOX.height }, labelBoxes)
  const labelPositions = new Map(adjustedLabels.boxes.map((box) => [box.id, box]))
  const labelPosition = (id: string, fallback: Coordinate) => {
    const box = labelPositions.get(id)
    return box ? { x: box.x, y: box.y } : fallback
  }
  /**
   * **创建时的磁吸**：指针离已有点 / 交点 / 交点预览不到 12px 时，落点直接取那个点的精确坐标。
   * 没有它，"从 A 点连一条线段到 B 点"只能靠手对准，端点总差一丝（与主流几何软件的手感完全不同）。
   * 只在创建模式里生效：选择 / 拖动的拾取规则一字不变。
   */
  const snapCandidates = useMemo(() => creationMode ? snapCandidatesOf(displayPrimitives, intersectionPreviews) : [], [creationMode, displayPrimitives, intersectionPreviews])
  const pointSnap = creationMode && hoverCoordinate ? creationSnapTarget(snapCandidates, hoverCoordinate, viewport.scale) : null
  const curveSnap = useMemo(() => creationMode && hoverCoordinate && !pointSnap
    ? findNearestCurveTarget(document, hoverCoordinate, viewport.scale, { snapRadiusPx: 14 })
    : null, [creationMode, hoverCoordinate, pointSnap, document, viewport.scale])
  const snapTarget = pointSnap ?? (creationMode === "point" ? null : curveSnap?.point ?? null)
  const snapCoordinate = (coordinate: Coordinate) => creationSnapTarget(snapCandidates, coordinate, viewport.scale)
    ?? findNearestCurveTarget(document, coordinate, viewport.scale, { snapRadiusPx: 14 })?.point ?? coordinate
  const activeCurveSnap = useMemo(() => {
    if (dragState && dragCurrent) {
      const dragged = document.primitives.find((p) => p.id === dragState.id)
      if (dragged?.type === "point" && dragged.binding?.kind !== "onPath") {
        return findNearestCurveTarget(document, dragCurrent, viewport.scale, { snapRadiusPx: 14, draggedPointId: dragged.id })
      }
    }
    return creationMode === "point" ? curveSnap : null
  }, [dragState, dragCurrent, creationMode, curveSnap, document, viewport.scale])
  const creationPointer = creationMode && hoverCoordinate ? pointSnap ?? curveSnap?.point ?? hoverCoordinate : null
  const creationShapes = creationMode ? creationPreviewShapes(creationStep, creationPointer, Math.hypot(worldBounds.maxX - worldBounds.minX, worldBounds.maxY - worldBounds.minY) * 2) : []
  const handleObjectClick = (event: ReactMouseEvent<SVGElement>, id: string) => {
    event.stopPropagation()
    if (creationMode) { onCanvasClick(snapCoordinate(eventToWorld(event, viewport))); return }
    // 按下时已经选过了：这里再按"加选=切换"处理一次会把刚加进来的对象又删掉。
    if (selectionHandled.current) { selectionHandled.current = false; return }
    // 拖动（而不是点击）结束时不改选择：`finishDrag` 已经判定过这次手势是拖动。
    if (suppressClick.current) return
    onSelect(id, event.shiftKey)
  }
  const touchPinchMetrics = (svg: SVGSVGElement) => {
    const entries = [...touchPointersRef.current.values()]
    if (entries.length < 2) return null
    const a = pointToSvg(svg, entries[0]!.clientX, entries[0]!.clientY)
    const b = pointToSvg(svg, entries[1]!.clientX, entries[1]!.clientY)
    return {
      centroid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      distance: Math.hypot(a.x - b.x, a.y - b.y)
    }
  }
  const beginDrag = (event: ReactPointerEvent<SVGElement>, id: string) => {
    if (event.button === 1 || (event.button === 0 && spacePressed) || pinchStateRef.current !== null || touchPointersRef.current.size >= 2) return
    event.stopPropagation()
    if (creationMode) return
    const primitive = document.primitives.find((candidate) => candidate.id === id)
    if (!primitive) return
    onSelect(id, event.shiftKey)
    selectionHandled.current = true
    const handle = getDragHandle(primitive, eventToWorld(event, viewport), 0.35, rotationTargetOf(primitive, document.primitives) ?? undefined, selectedIds.includes(id))
    if (!handle) return
    // 新的一次拖动从空轨迹开始：上一次的临时轨迹不跨手势保留（它本来就不是文档内容）。
    transientTraceRef.current.clear()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    // 曲线切线：记下按下那一刻的"切点参数 − 指针投影参数"，拖动时保持它（切点不会跳到指针脚下）。
    const tangentGrab = tangentTargetOf(primitive, document.primitives, document.parameters, eventToWorld(event, viewport))
    setDragState({ id, handle, origin: eventToWorld(event, viewport), pointerId: event.pointerId, tangentOffset: tangentGrab?.parameterOffset ?? 0 })
  }
  const handlePointerDownCapture = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType !== "touch") return
    touchPointersRef.current.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY })
    if (touchPointersRef.current.size < 2) return
    const metrics = svgRef.current ? touchPinchMetrics(svgRef.current) : null
    if (!metrics) return
    pinchStateRef.current = metrics
    suppressClick.current = true
    setDragStart(null)
    setDragCurrent(null)
    setDragState(null)
    setPanState(null)
    transientTraceRef.current.clear()
  }
  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (pinchStateRef.current || touchPointersRef.current.size >= 2) return
    if (creationMode || dragState) return
    if (event.button === 1 || (event.button === 0 && spacePressed) || event.pointerType === "touch") {
      event.preventDefault()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      setPanState({ start: eventToSvg(event), center: viewport.center, pointerId: event.pointerId })
      return
    }
    const coordinate = eventToWorld(event, viewport)
    setDragStart(coordinate)
    setDragCurrent(coordinate)
  }
  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "touch" && touchPointersRef.current.has(event.pointerId)) {
      touchPointersRef.current.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY })
      if (pinchStateRef.current && touchPointersRef.current.size >= 2 && svgRef.current) {
        const next = touchPinchMetrics(svgRef.current)
        const prev = pinchStateRef.current
        if (next) {
          setViewport((current) => applyPinchGesture(current, prev.centroid, next.centroid, prev.distance, next.distance))
          pinchStateRef.current = next
        }
        return
      }
    }
    if (panState && event.pointerId === panState.pointerId) {
      const current = eventToSvg(event)
      setViewport({ ...viewport, center: { x: panState.center.x + (panState.start.x - current.x) / viewport.scale, y: panState.center.y + (current.y - panState.start.y) / viewport.scale } })
      return
    }
    const coordinate = eventToWorld(event, viewport)
    if (creationMode) setHoverCoordinate(coordinate)
    onPointerCoordinate?.(coordinate)
    const primitiveGroup = (event.target as Element).closest<SVGGElement>("[data-primitive-type]")
    setHoverPrimitiveType(primitiveGroup?.getAttribute("data-primitive-type") ?? null)
    if (dragState) { if (event.pointerId === dragState.pointerId) setDragCurrent(coordinate); return }
    if (dragStart) setDragCurrent(coordinate)
  }
  const finishDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "touch") {
      const wasPinching = pinchStateRef.current !== null
      touchPointersRef.current.delete(event.pointerId)
      if (touchPointersRef.current.size < 2) pinchStateRef.current = null
      if (wasPinching) return
    }
    if (panState && event.pointerId === panState.pointerId) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      const current = eventToSvg(event)
      if (Math.hypot(current.x - panState.start.x, current.y - panState.start.y) > 4) {
        suppressClick.current = true
      }
      setPanState(null)
      return
    }
    if (dragState && event.pointerId === dragState.pointerId) {
      const primitive = document.primitives.find((candidate) => candidate.id === dragState.id)
      const current = eventToWorld(event, viewport)
      if (primitive?.type === "point" && primitive.binding?.kind !== "onPath") {
        const curveTarget = findNearestCurveTarget(document, current, viewport.scale, {
          snapRadiusPx: 14,
          draggedPointId: primitive.id
        })
        if (curveTarget) {
          suppressClick.current = true
          onDragEnd(primitive.id, { kind: "bindToPath", target: curveTarget })
          setDragState(null)
          setDragCurrent(null)
          transientTraceRef.current.clear()
          return
        }
      }
      const tangent = primitive ? tangentTargetOf(primitive, document.primitives, document.parameters) : null
      const action = primitive && createDragAction(primitive, dragState.handle, dragState.origin, current, rotationTargetOf(primitive, document.primitives) ?? undefined, tangent ? { ...tangent, parameterOffset: dragState.tangentOffset } : undefined)
      if (primitive && action && Math.hypot(current.x - dragState.origin.x, current.y - dragState.origin.y) > 0.01) { suppressClick.current = true; onDragEnd(primitive.id, action) }
      setDragState(null)
      setDragCurrent(null)
      // 抬手：临时轨迹随之作废（"抬手后可选择保留为 Locus"是另一条显式命令，不是默认行为）。
      transientTraceRef.current.clear()
      return
    }
    if (!dragStart) return
    const end = eventToWorld(event, viewport)
    const bounds = { minX: Math.min(dragStart.x, end.x), minY: Math.min(dragStart.y, end.y), maxX: Math.max(dragStart.x, end.x), maxY: Math.max(dragStart.y, end.y) }
    if (Math.abs(end.x - dragStart.x) > 0.15 || Math.abs(end.y - dragStart.y) > 0.15) { suppressClick.current = true; onBoxSelect(bounds, end.x >= dragStart.x ? "window" : "crossing") }
    setDragStart(null)
    setDragCurrent(null)
  }
  /**
   * **真实画布证据**（Task 16）：每一次渲染之后，从**已经画出来的 SVG** 上量一遍，
   * 把内容哈希、盒子/标签个数、布局诊断码、以及"文档里有名字而画布没画出来"的点名
   * 挂到根元素上。
   *
   * 为什么要读 DOM 而不是读 `document`：计划原话是**"仅查内存文档不算视觉通过"** ——
   * 一个"文档里有 5 个点"的断言在画布什么都没画出来时同样成立。这里量的是渲染结果。
   *
   * 状态用"签名没变就不 setState"挡住重渲染循环（属性一样时返回同一个对象，React 会跳过）。
   */
  const [canvasEvidence, setCanvasEvidence] = useState<CanvasEvidence | null>(null)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const measured = canvasEvidenceOf({ document: displayDocument, root: svg, viewport: { width: VIEWBOX.width, height: VIEWBOX.height } })
    setCanvasEvidence((current) => (JSON.stringify(current) === JSON.stringify(measured) ? current : measured))
    // 这三样就是"画出来的东西"的全部输入：内容、视野变换、选中态（影响描边宽度）。
  }, [displayDocument, viewport, selectedIds])
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => { if (event.code === "Space" && !isTextEditingTarget(event.target)) { event.preventDefault(); setSpacePressed(true) } }
    const handleKeyUp = (event: KeyboardEvent) => { if (event.code === "Space") setSpacePressed(false) }
    const handleBlur = () => setSpacePressed(false)
    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("keyup", handleKeyUp)
    window.addEventListener("blur", handleBlur)
    return () => { window.removeEventListener("keydown", handleKeyDown); window.removeEventListener("keyup", handleKeyUp); window.removeEventListener("blur", handleBlur) }
  }, [])
  /**
   * The wheel listener is attached natively with `passive: false` because React's synthetic wheel handler cannot
   * preventDefault, and a zoom that also scrolls the page is unusable.
   */
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const factor = Math.exp(-event.deltaY * 0.0015)
      setViewport((current) => zoomViewportAt(current, factor, pointToSvg(svg, event.clientX, event.clientY)))
    }
    svg.addEventListener("wheel", handleWheel, { passive: false })
    return () => svg.removeEventListener("wheel", handleWheel)
  }, [])
  const selectionRect = dragStart && dragCurrent ? { x: toX(Math.min(dragStart.x, dragCurrent.x)), y: toY(Math.max(dragStart.y, dragCurrent.y)), width: Math.abs(toX(dragCurrent.x) - toX(dragStart.x)), height: Math.abs(toY(dragCurrent.y) - toY(dragStart.y)), mode: dragCurrent.x >= dragStart.x ? "window" as const : "crossing" as const } : null
  const renderHandles = (primitive: PrimitiveSpec) => {
    if (!selectedIds.includes(primitive.id) || primitive.locked) return null
    // 控制点几何与 CAD 2D 绘图共用 interaction.ts 的定义，两个视口不再各写一份。
    const handles = primitiveHandlePoints(primitive, rotationTargetOf(primitive, displayPrimitives) ?? undefined)
    /**
     * 控制点半径。用户反馈整块画布"线太粗、点太大"之后从 5 收到 4：
     * 它现在是画布上最大的圆点，若留在 5，缩小后的图形（点半径 2.5）旁边会挂着一个两倍大的手柄。
     * 4（直径 8px）仍是舒服的抓取目标 —— 手柄本身就**是**命中区，不能再小。
     */
    return <g className="drag-handles" aria-hidden="true">{handles.map(({ handle, point }) => <g key={handle}><circle data-drag-handle-hit={handle} cx={toX(point.x)} cy={toY(point.y)} r="14" fill="transparent" stroke="none" pointerEvents="all" onPointerDown={(event) => beginDrag(event, primitive.id)} /><circle data-drag-handle={handle} cx={toX(point.x)} cy={toY(point.y)} r="4" onPointerDown={(event) => beginDrag(event, primitive.id)} /></g>)}</g>
  }
  /**
   * 定点的标记：一个空心小圈 + 十字。它**不可拖动**（定点是参数，靠拖曲线或改数值来动），
   * 只负责回答"曲线正绕哪个点转"，所以 `pointerEvents="none"`。
   *
   * **只在选中这条曲线时出现**（用户口径："这个动圆不需要标出圆心"）。
   * 选中时它是"定点在哪"的唯一说明；未选中时画布上不留任何多余标记 ——
   * 定点本身通常就是一个可见的点图元，再叠一个红圈只会被当成"圆心又被画出来了"。
   */
  const renderRotationAnchors = () => displayPrimitives.flatMap((primitive) => {
    if (!selectedIds.includes(primitive.id)) return []
    const target = rotationTargetOf(primitive, displayPrimitives)
    if (!target) return []
    const x = toX(target.pivot.x)
    const y = toY(target.pivot.y)
    return [<g key={`anchor-${primitive.id}`} className="rotation-anchor" data-rotation-anchor={primitive.id} pointerEvents="none">
      <circle cx={x} cy={y} r="3.5" fill="none" stroke="#d94a4a" strokeWidth="1.5" />
      <line x1={x - 8} y1={y} x2={x + 8} y2={y} stroke="#d94a4a" strokeWidth="1.5" />
      <line x1={x} y1={y - 8} x2={x} y2={y + 8} stroke="#d94a4a" strokeWidth="1.5" />
    </g>]
  })
  const renderAnnotations = () => displayDocument.annotations.filter((annotation) => annotation.visible !== false).map((annotation) => {
    const point = resolveAnnotationPoint(annotation, displayPrimitives)
    if (!point) return null
    const offset = annotation.offset ?? { x: 0.25, y: 0.25 }
    const labelPoint = { x: point.x + offset.x, y: point.y + offset.y }
    const formatted = formatSvgMathLabel(annotation.text, labelMathItalic)
    return <g key={annotation.id} data-annotation-id={annotation.id} className="annotation-marker" pointerEvents="none"><line x1={toX(point.x)} y1={toY(point.y)} x2={toX(labelPoint.x)} y2={toY(labelPoint.y)} /><circle cx={toX(point.x)} cy={toY(point.y)} r="3" /><text className={mathLabelClass("canvas-math-label", formatted.wholeItalic)} x={Math.round(toX(labelPoint.x) + 5)} y={Math.round(toY(labelPoint.y) - 5)}>{formatted.content}</text></g>
  })
  /**
   * 点预览创建交点：**按屏幕像素距离就近取解**。
   * 两个解挨得近时，命中谁不再由 SVG 绘制顺序决定（后画的会吃掉点击）。
   * 没有布局信息的环境（jsdom 里 `getScreenCTM()` 返回 null）退回"被点到的那个"。
   */
  const handlePreviewClick = (event: React.MouseEvent<SVGGElement>, preview: IntersectionPreview) => {
    event.stopPropagation()
    // 已经放下首点时，点击交点标记用它确定下一步；否则保留点击标记创建交点的行为。
    const isMidCreation = creationMode && creationMode !== "point" && Boolean(creationStep?.center || (creationStep?.points && creationStep.points.length > 0))
    if (isMidCreation) { onCanvasClick(preview.point); return }
    const svg = event.currentTarget.ownerSVGElement
    // jsdom 的 SVG 元素没有 `getScreenCTM` / `DOMPoint`：那里退回"被点到的那个"，
    // 浏览器里才用 CTM 把光标换算进 SVG 坐标系做就近判定。
    const matrix = typeof svg?.getScreenCTM === "function" ? svg.getScreenCTM() : null
    if (!svg || !matrix || typeof DOMPoint === "undefined") {
      onCreateIntersection(preview)
      return
    }
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    const nearest = nearestPreview(intersectionPreviews, local, (point) => ({ x: toX(point.x), y: toY(point.y) }))
    onCreateIntersection(nearest ?? preview)
  }
  const renderIntersectionPreviews = () => intersectionPreviews.map((preview) => <g key={`${preview.objectA}-${preview.objectB}-${preview.solutionIndex}`} data-auto-intersection="true" onClick={(event) => handlePreviewClick(event, preview)}><circle data-hit-target="true" cx={toX(preview.point.x)} cy={toY(preview.point.y)} r={PREVIEW_HIT_RADIUS} fill="transparent" pointerEvents="all" /><circle cx={toX(preview.point.x)} cy={toY(preview.point.y)} r="3" fill="var(--color-panel)" stroke="var(--color-warning)" strokeWidth="1.5" strokeDasharray="3 2" /></g>)

  /**
   * 固定网格：**一格恒为 1 个世界单位**（与 3D 背景网格同一套语义），缩放只改变可见范围。
   * 每 `GRID_MAJOR_EVERY` 格再画一条主线：缩得很远时细线会变密，主线仍是可靠的标尺。
   */
  const verticalGrid = gridLinePositions(worldBounds.minX, worldBounds.maxX)
  const horizontalGrid = gridLinePositions(worldBounds.minY, worldBounds.maxY)
  const isMajorGridLine = (value: number) => Math.abs(value % GRID_MAJOR_EVERY) < 1e-9
  const zoomFactor = viewport.scale / DEFAULT_VIEWPORT.scale
  const zoomPercentage = `${Math.round(zoomFactor * 100)}%`
  /**
   * 两种画布表面现在**共用同一组冷色格线令牌**（2026-09-18 视觉重构）：
   * 平面几何从"淡黄草稿纸"改成冷白纸，立体几何 / 工程制图本来就是冷色工作台，
   * 于是 `gridStroke` 不再需要分叉 —— 分叉留着只会让两边慢慢漂开。
   *
   * 用 `data-canvas-surface` 把"纸 vs 工作台"交给 CSS：SVG 内部的底与格线用行内属性（它们是 SVG），
   * 纸张底纹、卡片边框、控制条那层用 CSS。两处都读同一组 `--color-graph-*` 令牌。
   */
  const graphPaper = workspace === "conics" || workspace === "calculus"
  /** 常驻的测量数字：纯函数算位置与文本（`pointer-events: none`，不参与拾取）。 */
  const measurementLabels = planarMeasurementVisuals(displayDocument, selectedIds)
  const gridStroke = { minor: "var(--color-graph-grid-minor)", major: "var(--color-graph-grid-major)", axis: "var(--color-graph-axis)" }
  return <main className="graphics" data-canvas-surface={graphPaper ? "graph-paper" : "workbench"}><div className="canvas-card">{hoverCoordinate && <div className="coordinate-readout" data-coordinate-readout="true" role="presentation">{hoverPrimitiveType ? `${hoverPrimitiveType} · ` : ""}({hoverCoordinate.x.toFixed(2)}, {hoverCoordinate.y.toFixed(2)})</div>}
<div className="canvas-viewport-controls" role="group" aria-label="画布缩放"><button type="button" aria-label="缩小画布" title="缩小画布（滚轮向下）" onClick={() => setViewport((current) => zoomViewport(current, 1 / 1.25))}>−</button><span className="zoom-readout" data-zoom-readout="true" aria-live="polite">{zoomPercentage}</span><button type="button" aria-label="放大画布" title="放大画布（滚轮向上）" onClick={() => setViewport((current) => zoomViewport(current, 1.25))}>＋</button><button type="button" aria-label="重置视图" title="重置视图（居中并恢复默认缩放）" onClick={() => setViewport(DEFAULT_VIEWPORT)}>重置</button></div><svg ref={svgRef} className={panState ? "is-panning" : dragState ? "is-dragging" : undefined} data-creation-mode={creationMode ?? undefined} data-ghost-active={ghostCandidate ? "true" : "false"} pointerEvents={ghostCandidate ? "none" : undefined} data-viewport-center={`${viewport.center.x},${viewport.center.y}`} data-viewport-scale={viewport.scale} data-grid-cell={GRID_CELL} data-grid-major={GRID_MAJOR_EVERY} data-measurement-labels={measurementLabels.length} {...(canvasEvidence === null ? { "data-canvas-evidence-status": "pending", "data-canvas-evidence-accepted": "false" } : canvasEvidenceAttributes(canvasEvidence, true, displayDocument))} viewBox={`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`} role="img" aria-label="几何画布" onContextMenu={(event) => {
  event.preventDefault()
  if (creationMode) {
    onCancelCreation?.()
    return
  }
  const targetElement = (event.target as Element).closest("[data-primitive-id]")
  const targetId = targetElement?.getAttribute("data-primitive-id") ?? null
  onCanvasContextMenu?.({ clientX: event.clientX, clientY: event.clientY, targetId })
}} onPointerDownCapture={handlePointerDownCapture} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerLeave={() => { setHoverCoordinate(null); setHoverPrimitiveType(null); onPointerCoordinate?.(null) }} onPointerUp={finishDrag} onPointerCancel={finishDrag} onDoubleClick={(event) => {
  if (creationMode === "polyline") {
    onCanvasDoubleClick(snapCoordinate(eventToWorld(event, viewport)))
    return
  }
  if (!creationMode) {
    const targetElement = (event.target as Element).closest("[data-primitive-id]")
    const targetId = targetElement?.getAttribute("data-primitive-id") ?? null
    if (targetId) {
      onDoubleClickPrimitive?.(targetId, { x: event.clientX, y: event.clientY })
    }
  }
}} onClick={(event) => { if (suppressClick.current) { suppressClick.current = false; return }; if (creationMode) onCanvasClick(snapCoordinate(eventToWorld(event, viewport))); else if (!dragStart) onSelect(null) }}>
    <g data-grid-layer="minor" stroke={gridStroke.minor} strokeWidth="1">{verticalGrid.filter((x) => !isMajorGridLine(x)).map((x) => <line key={`v-${x}`} x1={toX(x)} y1={VIEWBOX.top} x2={toX(x)} y2={VIEWBOX.bottom} />)}{horizontalGrid.filter((y) => !isMajorGridLine(y)).map((y) => <line key={`h-${y}`} x1={VIEWBOX.left} y1={toY(y)} x2={VIEWBOX.right} y2={toY(y)} />)}</g>
    <g data-grid-layer="major" stroke={gridStroke.major} strokeWidth="1">{verticalGrid.filter(isMajorGridLine).map((x) => <line key={`vm-${x}`} x1={toX(x)} y1={VIEWBOX.top} x2={toX(x)} y2={VIEWBOX.bottom} />)}{horizontalGrid.filter(isMajorGridLine).map((y) => <line key={`hm-${y}`} x1={VIEWBOX.left} y1={toY(y)} x2={VIEWBOX.right} y2={toY(y)} />)}</g>
    <line x1={VIEWBOX.left} y1={toY(0)} x2={VIEWBOX.right} y2={toY(0)} stroke={gridStroke.axis} strokeWidth="1.25" /><line x1={toX(0)} y1={VIEWBOX.top} x2={toX(0)} y2={VIEWBOX.bottom} stroke={gridStroke.axis} strokeWidth="1.25" />
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "line" }> => primitive.type === "line" && primitive.visible !== false).map((line) => { const visible = viewportLine(line); return <g key={line.id} data-primitive-id={line.id} data-primitive-type="line" opacity={opacityFor(line)} onPointerDown={(event) => beginDrag(event, line.id)} onClick={(event) => handleObjectClick(event, line.id)}><line data-hit-target="true" x1={toX(visible.a.x)} y1={toY(visible.a.y)} x2={toX(visible.b.x)} y2={toY(visible.b.y)} stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><line x1={toX(visible.a.x)} y1={toY(visible.a.y)} x2={toX(visible.b.x)} y2={toY(visible.b.y)} stroke={strokeFor(line)} strokeWidth={strokeWidthFor(line, selectedIds.includes(line.id))} strokeDasharray={dashFor(line)} />{renderHandles(line)}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "ray" }> => primitive.type === "ray" && primitive.visible !== false).map((ray) => { const visible = rayToViewport(ray, worldBounds); return <g key={ray.id} data-primitive-id={ray.id} data-primitive-type="ray" opacity={opacityFor(ray)} onPointerDown={(event) => beginDrag(event, ray.id)} onClick={(event) => handleObjectClick(event, ray.id)}><line data-hit-target="true" x1={toX(visible.a.x)} y1={toY(visible.a.y)} x2={toX(visible.b.x)} y2={toY(visible.b.y)} stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><line x1={toX(visible.a.x)} y1={toY(visible.a.y)} x2={toX(visible.b.x)} y2={toY(visible.b.y)} stroke={strokeFor(ray)} strokeWidth={strokeWidthFor(ray, selectedIds.includes(ray.id))} strokeDasharray={dashFor(ray)} />{renderHandles(ray)}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "segment" }> => primitive.type === "segment" && primitive.visible !== false).map((segment) => <g key={segment.id} data-primitive-id={segment.id} data-primitive-type="segment" opacity={opacityFor(segment)} onPointerDown={(event) => beginDrag(event, segment.id)} onClick={(event) => handleObjectClick(event, segment.id)}><line data-hit-target="true" x1={toX(segment.a.x)} y1={toY(segment.a.y)} x2={toX(segment.b.x)} y2={toY(segment.b.y)} stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><line x1={toX(segment.a.x)} y1={toY(segment.a.y)} x2={toX(segment.b.x)} y2={toY(segment.b.y)} stroke={strokeFor(segment)} strokeWidth={strokeWidthFor(segment, selectedIds.includes(segment.id))} strokeDasharray={dashFor(segment)} />{renderHandles(segment)}</g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "polyline" }> => primitive.type === "polyline" && primitive.visible !== false).map((polyline) => <g key={polyline.id} data-primitive-id={polyline.id} data-primitive-type="polyline" opacity={opacityFor(polyline)} onPointerDown={(event) => beginDrag(event, polyline.id)} onClick={(event) => handleObjectClick(event, polyline.id)}><polyline data-hit-target="true" points={pointsAttribute(polyline.points, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><polyline points={pointsAttribute(polyline.points, viewport)} fill="none" stroke={strokeFor(polyline)} strokeWidth={strokeWidthFor(polyline, selectedIds.includes(polyline.id))} strokeDasharray={dashFor(polyline)} />{renderHandles(polyline)}</g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "parabola" }> => primitive.type === "parabola" && primitive.visible !== false).map((parabola) => { const sampled = sampleParabola(parabola, [worldBounds.minX, worldBounds.maxX], 128); return <g key={parabola.id} data-primitive-id={parabola.id} data-primitive-type="parabola" opacity={opacityFor(parabola)} onPointerDown={(event) => beginDrag(event, parabola.id)} onClick={(event) => handleObjectClick(event, parabola.id)}><polyline data-hit-target="true" points={pointsAttribute(sampled, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><polyline points={pointsAttribute(sampled, viewport)} fill="none" stroke={strokeFor(parabola)} strokeWidth={strokeWidthFor(parabola, selectedIds.includes(parabola.id))} strokeDasharray={dashFor(parabola)} />{renderHandles(parabola)}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "ellipse" }> => primitive.type === "ellipse" && primitive.visible !== false).map((ellipse) => { const sampled = sampleEllipse(ellipse, 160); return <g key={ellipse.id} data-primitive-id={ellipse.id} data-primitive-type="ellipse" opacity={opacityFor(ellipse)} onPointerDown={(event) => beginDrag(event, ellipse.id)} onClick={(event) => handleObjectClick(event, ellipse.id)}><polyline data-hit-target="true" points={pointsAttribute(sampled, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><polyline points={pointsAttribute(sampled, viewport)} fill={fillFor(ellipse)} stroke={strokeFor(ellipse)} strokeWidth={strokeWidthFor(ellipse, selectedIds.includes(ellipse.id))} strokeDasharray={dashFor(ellipse)} />{renderHandles(ellipse)}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "hyperbola" }> => primitive.type === "hyperbola" && primitive.visible !== false).map((hyperbola) => { const [branch, opposite] = sampleHyperbolaBranches(hyperbola, hyperbolaDomain(worldBounds, hyperbola), 128); return <g key={hyperbola.id} data-primitive-id={hyperbola.id} data-primitive-type="hyperbola" opacity={opacityFor(hyperbola)} onPointerDown={(event) => beginDrag(event, hyperbola.id)} onClick={(event) => handleObjectClick(event, hyperbola.id)}><polyline data-hit-target="true" points={pointsAttribute(branch, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><polyline data-hit-target="true" points={pointsAttribute(opposite, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><polyline points={pointsAttribute(branch, viewport)} fill="none" stroke={strokeFor(hyperbola)} strokeWidth={strokeWidthFor(hyperbola, selectedIds.includes(hyperbola.id))} strokeDasharray={dashFor(hyperbola)} /><polyline points={pointsAttribute(opposite, viewport)} fill="none" stroke={strokeFor(hyperbola)} strokeWidth={strokeWidthFor(hyperbola, selectedIds.includes(hyperbola.id))} strokeDasharray={dashFor(hyperbola)} />{renderHandles(hyperbola)}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "function" }> => primitive.type === "function" && primitive.visible !== false).map((primitive) => {
      const segments = functionSegments(primitive)
      const anchor = segments.at(-1)?.at(-1)
      const position = anchor ? labelPosition(`function:${primitive.id}`, { x: toX(anchor.x) + 8, y: toY(anchor.y) - 8 }) : null
      const formattedCurveLabel = primitive.label ? formatSvgMathLabel(primitive.label, labelMathItalic) : null
      return <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type="function" opacity={opacityFor(primitive)} onPointerDown={(event) => beginDrag(event, primitive.id)} onClick={(event) => handleObjectClick(event, primitive.id)}>{segments.map((points, index) => <polyline key={`${primitive.id}-hit-${index}`} data-hit-target="true" points={pointsAttribute(points, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" />)}{segments.map((points, index) => <polyline key={`${primitive.id}-${index}`} points={pointsAttribute(points, viewport)} fill="none" stroke={strokeFor(primitive)} strokeWidth={strokeWidthFor(primitive, selectedIds.includes(primitive.id))} strokeDasharray={dashFor(primitive)} />)}{primitive.label && position && formattedCurveLabel && <text className={mathLabelClass("canvas-math-label", formattedCurveLabel.wholeItalic)} data-curve-label={primitive.label} x={Math.round(position.x)} y={Math.round(position.y)} fill="var(--color-drawing-ink)">{formattedCurveLabel.content}</text>}</g>
    })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "derivative" }> => primitive.type === "derivative" && primitive.visible !== false).map((primitive) => <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type="derivative" opacity={opacityFor(primitive)} onClick={(event) => handleObjectClick(event, primitive.id)}><polyline data-hit-target="true" points={pointsAttribute(primitive.points, viewport)} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><polyline points={pointsAttribute(primitive.points, viewport)} fill="none" stroke={strokeFor(primitive)} strokeWidth={strokeWidthFor(primitive, selectedIds.includes(primitive.id))} strokeDasharray={dashFor(primitive)} /></g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "tangent" | "normal" | "secant" }> => ["tangent", "normal", "secant"].includes(primitive.type) && primitive.visible !== false).map((primitive) => <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type={primitive.type} opacity={opacityFor(primitive)} onPointerDown={(event) => beginDrag(event, primitive.id)} onClick={(event) => handleObjectClick(event, primitive.id)}><line data-hit-target="true" x1={toX(primitive.a.x)} y1={toY(primitive.a.y)} x2={toX(primitive.b.x)} y2={toY(primitive.b.y)} stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><line x1={toX(primitive.a.x)} y1={toY(primitive.a.y)} x2={toX(primitive.b.x)} y2={toY(primitive.b.y)} stroke={strokeFor(primitive)} strokeWidth={strokeWidthFor(primitive, selectedIds.includes(primitive.id))} strokeDasharray={dashFor(primitive)} /></g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "integral" }> => primitive.type === "integral" && primitive.visible !== false && primitive.points.length > 1).map((primitive) => <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type="integral" opacity={opacityFor(primitive)} onClick={(event) => handleObjectClick(event, primitive.id)}><polygon points={pointsAttribute([{ x: primitive.domain[0], y: 0 }, ...primitive.points, { x: primitive.domain[1], y: 0 }], viewport)} fill={fillFor(primitive)} fillOpacity="0.25" stroke={strokeFor(primitive)} strokeWidth={strokeWidthFor(primitive, selectedIds.includes(primitive.id))} /></g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "analysisSet" }> => primitive.type === "analysisSet" && primitive.visible !== false).map((primitive) => <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type="analysisSet" opacity={opacityFor(primitive)} onClick={(event) => handleObjectClick(event, primitive.id)}>{primitive.results.map((result, index) => <g key={`${primitive.id}-${result.kind}-${index}`} data-analysis-kind={result.kind}><circle cx={toX(result.x)} cy={toY(result.y)} r="4" fill={fillFor(primitive)} stroke={strokeFor(primitive)} strokeWidth="1.5" /><text className="canvas-math-label canvas-math-label-sm" x={Math.round(toX(result.x) + 8)} y={Math.round(toY(result.y) - 8)} fill={strokeFor(primitive)}>{result.kind}</text></g>)}</g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "circle" }> => primitive.type === "circle" && primitive.visible !== false).map((circle) => {
      /**
       * 以某个点为**定点**的曲线（动圆）不画那个小圆心标记，也不把标签钉在圆心旁。
       *
       * 用户口径："这个动圆不需要标出圆心"。圆心在这里是派生量（由定点 + 半径 + 转角算出），
       * 标出来反而会和定点标记打架、也让人以为圆心是个可以抓的对象。
       */
      const anchored = Boolean(circle.rotationAbout)
      const circleCaption = formatSvgMathLabel(circle.label ?? circle.id, labelMathItalic)
      return <g key={circle.id} data-primitive-id={circle.id} data-primitive-type="circle" opacity={opacityFor(circle)} onPointerDown={(event) => beginDrag(event, circle.id)} onClick={(event) => handleObjectClick(event, circle.id)}><circle data-hit-target="true" cx={toX(circle.center.x)} cy={toY(circle.center.y)} r={circle.radius * viewport.scale} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" />{!anchored && <circle data-shape-centre={circle.id} cx={toX(circle.center.x)} cy={toY(circle.center.y)} r="2" fill="var(--color-drawing-ink)" />}<circle cx={toX(circle.center.x)} cy={toY(circle.center.y)} r={circle.radius * viewport.scale} fill={fillFor(circle)} stroke={strokeFor(circle)} strokeWidth={strokeWidthFor(circle, selectedIds.includes(circle.id))} strokeDasharray={dashFor(circle)} />{!anchored && <text className={mathLabelClass("canvas-math-label", circleCaption.wholeItalic)} x={Math.round(toX(circle.center.x) + circle.radius * viewport.scale + 8)} y={Math.round(toY(circle.center.y))} fill="var(--color-drawing-ink)">{circleCaption.content}</text>}{anchored && <text className={mathLabelClass("canvas-math-label", circleCaption.wholeItalic)} x={Math.round(toX(circle.center.x) + circle.radius * viewport.scale + 8)} y={Math.round(toY(circle.center.y))} fill="#2f6f4f">{circleCaption.content}</text>}{renderHandles(circle)}</g>
    })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "arc" }> => primitive.type === "arc" && primitive.visible !== false).map((arc) => { const path = `M ${toX(arc.center.x + arc.radius * Math.cos(arc.startAngle))} ${toY(arc.center.y + arc.radius * Math.sin(arc.startAngle))} A ${arc.radius * viewport.scale} ${arc.radius * viewport.scale} 0 ${Math.abs(arc.endAngle - arc.startAngle) > Math.PI ? 1 : 0} ${arc.endAngle >= arc.startAngle ? 0 : 1} ${toX(arc.center.x + arc.radius * Math.cos(arc.endAngle))} ${toY(arc.center.y + arc.radius * Math.sin(arc.endAngle))}`; return <g key={arc.id} data-primitive-id={arc.id} data-primitive-type="arc" opacity={opacityFor(arc)} onPointerDown={(event) => beginDrag(event, arc.id)} onClick={(event) => handleObjectClick(event, arc.id)}><path data-hit-target="true" d={path} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><path d={path} fill="none" stroke={strokeFor(arc)} strokeWidth={strokeWidthFor(arc, selectedIds.includes(arc.id))} strokeDasharray={dashFor(arc)} />{renderHandles(arc)}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "point" }> => primitive.type === "point" && primitive.visible !== false).map((point) => {
      const position = labelPosition(`point:${point.id}`, { x: toX(point.x) + 10, y: toY(point.y) + 4 })
      const formattedPointLabel = point.label !== undefined && point.label.length > 0 ? formatSvgMathLabel(point.label, labelMathItalic) : null
      return <g key={point.id} data-primitive-id={point.id} data-primitive-type="point" opacity={opacityFor(point)} onPointerDown={(event) => beginDrag(event, point.id)} onClick={(event) => handleObjectClick(event, point.id)}><circle data-hit-target="true" cx={toX(point.x)} cy={toY(point.y)} r="12" fill="transparent" pointerEvents="all" /><circle cx={toX(point.x)} cy={toY(point.y)} r={POINT_MARKER_RADIUS} fill={fillFor(point)} stroke={strokeFor(point)} strokeWidth={strokeWidthFor(point, selectedIds.includes(point.id))} strokeDasharray={dashFor(point)} />{formattedPointLabel && <text className={mathLabelClass("canvas-math-label", formattedPointLabel.wholeItalic)} x={Math.round(position.x)} y={Math.round(position.y)} fill="var(--color-drawing-ink)">{formattedPointLabel.content}</text>}</g>
    })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "intersection" | "lineCircleIntersection" | "circleIntersection" | "curveIntersection" }> => ["intersection", "lineCircleIntersection", "circleIntersection", "curveIntersection"].includes(primitive.type) && primitive.visible !== false).map((primitive) => { const selected = selectedIds.includes(primitive.id); const info = selected ? formatSvgMathLabel(`${primitive.label ?? "交点 P"} (${primitive.x.toFixed(2)}, ${primitive.y.toFixed(2)})`, labelMathItalic) : null; return <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type={primitive.type} opacity={opacityFor(primitive)} onClick={(event) => handleObjectClick(event, primitive.id)}><circle data-hit-target="true" cx={toX(primitive.x)} cy={toY(primitive.y)} r="14" fill="transparent" pointerEvents="all" /><circle cx={toX(primitive.x)} cy={toY(primitive.y)} r={selected ? 3.5 : 2.5} fill={fillFor(primitive)} stroke={strokeFor(primitive)} strokeWidth={strokeWidthFor(primitive, selected)} strokeDasharray={dashFor(primitive)} />{info && <text className={mathLabelClass("canvas-math-label canvas-math-label-sm", info.wholeItalic)} data-intersection-info="true" x={Math.round(toX(primitive.x) + 9)} y={Math.round(toY(primitive.y) - 9)} fill="var(--color-drawing-ink)">{info.content}</text>}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "intersectionSet" }> => primitive.type === "intersectionSet" && primitive.visible !== false).map((primitive) => { const selected = selectedIds.includes(primitive.id); return <g key={primitive.id} data-primitive-id={primitive.id} data-primitive-type="intersectionSet" opacity={opacityFor(primitive)} onClick={(event) => handleObjectClick(event, primitive.id)}>{primitive.points.map((point, index) => { const info = selected ? formatSvgMathLabel(`${primitive.label ?? "交点集合"} ${index + 1} (${point.x.toFixed(2)}, ${point.y.toFixed(2)})`, labelMathItalic) : null; return <g key={`${primitive.id}-point-${index}`}><circle data-hit-target="true" cx={toX(point.x)} cy={toY(point.y)} r="14" fill="transparent" pointerEvents="all" /><circle cx={toX(point.x)} cy={toY(point.y)} r={selected ? 3.5 : 2.5} fill={fillFor(primitive)} stroke={strokeFor(primitive)} strokeWidth={strokeWidthFor(primitive, selected)} strokeDasharray={dashFor(primitive)} />{info && <text className={mathLabelClass("canvas-math-label canvas-math-label-sm", info.wholeItalic)} data-intersection-info="true" x={Math.round(toX(point.x) + 9)} y={Math.round(toY(point.y) - 9)} fill="var(--color-drawing-ink)">{info.content}</text>}</g> })}</g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "parabola" | "ellipse" | "hyperbola" }> => selectedIds.includes(primitive.id) && ["parabola", "ellipse", "hyperbola"].includes(primitive.type) && primitive.visible !== false).map((primitive) => <g key={`${primitive.id}-features`} data-feature-marker="true">{conicFeatures(primitive).map((feature) => { const formattedFeature = formatSvgMathLabel(feature.label, labelMathItalic); return <g key={`${primitive.id}-${feature.label}`}><circle cx={toX(feature.point.x)} cy={toY(feature.point.y)} r="3.5" fill="#ffffff" stroke="#f04f5f" strokeWidth="1.5" /><text className={mathLabelClass("canvas-math-label", formattedFeature.wholeItalic)} x={Math.round(toX(feature.point.x) + 9)} y={Math.round(toY(feature.point.y) - 9)} fill="#f04f5f">{formattedFeature.content}</text></g> })}</g>)}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "connection" }> => primitive.type === "connection" && primitive.kind !== "parabola" && primitive.visible !== false).map((connection) => { const endpoints = connectionEndpoints(connection); if (!endpoints) return null; const hit = insetSegment(endpoints, connectionHitInset(viewport.scale)); return <g key={connection.id} data-primitive-id={connection.id} data-primitive-type="connection" opacity={opacityFor(connection)} onClick={(event) => handleObjectClick(event, connection.id)}><line data-hit-target="true" x1={toX(hit.start.x)} y1={toY(hit.start.y)} x2={toX(hit.end.x)} y2={toY(hit.end.y)} stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><line x1={toX(endpoints.start.x)} y1={toY(endpoints.start.y)} x2={toX(endpoints.end.x)} y2={toY(endpoints.end.y)} stroke={strokeFor(connection)} strokeWidth={strokeWidthFor(connection, selectedIds.includes(connection.id))} strokeDasharray={dashFor(connection)} /></g> })}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "connection" }> => primitive.type === "connection" && primitive.kind === "parabola" && primitive.visible !== false).map((connection) => { const endpoints = connectionEndpoints(connection); const control = connectionControl(connection); if (!endpoints || !control) return null; const path = `M ${toX(endpoints.start.x)} ${toY(endpoints.start.y)} Q ${toX(control.x)} ${toY(control.y)} ${toX(endpoints.end.x)} ${toY(endpoints.end.y)}`; return <g key={connection.id} data-primitive-id={connection.id} data-primitive-type="connection" data-connection-kind="parabola" opacity={opacityFor(connection)} onClick={(event) => handleObjectClick(event, connection.id)}><path data-hit-target="true" d={path} fill="none" stroke="transparent" strokeWidth="18" pointerEvents="stroke" /><path d={path} fill="none" stroke={strokeFor(connection)} strokeWidth={strokeWidthFor(connection, selectedIds.includes(connection.id))} strokeDasharray={dashFor(connection)} /></g> })}
    {/* 轨迹画在点**之前**：动点永远落在自己的轨迹上，轨迹若压在点的命中区之上，点就再也拖不动了。 */}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "locus" }> => primitive.type === "locus" && primitive.visible !== false).map((locus) => <g key={locus.id} data-primitive-id={locus.id} data-primitive-type="locus" opacity={opacityFor(locus)} onClick={(event) => handleObjectClick(event, locus.id)}>{locusSegments(locus).map((points, index) => <polyline key={`${locus.id}-${index}`} points={pointsAttribute(points, viewport)} fill="none" stroke={strokeFor(locus)} strokeWidth={strokeWidthFor(locus, selectedIds.includes(locus.id))} strokeDasharray={dashFor(locus)} />)}</g>)}
    {renderAnnotations()}
    {/**
      * **拖动中的临时轨迹**（Reactive DAG 切片 Task 4 / 规格 §4.4）。
      *
      * 点来自图的求值结果（参数 → 约束 evaluator → 坐标），存在内存缓冲里；
      * 它**不是**文档对象：不写 `.mgeo`、不压历史、抬手即消失。用户抬手后若要保留，
      * 那是另一条显式命令（把缓冲区写成持久化 Locus），不会自己发生。
      */}
    {dragState && transientTraceRef.current.points.length > 1 && <g data-transient-trace="true" pointerEvents="none">{transientTraceRef.current.points.map((point, index, points) => {
      if (index === 0) return null
      const previous = points[index - 1]
      return <line key={`trace-${index}`} x1={toX(previous.x)} y1={toY(previous.y)} x2={toX(point.x)} y2={toY(point.y)} stroke="var(--color-warning)" strokeWidth="1.5" strokeDasharray="2 3" opacity="0.85" />
    })}</g>}
    {activeCurveSnap && <g className="curve-snap-indicator" data-curve-snap-indicator="true" pointerEvents="none">
      <circle data-curve-snap-ring="true" cx={toX(activeCurveSnap.point.x)} cy={toY(activeCurveSnap.point.y)} r="8" fill="none" stroke="#2563eb" strokeWidth="2" strokeDasharray="3 3" />
      <circle cx={toX(activeCurveSnap.point.x)} cy={toY(activeCurveSnap.point.y)} r="3.5" fill="#2563eb" />
      <text className="canvas-math-label canvas-math-label-sm" data-snap-badge="true" x={Math.round(toX(activeCurveSnap.point.x) + 10)} y={Math.round(toY(activeCurveSnap.point.y) - 10)} fill="#2563eb">
        {`贴轨「${activeCurveSnap.path.label ?? activeCurveSnap.path.id}」`}
      </text>
    </g>}
    {/* 定点标记：告诉用户"曲线正绕哪个点转"，它本身不接指针事件。 */}
    {renderRotationAnchors()}
    {/* 交点预览画在曲线之上、但在**点之下**：预览的命中圆同样是 14px，若画在最后会把点抢走。 */}
    {renderIntersectionPreviews()}
    {/**
       * 点的命中区在**最上面再画一遍**（透明，只接指针事件）。
       *
       * 用户反馈："把动点放在轨道上，动点又和另一个定点连了线，那我移动轨道会带着设置好的定点一起移动"。
       * 取证（Playwright 读 `elementFromPoint`）发现真正的问题是：连线与轨迹都画在点**之后**，
       * 而连线那根可见线正好从两端点穿过（轨迹更是必然穿过动点自己），于是"点正中心"的那一下
       * 指针按下落在它们身上——它们是派生对象、`getDragHandle` 返回 null，拖动根本不成立，
       * 还会退化成框选：点看起来"抓不住"，连带定点也拖不动。
       *
       * 与其把整层绘制顺序倒过来（连线 / 轨迹 / 交点预览自身仍要能被点选），
       * 不如把点的命中区补在最上面：点始终赢，派生曲线与预览中段照旧可选。
       */}
    {displayPrimitives.filter((primitive): primitive is Extract<PrimitiveSpec, { type: "point" }> => primitive.type === "point" && primitive.visible !== false).map((point) => <circle key={`${point.id}-hit-top`} data-primitive-id={point.id} data-primitive-type="point" data-point-hit="top" data-hit-target="true" cx={toX(point.x)} cy={toY(point.y)} r="12" fill="transparent" pointerEvents="all" onPointerDown={(event) => beginDrag(event, point.id)} onClick={(event) => handleObjectClick(event, point.id)} />)}
    {/**
      * **橡皮筋预览层**：第一下点完之后，线 / 射线 / 直线 / 圆 / 圆弧 / 折线随指针实时拉伸，
      * 并带长度 / 半径读数；靠近已有点时出现吸附环。整层 `pointerEvents="none"`，不抢任何点击。
      */}
    {creationMode && (creationShapes.length > 0 || snapTarget) && <g className="creation-preview-layer" data-creation-preview={creationStep?.mode ?? creationMode} pointerEvents="none">
      {creationShapes.map((shape, index) => {
        switch (shape.kind) {
          case "segment": return <line key={index} className="creation-preview-stroke" x1={toX(shape.a.x)} y1={toY(shape.a.y)} x2={toX(shape.b.x)} y2={toY(shape.b.y)} />
          case "circle": return <circle key={index} className="creation-preview-stroke" cx={toX(shape.center.x)} cy={toY(shape.center.y)} r={shape.radius * viewport.scale} fill="none" />
          case "polyline": return <polyline key={index} className="creation-preview-stroke" points={pointsAttribute(shape.points, viewport)} fill="none" />
          case "arc": {
            const d = `M ${toX(shape.center.x + shape.radius * Math.cos(shape.startAngle))} ${toY(shape.center.y + shape.radius * Math.sin(shape.startAngle))} A ${shape.radius * viewport.scale} ${shape.radius * viewport.scale} 0 ${Math.abs(shape.endAngle - shape.startAngle) > Math.PI ? 1 : 0} ${shape.endAngle >= shape.startAngle ? 0 : 1} ${toX(shape.center.x + shape.radius * Math.cos(shape.endAngle))} ${toY(shape.center.y + shape.radius * Math.sin(shape.endAngle))}`
            return <path key={index} className="creation-preview-stroke" d={d} fill="none" />
          }
          case "anchor": return <circle key={index} className="creation-preview-anchor" cx={toX(shape.point.x)} cy={toY(shape.point.y)} r="3.5" />
          case "label": return <text key={index} className="creation-preview-label" x={Math.round(toX(shape.at.x) + 8)} y={Math.round(toY(shape.at.y) - 8)}>{shape.text}</text>
        }
      })}
      {snapTarget && <circle data-snap-indicator="true" className="creation-snap-ring" cx={toX(snapTarget.x)} cy={toY(snapTarget.y)} r="7" fill="none" />}
    </g>}
    {selectionRect && <rect className="selection-rect" data-selection-mode={selectionRect.mode} x={selectionRect.x} y={selectionRect.y} width={selectionRect.width} height={selectionRect.height} />}
    {/**
      * 测量数字**常驻画布**（最上层，压在图形之上）：不需要选中任何对象就能看到有效测量的数值。
      *
      * 用户口径："我希望数学测量的结果能在图中浮现一个数字，而不是非要去看右侧属性栏。"
      * 文本与右侧属性栏是**同一份**（`planarMeasurementVisuals.planarMeasurementText`），
      * 位置按度量类型算（中点 / 垂足中点 / 角平分线 / 形心），算不出位置就不画。
      * 这一层 `pointer-events: none`（见 CSS），所以拾取行为一字不变。
      */}
    {measurementLabels.map((label) => <text key={label.id} className="planar-measurement-label" data-measurement-label={label.id} data-selected={label.selected ? "true" : "false"} x={Math.round(toX(label.position.x))} y={Math.round(toY(label.position.y))} textAnchor="middle">{label.text}</text>)}
    {ghostPrimitives.length > 0 && <g className="canvas-ghost-group" data-ghost-draft="true" pointerEvents="none" opacity={0.65}>
      {ghostPrimitives.map((primitive) => {
        if (primitive.type === "point") {
          const ghostLabel = primitive.label ? formatSvgMathLabel(primitive.label, labelMathItalic) : null
          return <g key={`ghost-${primitive.id}`} data-ghost-primitive="point">
            <circle cx={toX(primitive.x)} cy={toY(primitive.y)} r="5" fill="#3d5a80" stroke="#ffffff" strokeWidth="1.5" strokeDasharray="2 2" />
            {ghostLabel && <text className={mathLabelClass("canvas-math-label", ghostLabel.wholeItalic)} x={Math.round(toX(primitive.x) + 7)} y={Math.round(toY(primitive.y) - 7)} fill="#3d5a80">{ghostLabel.content}</text>}
          </g>
        }
        if (primitive.type === "segment") {
          return <line key={`ghost-${primitive.id}`} data-ghost-primitive="segment" x1={toX(primitive.a.x)} y1={toY(primitive.a.y)} x2={toX(primitive.b.x)} y2={toY(primitive.b.y)} stroke="#3d5a80" strokeWidth="2" strokeDasharray="5 4" />
        }
        if (primitive.type === "line") {
          const visible = viewportLine(primitive)
          return <line key={`ghost-${primitive.id}`} data-ghost-primitive="line" x1={toX(visible.a.x)} y1={toY(visible.a.y)} x2={toX(visible.b.x)} y2={toY(visible.b.y)} stroke="#3d5a80" strokeWidth="2" strokeDasharray="5 4" />
        }
        if (primitive.type === "ray") {
          const visible = rayToViewport(primitive, worldBounds)
          return <line key={`ghost-${primitive.id}`} data-ghost-primitive="ray" x1={toX(visible.a.x)} y1={toY(visible.a.y)} x2={toX(visible.b.x)} y2={toY(visible.b.y)} stroke="#3d5a80" strokeWidth="2" strokeDasharray="5 4" />
        }
        if (primitive.type === "circle") {
          return <circle key={`ghost-${primitive.id}`} data-ghost-primitive="circle" cx={toX(primitive.center.x)} cy={toY(primitive.center.y)} r={primitive.radius * viewport.scale} fill="rgba(61,90,128,0.12)" stroke="#3d5a80" strokeWidth="2" strokeDasharray="5 4" />
        }
        if (primitive.type === "polyline") {
          return <polyline key={`ghost-${primitive.id}`} data-ghost-primitive="polyline" points={pointsAttribute(primitive.points, viewport)} fill="rgba(61,90,128,0.12)" stroke="#3d5a80" strokeWidth="2" strokeDasharray="5 4" />
        }
        return null
      })}
    </g>}
  </svg></div></main>
}
