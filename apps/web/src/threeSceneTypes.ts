/**
 * Three.js 3D 场景共享类型定义（叶子模块）：集中导出场景控制器、交互状态与渲染句柄接口，消除 threeScene 相关子模块之间的循环依赖。
 */
import type { Dispatch, RefObject, SetStateAction } from "react"
import type * as THREE from "three"
import type { reactive, Host3, Host3Parameter } from "@draw/geometry-kernel"
import type { SpatialPickResult, WorkPlane } from "./spatialPick"
import type { SpatialCreationSession } from "./spatialCreationSession"
import type { CameraState } from "./threeCamera"
import type { RotationDragState } from "./threeDrag"
import type { ThreeSceneViewProps } from "./threeScene"

/** Pointer bookkeeping for one press; lives at component scope so a scene rebuild cannot end a drag. */
export interface PointerState {
  pointerId: number
  x: number
  y: number
  lastX: number
  lastY: number
  button: number
  moved: boolean
}

/** 一次自由拖动会话（拖动期间只预览，抬手时提交唯一一次操作以保持一步撤销）。 */
export interface DragSessionState {
  targetId: string
  family: Set<string>
  anchor: THREE.Vector3
  origin: THREE.Vector3
  /** 这次拖动的世界位移（截面时已投影到法向）。 */
  total: THREE.Vector3
  /** 已经画进场景的那一段，用来算增量，避免重复叠加。 */
  visualApplied: THREE.Vector3
  applied: boolean
  /** 拖动截面时：把屏幕位移投影到该法向上，得到剖切面要走的世界距离。 */
  slideNormal?: THREE.Vector3
  /** 直抓点会话：指针真正移动前不改几何，原地抬手按普通点击处理。 */
  direct?: boolean
  /** 拖动绑定点时的宿主约束、下游对象与最新宿主参数。 */
  hostConstraint?: Host3
  hostDependents?: string[]
  hostParameter?: Host3Parameter
  /** 绑定点局部 Reactive DAG（宿主 → 参数 → 点约束节点）。 */
  reactiveHost?: { graph: reactive.ReactiveGraph; pointId: string; parameterIds: readonly [string, string, string] }
  orbitGrabOffset?: { x: number; y: number }
  /** 拖动旋转环会话。 */
  rotation?: { state: RotationDragState; family: Set<string> }
  /** 拖动半径手柄（缩放轨道圆）会话。 */
  scale?: { id: string; original: number; current: number }
}

export interface ThreeSceneRuntime {
  syncContent: () => void
  pickContextTarget: (clientX: number, clientY: number, keepSubElement: boolean) => string | null
  resolveCreationAnchorAt: (clientX: number, clientY: number, workPlane: WorkPlane) => SpatialPickResult
  previewCreationAt: (clientX: number, clientY: number, workPlane: WorkPlane) => SpatialPickResult
  syncCreationPreview: () => void
  clearCreationPreview: () => void
}

export interface ThreeSceneEffectDeps {
  containerRef: RefObject<HTMLDivElement | null>
  renderTargetRef: RefObject<HTMLDivElement | null>
  measurementOverlayRef: RefObject<HTMLDivElement | null>
  pointLabelOverlayRef: RefObject<HTMLDivElement | null>
  cameraStateRef: RefObject<CameraState>
  resetCameraRef: RefObject<() => void>
  fitCameraRef: RefObject<() => void>
  fittedDocumentRef: RefObject<string | null>
  panModeRef: RefObject<boolean>
  dragModeRef: RefObject<boolean>
  pointerStateRef: RefObject<PointerState | null>
  dragSessionRef: RefObject<DragSessionState | null>
  selectedIdsRef: RefObject<string[]>
  dragEndRef: RefObject<ThreeSceneViewProps["onDragEnd"]>
  previewHoverKeyRef: RefObject<string | null>
  moveSectionRef: RefObject<ThreeSceneViewProps["onMoveSection"]>
  hostDragEndRef: RefObject<ThreeSceneViewProps["onHostDragEnd"]>
  rotateEndRef: RefObject<ThreeSceneViewProps["onRotateEnd"]>
  trackRadiusEndRef: RefObject<ThreeSceneViewProps["onTrackRadiusEnd"]>
  rotationHandleRef: RefObject<{ id: string; center: THREE.Vector3; radius: number; group: THREE.Group } | null>
  trackRadiusHandleRef: RefObject<{ id: string; radius: number; group: THREE.Group; point: THREE.Vector3 } | null>
  circleRadiusPreviewRef: RefObject<{ id: string; radius: number } | null>
  pickSectionFaceRef: RefObject<ThreeSceneViewProps["onPickSectionFace"]>
  documentRef: RefObject<ThreeSceneViewProps["document"]>
  resumeDragVisualRef: RefObject<() => void>
  setCurveToleranceBucket: Dispatch<SetStateAction<number | null>>
  curveToleranceBucketRef: RefObject<number>
  setFacePickMode: Dispatch<SetStateAction<boolean>>
  facePickModeRef: RefObject<boolean>
  setWebglAvailable: Dispatch<SetStateAction<boolean>>
  previewHoverRef: RefObject<ThreeSceneViewProps["onPreviewHover"]>
  previewsRef: RefObject<NonNullable<ThreeSceneViewProps["previews"]>>
  onSelectRef: RefObject<ThreeSceneViewProps["onSelect"]>
  previewClickRef: RefObject<ThreeSceneViewProps["onPreviewClick"]>
  displayFlagsRef: RefObject<{ showHiddenEdges: boolean; showNormals: boolean; transparentFaces: boolean; showRotationHandles: boolean; unfoldProgress: number }>
  runtimeRef: RefObject<ThreeSceneRuntime | null>
  creationSessionRef: RefObject<SpatialCreationSession | null>
  contentKeyRef: RefObject<string | null>
  sceneBuildsRef: RefObject<number>
  sceneSyncsRef: RefObject<number>
  autoFitRef: RefObject<boolean>
  cameraFitRef: RefObject<number>
  fitWithoutTouchRef: RefObject<() => void>
}
