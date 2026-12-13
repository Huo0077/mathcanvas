import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"

import { decodeMgeo, type DrawingSheetSpec, type PrimitiveSpec, type Vector3, type Workspace } from "@draw/dsl"
import { commitPatch, commitTransaction, cascadeDeletionClosure } from "@draw/scene-graph"
import { ContextMenu, type ContextMenuPosition, type ContextMenuTargetPrimitive } from "./components/ContextMenu"
import { InspectorResizeHandle } from "./components/InspectorResizeHandle"
import { loadInspectorWidth, saveInspectorWidth } from "./persistence/inspectorWidth"
import { InlineRenameInput } from "./components/InlineRenameInput"
import type { DomainOperation } from "@draw/scene-graph"

import { AlgebraView } from "./components/AlgebraView"
import { AppChrome } from "./components/AppChrome"
import { AppErrorBoundary } from "./components/AppErrorBoundary"
import { DocumentTreePanel } from "./components/DocumentTreePanel"
import { DrawingTree } from "./components/DrawingTree"
import type { DrawingViewPatch } from "./components/DrawingViewport"
import type { ProjectionSource } from "./components/EngineeringDrawingView"
import type { InspectorSource } from "./components/EngineeringInspector"
import type { CadMode } from "./components/EngineeringWorkbench"
import type { InspectorTab } from "./components/InspectorTabs"
import { GraphicsView } from "./components/GraphicsView"
import { GuidanceHint } from "./components/GuidanceHint"
import { WorkspaceLoadingFallback } from "./components/WorkspaceLoadingFallback"
import { IMAGE_READER_UI_ENABLED } from "./featureFlags"
import { guidanceFor } from "./guidance"
import { LayerTree } from "./components/LayerTree"
import { PropertiesBar, type PropertiesBarProps } from "./components/PropertiesBar"
import { buildTeachingSolid } from "./spatialSolidCommands"
import { DEFAULT_SOLID_WIZARD_DRAFT, solidWizardInput, type SolidWizardDraft } from "./spatialSolidWizardModel"
import { createRibbonGroups } from "./ribbonCommands"
import { useKeyboardShortcuts } from "./useKeyboardShortcuts"
import { createCommandDispatch } from "./commandDispatch"
import { advanceSpatialCreation, finishSpatialCreation, removeLastSpatialAnchor, type SpatialAnchor, type SpatialCreationSession, type SpatialTool } from "./spatialCreationSession"
import { commitSpatialCreation } from "./spatialCreationCommands"
import { PaperTexture } from "./components/PaperTexture"
import { PointerCoordinateReadout } from "./components/PointerCoordinateReadout"
import { ModuleRail } from "./components/ModuleRail"
import { setPointerCoordinate } from "./pointerCoordinateStore"
import { WorkspaceHeader } from "./components/WorkspaceHeader"
import { useActiveGhostDraft } from "./agent/useActiveGhostDraft"
import { isTextEditingTarget } from "./documentIds"
import { readDesktopRuntime, type DesktopRuntimeInfo } from "./services/desktopRuntime"
import {
  confirmAgentDraft,
  discardAgentDraft,
  retryAgentPromptViaBridge,
  runAgentPromptViaBridge,
  stopAgentRun
} from "./agent/agentBridge"
import { setDocumentGenerationReader, useAgentStore } from "./agentStore"
import { useAgentDocumentBinding } from "./useAgentDocumentBinding"
import { useDraftPersistence } from "./useDraftPersistence"
import { DEFAULT_APP_MODULE, type AppModuleId } from "./shellModules"
import { resolveIntersectionPreview } from "./intersectionPreview3d"
import { loadViewPreference3d, saveViewPreference3d } from "./persistence/draftStorage"
import type { ThreeViewOptionKey, ThreeViewOptionsState } from "./threeViewOptions"
import { resolveGeometryEdit, type GeometryEditRequest } from "./draftEditing"
import { createFileExports } from "./persistence/fileExports"
import { selectExportableDrawings } from "./persistence/exportableDrawings"
import { defaultDraftView, drawingViewLabels, resolveProjectedDrawing } from "./projectionVisuals"
import { resolveProjectionSource, resolveProjectionSourceEntity } from "./projectionSource"
import { migrateLegacySolids } from "./solidTemplates"
import { pointHostOptions } from "./pointHostOptions"
import { type SceneControlMode } from "./statusPrompts"
import { computeIntersectionPreviews3d, type IntersectionPreview3dCache } from "./intersectionPreviews3d"
import { toScenePreview, toSectionScenePreview, toSelectionLineScenePreview } from "./threeScenePreview"
import { useSceneStore } from "./store"
/**
 * **3D 拖动抬手的提交决策**（N3 的 `constrainedDrag`）在 `./constrainedDrag3`：它是**纯函数**，
 * 判据全在内核，所以能脱离整棵 App 单独测。开关来自 `./agent/featureFlags` 的那一份。
 */
import { planConstrainedDrag3 } from "./constrainedDrag3"
import { hostPointDragOperations } from "./hostPointDrag"
import { agentNextPhaseFlags } from "./agent/featureFlags"
/**
 * id 与自动标签的分配、以及键盘判据（Esc / 撤销快捷键 / 焦点是否在输入框）都在
 * `./documentIds`：它们是**纯函数**，此前是这里的模块级函数，`useSceneStore` 只被当作类型用，
 * 于是既进不了别的模块、也没法单独测。见那个文件的头注释。
 */
import { nextPrimitiveId } from "./documentIds"
/**
 * "把选中的东西变成一个新图元"那一族命令（默认圆锥曲线 / 函数、函数分析、两类切线、
 * 以点为圆心作圆、四类模板与正四面体）在 `./creationCommands`：依赖只有
 * "文档 + apply + 三个 setter"。
 */
import { createCreationCommands } from "./creationCommands"
/**
 * 立体几何的"截面与宿主绑定"那一族（建截面 / 转朝向 / 把截面物化 / 空间点绑到宿主 /
 * 改宿主参数）在 `./solidCommands`；`solidTypes` 也随之搬过去（两处都在用，只准有一份定义）。
 */
import { createSolidCommands } from "./solidCommands"
import { deriveAppViewState } from "./appViewState"
/**
 * 标注 / 参数 / 测量那三条"记录"命令（加一条、删一条）在 `./recordCommands`：
 * 它们都不是几何，而是挂在图元或文档上的记录，几何一律由 `applyOperation` 重算。
 */
import { createRecordCommands } from "./recordCommands"
/**
 * 文档**结构**编辑那一族（批量删除选中对象、图层的增删）在 `./structureCommands`：
 * 删除走"校验先行 + 整批一步撤销"，图层是文档的骨架而不是几何。
 */
import { createStructureCommands } from "./structureCommands"
/**
 * "动圆"与"绕定点旋转"两条命令在 `./anchorRotationCommands`：同一个几何（曲线始终过那个定点），
 * 两个入口。它们的工厂调用点在 `rotationAnchor` 之后 —— 那是它们的入参。
 */
import { createAnchorRotationCommands } from "./anchorRotationCommands"
/**
 * 三维工具的创建命令（空间点 / 直线 / 平面 / 面 / 圆轨道）在 `./point3ToolCommands`：
 * 入参里那几个 `canCreateXxx` 与按钮的禁用判据同源，不在模块里重判一遍。
 */
import { createPoint3ToolCommands } from "./point3ToolCommands"
/**
 * "点预览就建图元"那两条命令在 `./previewCommands`（3D 预览 → 交面 / 交点 / 交线 / 截面，
 * 平面预览 → 交点）。预览里的"截面"复用 `addSection`，不在预览这条路上另写一份。
 */
import { createPreviewCommands } from "./previewCommands"
/**
 * 选择与批量操作（点选 / 框选 / 锁定 / 分组 / 对齐）在 `./selectionCommands`：
 * "全选了没有""选中的是不是都锁着"这类判据与界面显示同源，不在模块里重判一遍。
 */
import { createSelectionCommands } from "./selectionCommands"
/**
 * 2D 绘图的创建流程（开始创建 → 画布点击 → 折线双击收尾）在 `./draftingCommands`：
 * `CreationMode` / `CreationStep` 两个类型也随之搬过去（只准有一份定义）。
 */
import { createPointBindingOperations } from "./curveBinding"
import { createDraftingCommands, type CreationMode, type CreationStep } from "./draftingCommands"
/**
 * 状态栏那句话的推导（创建步骤 > 显示开关 > 交线预览 > 默认提示）在 `./canvasStatusPrompt`：
 * 解析器留在 `./statusPrompts`（只认结构化输入），这一层负责把画布现在的样子折算成它的入参。
 */
import { deriveCanvasStatusPrompt } from "./canvasStatusPrompt"

const engineeringDrawingViews = ["front", "top", "left", "axonometric"] as const

// 非首屏 6 大独立工作区与重型弹窗按需懒加载：默认打开 2D 平面几何时不解析 Three.js、高数、金融、数电、CAD 与设置模块。
const ThreeSceneView = lazy(() => import("./threeScene").then((m) => ({ default: m.ThreeSceneView })))
const CalculusWorkbench = lazy(() => import("./components/calculus/CalculusWorkbench").then((m) => ({ default: m.CalculusWorkbench })))
const DigitalLogicWorkbench = lazy(() => import("./components/digital/DigitalLogicWorkbench").then((m) => ({ default: m.DigitalLogicWorkbench })))
const FinanceWorkbench = lazy(() => import("./components/finance/FinanceWorkbench").then((m) => ({ default: m.FinanceWorkbench })))
const CadWorkbenchContainer = lazy(() => import("./components/CadWorkbenchContainer").then((m) => ({ default: m.CadWorkbenchContainer })))
const SettingsWorkspace = lazy(() => import("./components/settings/SettingsWorkspace").then((m) => ({ default: m.SettingsWorkspace })))
const ProjectPackagePanel = lazy(() => import("./components/ProjectPackagePanel").then((m) => ({ default: m.ProjectPackagePanel })))
const SpatialSolidWizard = lazy(() => import("./components/SpatialSolidWizard").then((m) => ({ default: m.SpatialSolidWizard })))
const AgentWorkspace = lazy(() => import("./components/agent/AgentWorkspace").then((m) => ({ default: m.AgentWorkspace })))
const CopilotDrawer = lazy(() => import("./components/agent/CopilotDrawer").then((m) => ({ default: m.CopilotDrawer })))

// 确保在 Agent 引擎懒加载之前，会话 store 也能随时读取最新文档代数。
setDocumentGenerationReader(() => useSceneStore.getState().document.revision)

/**
 * 新建"动圆"的默认半径（世界单位）。与画布默认取景相称：够大能看清，又不至于一出来就超出视野。
 */

/**
 * 新建**空间圆轨道**的默认半径（世界单位）。只选了一个点时用它：与默认取景相称，
 * 用户随后可以在属性栏改成想要的圈。
 */

/**
 * "以点为圆心作圆"的默认半径。比动圆小一点：它是一个真正的圆（要标圆心），
 * 摆在点的正右侧一个半径处，视觉上不会一出来就压住旁边的图形。
 */

export function App() {
  const document = useSceneStore((state) => state.document)
  /**
   * **会话绑定跟着当前文档走**（对话切片 Fix round 1 / C1；规格 §5.1）。
   *
   * 一个会话绑定一个 project/document/workspace，而这个应用里换工作区就是换文档 ——
   * 少了这一步，所有会话都写在占位绑定上，而在立体几何里确认的事实会被注入平面几何那一轮。
   * 有未结束的一轮时它会**推迟**（Agent 自己切工作区时不能让草稿面板被换走），见那个 hook。
   */
  useAgentDocumentBinding(document)
  const apply = useSceneStore((state) => state.apply)
  // 整批提交（Task 0.4）：批量删除走它，整批只占一步撤销。
  const applyBatch = useSceneStore((state) => state.applyBatch)
  const undo = useSceneStore((state) => state.undo)
  const redo = useSceneStore((state) => state.redo)
  const switchWorkspace = useSceneStore((state) => state.switchWorkspace)
  const replace = useSceneStore((state) => state.replace)
  const operationError = useSceneStore((state) => state.error)
  const treeTab = useSceneStore((state) => state.treeTab)
  const workspaceDocuments = useSceneStore((state) => state.workspaceDocuments)
  const expandedIds = useSceneStore((state) => state.expandedIds)
  const filterQuery = useSceneStore((state) => state.filterQuery)
  const setTreeTab = useSceneStore((state) => state.setTreeTab)
  const toggleExpanded = useSceneStore((state) => state.toggleExpanded)
  const setExpandedIds = useSceneStore((state) => state.setExpandedIds)
  const setFilterQuery = useSceneStore((state) => state.setFilterQuery)
  const canUndo = useSceneStore((state) => state.history.length > 0)
  const canRedo = useSceneStore((state) => state.future.length > 0)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  /**
   * 启动恢复与自动保存都在 `./useDraftPersistence`（两个 effect + 它们之间的时序守卫）。
   * 这里只留一行调用与"换一世"那个入口 —— 那段时序的证据与口径随代码一起搬过去了。
   *
   * 调用点**排在 `load` 之前**：`load` 里要用它的 `reset`，"用到"发生在用户操作时，
   * 但把调用点放在前面才不必依赖"这个函数一定不会在渲染期被调到"。
   */
  const { reset: resetPersistence, recovery: draftRecovery } = useDraftPersistence({ document, replace, switchWorkspace, setFileError })
  /**
   * 项目包面板是否打开（Task 1.6 Step 4/5 的界面入口）。
   *
   * 它是**按需渲染**的：面板一打开就会去问 IPC（读 head），而"没打开却一直在问"
   * 会在浏览器里刷出一串没人看的失败。
   */
  const [packagePanelOpen, setPackagePanelOpen] = useState(false)
  /**
   * 左下角的一次性操作指引：只在点击功能键时写入，由用户关闭、Esc、切换工作区或「创建动作完成」
   * 清空，所以它不会变成一块常驻的说明面板。
   */
  const [guidance, setGuidance] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [mobileDock, setMobileDock] = useState<"objects" | "properties" | null>(null)
  const [creationStep, setCreationStep] = useState<CreationStep | null>(null)
  const [spatialSession, setSpatialSession] = useState<SpatialCreationSession | null>(null)
  const [solidWizardOpen, setSolidWizardOpen] = useState(false)
  const [solidWizardDraft, setSolidWizardDraft] = useState<SolidWizardDraft>(() => ({ ...DEFAULT_SOLID_WIZARD_DRAFT, origin: { ...DEFAULT_SOLID_WIZARD_DRAFT.origin } }))
  const spatialSessionRef = useRef<SpatialCreationSession | null>(null)
  const updateSpatialSession = (session: SpatialCreationSession | null) => { spatialSessionRef.current = session; setSpatialSession(session) }
  const wizardFace = document.primitives.find((primitive): primitive is Extract<PrimitiveSpec, { type: "face3" }> => primitive.type === "face3" && selectedIds.includes(primitive.id))
  const wizardConstruction = useMemo(() => {
    if (!solidWizardOpen) return null
    const base = wizardFace?.pointIds.map((id) => document.primitives.find((primitive) => primitive.id === id)).filter((primitive): primitive is Extract<PrimitiveSpec, { type: "point3" }> => primitive?.type === "point3").map((primitive) => primitive.position)
    const input = solidWizardInput(solidWizardDraft, base)
    return "error" in input ? input : buildTeachingSolid(document, input)
  }, [document, solidWizardOpen, solidWizardDraft, wizardFace])
  const wizardError = wizardConstruction && "error" in wizardConstruction ? wizardConstruction.error : null
  const wizardPreviewDocument = useMemo(() => {
    if (!wizardConstruction || "error" in wizardConstruction) return document
    const preview = commitTransaction({ base: document, operations: wizardConstruction.operations })
    return preview.changed ? preview.document : document
  }, [document, wizardConstruction])
  const [cadMode, setCadMode] = useState<CadMode>("projection")
  const [activeCommand, setActiveCommand] = useState<string | null>(null)
  const [leftDockOpen, setLeftDockOpen] = useState(true)
  const [rightDockOpen, setRightDockOpen] = useState(true)
  const [inspectorWidth, setInspectorWidth] = useState(loadInspectorWidth)
  const resizeInspector = (width: number) => {
    setInspectorWidth(width)
    saveInspectorWidth(width)
  }
  const [contextMenuState, setContextMenuState] = useState<{
    position: ContextMenuPosition
    targetId: string | null
  } | null>(null)
  const [renamingState, setRenamingState] = useState<{
    primitiveId: string
    position: { x: number; y: number }
    initialValue: string
  } | null>(null)
  const [showProjectionDiagnostics, setShowProjectionDiagnostics] = useState(false)
  const [activeSheetId, setActiveSheetId] = useState<string | null>(null)
  const [activeViewId, setActiveViewId] = useState<string | null>(null)
  useEffect(() => {
    if (document.workspace !== "conics") setPointerCoordinate(null)
  }, [document.workspace])
  const [layerNotice, setLayerNotice] = useState<string | null>(null)
  const [sceneControl, setSceneControl] = useState<SceneControlMode | null>(null)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("data")
  /**
   * 工程制图的投影来源。工作区文档是独立的，用户在立体几何里建的模型默认不会出现在工程制图里；
   * 这里允许显式切换成投影立体几何文档，而不是让他去猜"为什么四个视图都是空的"。
   */
  const [projectionSource, setProjectionSource] = useState<ProjectionSource>("cad")
  /**
   * 指针当前落在哪一份 3D 预览上（存 **key** 而不是对象本身：文档一变，标签与体积读数要跟着更新，
   * 存对象会让状态栏停在上一次的那份内容上）。
   */
  const [hoveredPreviewKey, setHoveredPreviewKey] = useState<string | null>(null)
  /**
   * 3D 预览 = **自动**枚举出的所有两两交线 / 交面（与平面画布一致：交点一直在那儿，点一下就创建），
   * 外加"单个实体选中时的默认剖切平面截面"这一份既有预览。
   *
   * 求交结果按来源几何签名缓存：拖动一个实体时只有与它相关的那几对重算，其余沿用上一次的结论。
   */
  const previewCacheRef = useRef<IntersectionPreview3dCache | null>(null)
  const previewSweep = useMemo(() => {
    if (document.workspace !== "geometry3d") return null
    const sweep = computeIntersectionPreviews3d(document, { previous: previewCacheRef.current ?? undefined })
    previewCacheRef.current = sweep.cache
    return sweep
  }, [document])
  /**
   * 选择驱动的预览只保留"单个实体 → 默认剖切平面截面"，同时承担"为什么这里没有交线"的解释责任
   *（`insufficient` 的 `reason` 就是状态栏要说的话）。
   */
  const selectionPreview = useMemo(
    () => (document.workspace === "geometry3d" ? resolveIntersectionPreview(document, selectedIds) : null),
    [document, selectedIds]
  )
  const scenePreviews = useMemo(() => {
    const list = (previewSweep?.previews ?? []).map((preview) => toScenePreview(preview, selectedIds))
    const keys = new Set(list.map((item) => item.key))
    /**
     * 自动枚举只覆盖顶层实体；用户选中两个**面 / 平面**时，交线预览回到选择驱动的老路径。
     * 按 key 去重：同一对（两个实体都选中）不会画两遍。
     */
    const selectionLine = toSelectionLineScenePreview(selectionPreview)
    if (selectionLine && !keys.has(selectionLine.key)) list.push(selectionLine)
    const section = toSectionScenePreview(selectionPreview)
    if (section) list.push(section)
    return list
  }, [previewSweep, selectionPreview, selectedIds])
  /**
   * 状态栏要说的是**指针下这一份**：按 key 从当前预览里查，所以文档一变（体积、段数、标签）
   * 读数就是最新的；没有悬停时退回到选择解释（例如"两个平面没有有界交线"）。
   */
  const hoveredPreview = hoveredPreviewKey ? scenePreviews.find((item) => item.key === hoveredPreviewKey) ?? null : null
  const previewStatus = hoveredPreview ?? selectionPreview
  const [copilotOpen, setCopilotOpen] = useState(false)
  const [threeViewOptions, setThreeViewOptions] = useState<ThreeViewOptionsState>(() => {
    const prefs = loadViewPreference3d()
    return {
      transparentFaces: false,
      showHiddenEdges: false,
      showRotationHandles: prefs.showRotationHandles,
      showNormals: false,
      unfolded: false,
      showAngle: false,
      autoFit: prefs.autoFit
    }
  })
  const toggleThreeViewOption = (key: ThreeViewOptionKey) => {
    setThreeViewOptions((current) => {
      const next = { ...current, [key]: !current[key] }
      if (key === "autoFit" || key === "showRotationHandles") {
        saveViewPreference3d({ autoFit: next.autoFit, showRotationHandles: next.showRotationHandles })
      }
      return next
    })
  }
  const activeGhostDraft = useActiveGhostDraft(document)
  /**
   * 顶级模块：A「传统工作区」（画布：CAD / 平面几何 / 立体几何）与 B「Agent 工作区」。
   *
   * 刻意**不持久化**、默认回到 A：用户口径里 A 就是默认界面；把它落到 localStorage 之后，
   * 上一次退出时停在 Agent 区会让刷新后"画布不见了"，排查成本远大于那一次点击。
   * 切模块时把文档草稿、工作区文档原样留着，所以来回切换不会丢任何几何内容。
   */
  const [activeModule, setActiveModule] = useState<AppModuleId>(DEFAULT_APP_MODULE)
  const [openImageReader, setOpenImageReader] = useState(false)
  /**
   * 桌面自述（G1 Task 1.1/1.2）。
   *
   * 在浏览器里读回来的是 `desktop: false` —— 那**不是错误**，而是"这个功能需要桌面版"的
   * 事实依据。模型服务界面据此如实说明，而不是让用户填完才发现存不下。
   * 读不到（IPC 失败）时同样留 `null`，界面会说"没问到"，不会编一份。
   */
  const [desktopInfo, setDesktopInfo] = useState<DesktopRuntimeInfo | null>(null)
  useEffect(() => {
    let alive = true
    void readDesktopRuntime().then((result) => {
      if (alive && result.ok && result.desktop) setDesktopInfo(result.info)
    })
    return () => { alive = false }
  }, [])
  const desktopRuntimeHint = desktopInfo ? undefined : "密钥保存在原生端安全凭据库中，需要桌面版（Windows / Linux）或 Android 应用；当前在浏览器里运行，配置无法保存。"
  const slope = document.parameters.slope
  const slopeLine = useMemo(() => document.primitives.find((primitive) => primitive.id === "line-slope"), [document.primitives])
  // Projection geometry is derived once per revision and shared by the four viewports and every exporter.
  /**
   * **显示与导出必须解析同一个来源**（Task 0.6 Step 3，计划点名的"display and export use the
   * same scoped source context"）。
   *
   * 实测到的真实缺陷：`EngineeringDrawingView` 按 `projectionSource` 选文档
   *（`geometry3d` → 空间文档，否则本图纸），而这里过去**永远**用 `document`。
   * 于是切到"投影立体几何"之后，四个视图显示的是立方体，**导出的 SVG/DXF/PDF 里却是本图纸
   * 那份（往往是空的）内容** —— 用户拿到一个和眼前不一样的模型。
   */
  const projectionSourceDocument = document.workspace === "cad"
    ? resolveProjectionSource(projectionSource, document, workspaceDocuments.geometry3d ?? null)
    : null
  const engineeringDrawings = useMemo(
    () => (projectionSourceDocument ? engineeringDrawingViews.map((view) => resolveProjectedDrawing(projectionSourceDocument, view)) : []),
    [projectionSourceDocument]
  )
  // Hidden sheet views are dropped from exports instead of being replaced with fabricated geometry.
  const exportableEngineeringDrawings = useMemo(
    () => (document.workspace === "cad" ? selectExportableDrawings(engineeringDrawings, document.drawingViews ?? []) : []),
    [document.workspace, engineeringDrawings, document.drawingViews]
  )
  const cadDiagnosticCount = engineeringDrawings.reduce((total, drawing) => total + drawing.diagnostics.length, 0)

  /**
   * **文件下载与导出**已经拆到 `./persistence/fileExports`（约 70 行闭包 → 一处工厂）。
   *
   * 传进去的是**取值函数**而不是当次的文档：命令面板会在 React 之外调用这些入口，
   * 拿快照会让它导出"上一次渲染时"的文档。见那个文件的头注释。
   */
  const fileExports = createFileExports({
    getDocument: () => document,
    getExportableDrawings: () => {
      if (document.workspace === "cad") return exportableEngineeringDrawings
      const resolvedSource = resolveProjectionSource(projectionSource, document, workspaceDocuments.geometry3d ?? null)
      const drawings = engineeringDrawingViews.map((view) => resolveProjectedDrawing(resolvedSource, view))
      return selectExportableDrawings(drawings, document.drawingViews ?? [])
    },
    setFileError,
    platform: desktopInfo?.platform,
    onSaved: (message) => setGuidance(message)
  })
  const save = () => fileExports.save()
  const exportSvgFile = (format: "svg" | "dxf" | "pdf" = "svg") => fileExports.exportSvgFile(format)
  const exportHtmlFile = () => fileExports.exportHtmlFile()
  const exportCsvFile = () => fileExports.exportCsvFile()
  const exportPngFile = () => fileExports.exportPngFile()
  const load = (serialized: string) => {
    try {
      const opened = migrateLegacySolids(decodeMgeo(serialized))
      replace(opened)
      /**
       * **打开文件是"换一世"**（Task 1.6）：留在仓储里的是新文档的 epoch，
       * 于是上一次编辑那次**可能还在途**的自动保存会立刻 CAS 失败 ——
       * 否则用户刚打开的文档会被旧内容覆盖，而那条路径在界面上表现为
       * "打开的文件又变回去了"，几乎无法复现。
       */
      void resetPersistence(opened)
      /**
       * 换文档必须**清掉选中状态**：图元 id 是确定性的（每个文档都从 `point-1` 开始），
       * 留着旧选中项会让属性栏继续编辑"打开来的同名对象"——用户下一次改属性就悄悄改了别人。
       * 创建流程与活动图纸同理：它们描述的是上一份文档的操作状态。
       */
      setSelectedIds([])
      setCreationStep(null)
      updateSpatialSession(null)
      setSolidWizardOpen(false)
      setActiveCommand(null)
      setActiveSheetId(null)
      setActiveViewId(null)
      setContextMenuState(null)
      setRenamingState(null)
      setFileError(null)
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "无法打开 .mgeo 文件")
    }
  }

  const creationMode: CreationMode = creationStep?.mode ?? null
  const closeSolidWizard = () => { setSolidWizardOpen(false); setMobileDock(null); setActiveCommand(null); setGuidance(null); globalThis.document.querySelector<HTMLButtonElement>(".three-solid-open")?.focus() }
  const openSolidWizard = () => {
    if (solidWizardOpen) { closeSolidWizard(); return }
    updateSpatialSession(null)
    setSolidWizardDraft({ ...DEFAULT_SOLID_WIZARD_DRAFT, origin: { ...DEFAULT_SOLID_WIZARD_DRAFT.origin } })
    setSolidWizardOpen(true)
    setMobileDock("properties")
    setActiveCommand(null)
    setGuidance(null)
  }
  const confirmSolidWizard = () => {
    if (!wizardConstruction || "error" in wizardConstruction) { setGuidance(wizardError); return }
    applyBatch(wizardConstruction.operations)
    setSelectedIds([wizardConstruction.selectedId])
    closeSolidWizard()
  }
  const startSpatialDrawing = (tool: SpatialTool) => {
    setSolidWizardOpen(false)
    setMobileDock(null)
    updateSpatialSession({ tool, anchors: [] })
    setCreationStep(null)
    setGuidance(null)
    setFileError(null)
    setActiveCommand(`draw-${tool}`)
  }
  const commitSpatialDrawing = (session: SpatialCreationSession) => {
    const result = commitSpatialCreation(document, session)
    if ("error" in result) { setGuidance(result.error); return }
    if (result.operations.length > 0) applyBatch(result.operations)
    setSelectedIds([result.selectedId])
    updateSpatialSession(null)
    setActiveCommand(null)
    setGuidance(null)
  }
  const handleSpatialAnchor = (anchor: SpatialAnchor) => {
    const session = spatialSessionRef.current
    if (!session) return
    const result = advanceSpatialCreation(session, anchor)
    if (result.status === "rejected") { setGuidance(result.reason); return }
    setGuidance(null)
    if (result.status === "ready") commitSpatialDrawing(result.session)
    else updateSpatialSession(result.session)
  }
  const finishSpatialDrawing = () => {
    const session = spatialSessionRef.current
    if (!session) return
    const result = finishSpatialCreation(session)
    if (result.status === "ready") commitSpatialDrawing(result.session)
    else if (result.status === "rejected") setGuidance(result.reason)
  }
  /** New 2D objects join the active CAD layer so the layer tree can hide or lock them. */
  const cadLayerFields = (): { layerId?: string } => document.workspace === "cad" && document.activeLayerId ? { layerId: document.activeLayerId } : {}

  /**
   * **跑一轮真实运行**（Task 2.5 Step 2）。
   *
   * 逻辑全在 `agentRunner` 里（它持有运行时，因为"确认并提交"发生在运行之后，
   * 那时必须还能拿到同一份草稿）。这里只做转发 —— App 不该再有一份自己的运行实现，
   * 否则界面行为与 `agentRunner` 的测试会慢慢分叉。
   */
  const runAgentPrompt = async (prompt: string, promptMessageId: string) => {
    await runAgentPromptViaBridge(prompt, promptMessageId, { selectedIds })
  }

  /**
   * 重试：用**上一句话**再跑一轮。
   *
   * 取的是那条失败消息之前最近的一条用户消息 —— 判据与自动运行完全一样（都在消息列表里找），
   * 所以不会出现"重试了另一句话"的情况。找不到就什么都不做（而不是编一个空 prompt 去跑）。
   */
  const retryLastPrompt = () => {
    const messages = useAgentStore.getState().activeConversation?.messages ?? []
    const lastUser = [...messages].reverse().find((message) => message.role === "user")
    if (!lastUser) return
    // 新的一轮要有自己的用户消息与在途助手消息，所以走 `sendPrompt` 再交给运行器。
    useAgentStore.getState().sendPrompt(lastUser.text)
    const after = useAgentStore.getState()
    const userMessage = [...(after.activeConversation?.messages ?? [])].reverse().find((message) => message.role === "user")
    if (!userMessage) return
    void retryAgentPromptViaBridge(userMessage.text, userMessage.id, { selectedIds })
  }



  const displayDocument = activeGhostDraft ? activeGhostDraft.candidate : document

  /**
   * 新建出来的对象要**自动选中**，否则用户点完按钮什么都看不到（检查器里还是上一个对象）。
   * 放在 effect 里做：`apply` 之后 `document` 才会更新，`selectedPrimitive` 也才认得出这个新 id。
   */
  const pendingSelectionRef = useRef<string | null>(null)
  useEffect(() => {
    const pending = pendingSelectionRef.current
    if (pending && displayDocument.primitives.some((primitive) => primitive.id === pending)) {
      pendingSelectionRef.current = null
      setSelectedIds([pending])
      return
    }
    const validIds = new Set(displayDocument.primitives.map((primitive) => primitive.id))
    setSelectedIds((current) => {
      if (current.length === 0) return current
      const next = current.filter((id) => validIds.has(id))
      return next.length === current.length ? current : next
    })
  }, [displayDocument])

  /**
   * 一次多步创建（直线/圆/圆弧/折线）画完就撤掉指引：已经完成的点击序列留着只会变成过期说明。
   * 用「上一步是否 pending」判断，避免把一次性指引（添加函数、测量）也一起清掉。
   */
  const pendingCreationRef = useRef(false)
  useEffect(() => {
    if (pendingCreationRef.current && !creationStep) {
      setGuidance(null)
      setActiveCommand(null)
    }
    pendingCreationRef.current = creationStep !== null
  }, [creationStep])

  const { addDefaultPrimitive, addFunctionAnalysis, addCurveTangent, addPointTangent, createCircleAtPoint, addDefaultCube, addDefaultSolid, addTetrahedron } = createCreationCommands({ document, apply, setSelectedIds, setGuidance, setFileError })
  /**
   * 派生视图状态（选中了谁、能不能建、活动图层能不能画、标注与定点旋转的入参够不够）全部在
   * `./appViewState` 里算，这里只解构 —— 名字与搬走之前逐字一致，所以下面所有引用一行没改。
   */
  const {
    selectedId, selectedPrimitive, selectedPoint3Ids,
    canCreateLine3, canCreatePlane3, canCreateFace3, canCreateCircle3,
    canCreatePointConnection, canCreateIntersection, canCreateSection,
    allSelectedLocked, allSelectedVisible, cadActiveLayer, cadActiveLayerBlockedReason,
    canCreateLinearAnnotation, canCreateAngularAnnotation, rotationAnchor, canAnchorRotation
  } = deriveAppViewState({ document: displayDocument, selectedIds })
  const { selectedGroup, updateSelection, selectBox, toggleLock, createGroup, deleteGroup, alignSelection } = createSelectionCommands({ document, selectedIds, allSelectedLocked, apply, setSelectedIds, setCreationStep, setGuidance })
  const createIntersection = () => {
    if (!canCreateIntersection) return
    const [objectA, objectB] = selectedIds
    if (canCreatePointConnection) {
      const id = nextPrimitiveId(document, "connection")
      const isParabola = selectedIds.length === 3
      apply({ op: "addPrimitive", primitive: isParabola
        ? { id, type: "connection", kind: "parabola", startPointId: objectA, endPointId: objectB, control: { thirdPointId: selectedIds[2] }, label: `抛物线连接 ${id.split("-").at(-1)}` }
        : { id, type: "connection", kind: "segment", startPointId: objectA, endPointId: objectB, label: `连接 ${id.split("-").at(-1)}` } })
      setSelectedIds([id])
      return
    }
    const id = nextPrimitiveId(document, "intersectionSet")
    apply({ op: "addPrimitive", primitive: { id, type: "intersectionSet", objectA, objectB, points: [], label: `交点集合 ${id.split("-").at(-1)}` } })
    setSelectedIds([id])
  }

  const { addSection, rotateSelectedSection, rotateSelected3, applySectionFace, bindPointToHost, createPointOnHost, setPointHostParameter, materializeSelectedSection } = createSolidCommands({ document, selectedPrimitive, selectedId, apply, setSelectedIds, setGuidance, setFileError })
  const { createFromPreview, createIntersectionFromPreview } = createPreviewCommands({ document, apply, setSelectedIds, setLayerNotice, addSection })
  const { addPoint, addPoint3, addSegment3, addLine3, addPlane3, addFace3, addCircle3Track } = createPoint3ToolCommands({ document, selectedPoint3Ids, canCreateLine3, canCreatePlane3, canCreateFace3, canCreateCircle3, apply, setSelectedIds, setGuidance, setFileError, cadLayerFields })
  const { startCreation, handleCanvasCreationClick, handleCanvasDoubleClick } = createDraftingCommands({ document, creationStep, addLine3, addPlane3, addFace3, canCreateLine3, canCreatePlane3, canCreateFace3, selectedPoint3Ids, apply, applyBatch, setCreationStep, setSelectedIds, setGuidance, cadLayerFields })
  const { addAnnotation, addEngineeringAnnotation, addParameter, addMeasurement, deleteMeasurement } = createRecordCommands({ document, selectedPrimitive, selectedIds, apply, setGuidance, setFileError })
  const measureDihedralLinked = (): "created" | "existing" | "missing-selection" => {
    const selectedFaces = selectedIds
      .map((id) => document.primitives.find((primitive) => primitive.id === id))
      .filter((primitive): primitive is Extract<PrimitiveSpec, { type: "face3" }> => primitive?.type === "face3")
    if (selectedFaces.length === 2 && selectedIds.length === 2) {
      setRightDockOpen(true)
      setMobileDock("properties")
      setThreeViewOptions((current) => ({ ...current, showAngle: true }))
      const existing = document.measurements.find(
        (m) => m.metric === "dihedral" && m.sourceIds.length === 2 && selectedIds.every((id) => m.sourceIds.includes(id))
      )
      if (existing) {
        setGuidance("已联动右侧属性栏展示当前二面角读数（弧度 / 角度 / sin / cos）。")
        return "existing"
      }
      addMeasurement("dihedral", "interior")
      return "created"
    }
    setRightDockOpen(true)
    if (selectedFaces.length === 1) {
      setGuidance("已选中 1 个空间面：请在左侧对象栏开启「多选」再勾选第 2 个面，即可同步计算二面角并在右侧查看 sin/cos。")
    } else {
      setGuidance("二面角需要两个面：在左侧对象栏开启「多选」勾选两个面（或按 Alt+Shift 在图中点选），再点「测量二面角」。")
    }
    return "missing-selection"
  }
  const measureLinePlaneLinked = (): "created" | "existing" | "missing-selection" => {
    const selectedPrimitives = selectedIds
      .map((id) => document.primitives.find((primitive) => primitive.id === id))
      .filter((primitive): primitive is PrimitiveSpec => Boolean(primitive))
    const lines = selectedPrimitives.filter((primitive) => ["line3", "segment3", "ray3", "edge3"].includes(primitive.type))
    const surfaces = selectedPrimitives.filter((primitive) => primitive.type === "face3" || primitive.type === "plane3")
    if (selectedPrimitives.length === 2 && lines.length === 1 && surfaces.length === 1) {
      setRightDockOpen(true)
      setMobileDock("properties")
      const existing = document.measurements.find(
        (m) => m.metric === "linePlaneAngle" && m.sourceIds.length === 2 && selectedIds.every((id) => m.sourceIds.includes(id))
      )
      if (existing) {
        setGuidance("已联动右侧属性栏展示当前线面角读数（弧度 / 角度 / sin / cos）。")
        return "existing"
      }
      addMeasurement("linePlaneAngle")
      return "created"
    }
    setRightDockOpen(true)
    if (lines.length === 1 && surfaces.length === 0) {
      setGuidance("已选中 1 条空间线：请开启左侧「多选」再勾选 1 个空间面或平面，即可计算线面角并在 3D 中展示垂线与射影。")
    } else if (surfaces.length === 1 && lines.length === 0) {
      setGuidance("已选中 1 个空间面/平面：请开启左侧「多选」再勾选 1 条空间直线或棱，即可计算线面角。")
    } else {
      setGuidance("线面角需要 1 条空间直线/棱 + 1 个空间面或平面：开启左侧「多选」勾选两者，再点「测量线面角」。")
    }
    return "missing-selection"
  }
  const measureLineAngleLinked = (): "created" | "existing" | "missing-selection" => {
    const selectedLines = selectedIds
      .map((id) => document.primitives.find((primitive) => primitive.id === id))
      .filter((primitive): primitive is PrimitiveSpec => Boolean(primitive && ["line3", "segment3", "ray3", "edge3"].includes(primitive.type)))
    if (selectedIds.length === 2 && selectedLines.length === 2) {
      setRightDockOpen(true)
      setMobileDock("properties")
      const existing = document.measurements.find(
        (m) => m.metric === "lineAngle" && m.sourceIds.length === 2 && selectedIds.every((id) => m.sourceIds.includes(id))
      )
      if (existing) {
        setGuidance("已联动右侧属性栏展示当前空间直线夹角读数（弧度 / 角度 / sin / cos）。")
        return "existing"
      }
      addMeasurement("lineAngle")
      return "created"
    }
    setRightDockOpen(true)
    if (selectedLines.length === 1) {
      setGuidance("已选中 1 条空间线：请开启左侧「多选」再勾选第 2 条空间直线或棱（相交或异面均可），即可计算空间直线夹角。")
    } else {
      setGuidance("空间直线夹角需要 2 条空间直线或棱（相交或异面均可）：开启左侧「多选」勾选两条线，再点「测量直线夹角」。")
    }
    return "missing-selection"
  }
  /**
   * 拖动之后的提交。两件事：
   *
   * 1. 照旧把这次拖动写进文档（平移或补丁）。
   * 2. **拖动的是某个曲线的定点时，把那条曲线整体搬同样的位移**。
   *    定点是点图元引用，只让点动、基准中心不动的话，下一趟重算会拿"新定点 + 旧基准"重新解一次，
   *    曲线形状就变了 —— 实测：圆被拖成一个不再过定点的圆（定点落进圆内部，距离只剩半径的 0.47 倍）。
   *    整体平移才符合"定点是曲线自己的属性"：曲线跟着定点走，转了多少度、半径多大都不变。
   */
  /**
   * **3D 拖动抬手的提交点**（N3 的 `constrainedDrag`）。
   *
   * 开关**关着时逐字走原来那一次 `apply({ op: "translatePrimitive3", id, delta })`** ——
   * 这就是"关闭 flag 时旧路径行为不变"的实现方式，不是靠"看起来没变"。
   *
   * 开着时交给 `planConstrainedDrag3`（纯函数，判据全在内核），四种出口如实分开：
   * `passthrough` 走旧路径、`refused`/`noop` **一个坐标都不写**、`commit` 走**一次**
   * `applyBatch`（→ `commitTransaction`，所以"一步撤销"是白拿的）。
   */
  const commitDrag3End = (id: string, delta: Vector3) => {
    const outcome = planConstrainedDrag3({ document, draggedId: id, delta, enabled: agentNextPhaseFlags().constrainedDrag })
    if (outcome.kind === "passthrough") { apply({ op: "translatePrimitive3", id, delta }); return }
    if (outcome.kind === "refused" || outcome.kind === "noop") { setGuidance(outcome.reason); return }
    applyBatch(outcome.operations)
    setGuidance(outcome.note)
  }

  const handleDragEnd = (id: string, action: import("./interaction").DragAction) => {
    if (action.kind === "bindToPath") {
      const dragged = document.primitives.find((primitive) => primitive.id === id)
      const operations = createPointBindingOperations(document, id, action.target, dragged?.label)
      applyBatch(operations)
      setSelectedIds([id])
      setGuidance(`已将点 ${dragged?.label ?? id} 绑定到「${action.target.path.label ?? action.target.path.id}」在轨运行`)
      return
    }
    /**
     * 拖动"以动点为圆心"的圆 = 拖动那个圆心点。
     *
     * 直接把位移写进圆的 `center` 会被下一趟重算覆盖回去（圆心是那个点图元的派生缓存），
     * 用户看到的是"拖了没反应"。把位移转给圆心点，圆自然跟着走 —— 这与"定点是曲线自己的属性、
     * 曲线跟着定点走"是同一条设计（见下面的动圆分支）。
     */
    const dragged = document.primitives.find((primitive) => primitive.id === id)
    if (action.kind === "translate" && dragged?.type === "circle" && dragged.centerPointId) {
      apply({ op: "translatePrimitive", id: dragged.centerPointId, delta: action.delta })
      return
    }
    /**
     * 拖动"跟随动点"的切线 = 拖动那个定位动点。
     *
     * 切线的几何是算出来的，平移它自己没有意义（`translatePrimitive` 对切线是空操作，拖了等于没拖）。
     * 把位移转给定位点，点沿它的轨道滑动、切线自然跟着走 —— 复用已经跑通的"拖动动点"那条路。
     */
    if (action.kind === "translate" && (dragged?.type === "tangent" || dragged?.type === "normal") && dragged.anchor?.kind === "point") {
      apply({ op: "translatePrimitive", id: dragged.anchor.pointId, delta: action.delta })
      return
    }
    /**
     * 函数来源的**旧切线**（没有 `anchor`）：横向拖动改切点的横坐标。
     *
     * 它的切点由 `x` 定位，所以"沿函数图像滑动"就是把指针的横向位移加到 `x` 上。
     * 纵向不动 —— 切点的纵坐标是算出来的，跟着指针走会让切线离开曲线。
     */
    if (action.kind === "translate" && (dragged?.type === "tangent" || dragged?.type === "normal") && !dragged.anchor && action.delta.x !== 0) {
      apply({ op: "updatePrimitive", id, patch: { x: dragged.x + action.delta.x } })
      return
    }
    /**
     * **整次拖动只压一条撤销记录**（外部审查 S1）。
     *
     * 原先这里对主位移 `apply` 一次、再对每条受影响的曲线各 `apply` 一次 ——
     * 一次拖动因此压**两条**（或更多）撤销记录，而一次 Ctrl+Z 只退一条：
     * 用户看到的是"点退回去了、动圆却没跟回来"，圆不再过它的定点
     *（审计实测 `dist = 4.123` vs `r = 3`），要按两次才回得到原状。
     * `applyBatch` 就是为"一次交互 = 多笔补丁"准备的：事务里逐笔校验、逐笔应用，
     * 但**整批只压一步**。
     *
     * 位移必须仍然取自**主位移实际生效之后**的那份文档：受限的点（绑在宿主上的）
     * 可能只走了一部分、甚至拒绝整段位移。所以这里用纯函数 `commitPatch` **先试算一次**，
     * 而不是"先写进 store、再读回来" —— 试算与真写入走的是同一条 `applyOperation`，
     * 结果一致，但不会在中途留下一条撤销记录。
     */
    const primary: DomainOperation = action.kind === "translate"
      ? { op: "translatePrimitive", id, delta: action.delta }
      : { op: "updatePrimitive", id, patch: action.patch }
    const probe = commitPatch(document, primary)
    const moved = probe.document.primitives.find((primitive) => primitive.id === id)
    const before = document.primitives.find((primitive) => primitive.id === id)
    const zeroDelta = action.kind === "translate" && action.delta.x === 0 && action.delta.y === 0
    if (!probe.changed || moved?.type !== "point" || before?.type !== "point" || zeroDelta) {
      apply(primary)
      return
    }
    const delta = { x: moved.x - before.x, y: moved.y - before.y }
    if (delta.x === 0 && delta.y === 0) {
      apply(primary)
      return
    }
    const followers = probe.document.primitives.flatMap((primitive) => {
      if (primitive.type !== "circle" && primitive.type !== "ellipse") return []
      const placement = primitive.rotationAbout
      return placement?.pivot.kind === "primitive" && placement.pivot.primitiveId === id ? [{ curve: primitive, placement }] : []
    })
    if (followers.length === 0) {
      apply(primary)
      return
    }
    applyBatch([
      primary,
      ...followers.map(({ curve, placement }) => ({
        op: "updatePrimitive" as const,
        id: curve.id,
        patch: {
          center: { x: curve.center.x + delta.x, y: curve.center.y + delta.y },
          rotationAbout: {
            ...placement,
            baseCenter: { x: placement.baseCenter.x + delta.x, y: placement.baseCenter.y + delta.y }
          }
        }
      }))
    ])
  }

  const { deleteSelected, addLayer, deleteLayer } = createStructureCommands({ document, selectedIds, apply, applyBatch, setSelectedIds, setFileError, expandedIds, setExpandedIds })

  /** The active layer must be visible and unlocked before a drafting command may commit new geometry. */
  const { createMovingCircle, anchorRotation } = createAnchorRotationCommands({ document, selectedPrimitive, rotationAnchor, apply, applyBatch, setFileError, setPendingSelection: (id) => { pendingSelectionRef.current = id } })

  const ribbonGroups = createRibbonGroups({
    workspace: document.workspace,
    cadMode,
    selectedCount: selectedIds.length,
    allSelectedLocked,
    canCreateSection,
    canCreateLine3,
    canCreatePlane3,
    canCreateFace3,
    canCreateCircle3,
    canCreateLinearAnnotation,
    canCreateAngularAnnotation,
    canAnchorRotation,
    diagnosticVisible: showProjectionDiagnostics
  })

  /**
   * 命令分发（CAD 那一张表 + 功能区那一张表 + 换 CAD 模式）在 `./commandDispatch`：
   * 它只收 handler 与 setter，不认识 store 也不认识 React，所以能直接喂替身验。
   */
  const { runRibbonCommand, handleCadModeChange } = createCommandDispatch({
    document, selectedIds, cadMode, cadActiveLayerBlockedReason, engineeringDrawings, apply,
    setActiveCommand, setLayerNotice, setCreationStep, setSelectedIds, setShowProjectionDiagnostics, setCadMode,
    addPoint3, addLine3, addPlane3, addFace3, addCircle3Track, addPoint, startCreation,
    deleteSelected, toggleLock, createGroup, addEngineeringAnnotation,
    addDefaultPrimitive, addDefaultCube, addDefaultSolid, addTetrahedron, addSection, anchorRotation,
    exportSvgFile, exportHtmlFile, exportCsvFile, exportPngFile, save
  })

  /**
   * 切换工作区（平面几何 / 立体几何 / 工程制图）。顶栏标签、左侧模块栏、Agent 区的「返回画布」
   * 三个入口都走这一个函数：选择、创建步骤、指引与移动端抽屉统统要按**新画布**清空，
   * 否则切过去之后属性栏还在编辑上一个工作区的图元 id。
   *
   * Ribbon 折叠时顺带把它**临时呼出**（与标签栏点击同一行为）：从左侧栏切工作区的人
   * 接下来多半就是要用命令，留一个空白的命令区只会让他以为切换失败了。
   */
  const handleRibbonCommand = (commandId: string) => {
    if (commandId === "input-image-conversion") {
      if (!IMAGE_READER_UI_ENABLED) return
      setOpenImageReader(true)
      setActiveModule("agent")
      return
    }
    const spatialTool = commandId.startsWith("draw-") ? commandId.slice(5) as SpatialTool : null
    if (spatialTool && ["point3", "segment3", "line3", "ray3", "plane3", "face3"].includes(spatialTool) && document.workspace === "geometry3d") {
      startSpatialDrawing(spatialTool)
      return
    }
    updateSpatialSession(null)
    setSolidWizardOpen(false)
    runRibbonCommand(commandId)
  }

  const handleWorkspaceChange = (workspace: Workspace) => {
    setSelectedIds([])
    setCreationStep(null)
    updateSpatialSession(null)
    setSolidWizardOpen(false)
    setGuidance(null)
    setMobileDock(null)
    setActiveCommand(null)
    switchWorkspace(workspace)
  }

  /**
   * 键盘快捷键（Esc 分级 / Delete / 撤销重做）在 `./useKeyboardShortcuts`：
   * 搬动时顺手修掉两处依赖问题（多余的 `document`、漏掉的 `deleteSelected`），见那个文件的头注释。
   */
  const getPrimitiveScreenPosition = (id: string): { x: number; y: number } => {
    const element = globalThis.document?.querySelector(`[data-primitive-id="${id}"]`)
    if (element) {
      const rect = element.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top }
    }
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 }
  }

  const handleCanvasContextMenu = ({ clientX, clientY, targetId }: { clientX: number; clientY: number; targetId: string | null }) => {
    if (targetId) setSelectedIds([targetId])
    setContextMenuState({ position: { x: clientX, y: clientY }, targetId })
  }

  const handleDoubleClickPrimitive = (id: string, screenPoint: { x: number; y: number }) => {
    const primitive = document.primitives.find((p) => p.id === id)
    if (!primitive) return
    setSelectedIds([id])
    setRenamingState({
      primitiveId: id,
      position: screenPoint,
      initialValue: primitive.label ?? primitive.id,
    })
  }

  const triggerRenameSelected = () => {
    if (selectedIds.length !== 1) return
    const id = selectedIds[0]
    const primitive = document.primitives.find((p) => p.id === id)
    if (!primitive) return
    const pos = getPrimitiveScreenPosition(id)
    setRenamingState({
      primitiveId: id,
      position: pos,
      initialValue: primitive.label ?? primitive.id,
    })
  }

  const handleCommitRename = (newLabel: string) => {
    if (!renamingState) return
    apply({ op: "updatePrimitive", id: renamingState.primitiveId, patch: { label: newLabel } })
    setRenamingState(null)
  }

  const handleInspectDependencies = (targetId: string) => {
    const target = document.primitives.find((p) => p.id === targetId)
    const closure = cascadeDeletionClosure(document, [targetId])
    const downstream = closure.filter((id) => id !== targetId)
    setSelectedIds(closure)
    if (downstream.length > 0) {
      const names = downstream.map((id) => document.primitives.find((p) => p.id === id)?.label ?? id).join("、")
      setGuidance(`「${target?.label ?? targetId}」的直接与间接从属依赖包含 ${downstream.length} 个图元：${names}`)
    } else {
      setGuidance(`「${target?.label ?? targetId}」为独立/叶子图元，没有从属依赖。`)
    }
  }

  const handleContextMenuSelectTool = (tool: "point" | "segment" | "circle") => {
    if (tool === "point") {
      setActiveCommand("create-point")
      setCreationStep({ mode: "point", center: null, points: [], sticky: true })
    } else if (tool === "segment") {
      setActiveCommand("create-segment")
      setCreationStep({ mode: "segment", center: null, points: [], sticky: true })
    } else if (tool === "circle") {
      setActiveCommand("create-circle")
      setCreationStep({ mode: "circle", center: null, sticky: true })
    }
  }

  useKeyboardShortcuts({ creationStep, activeCommand, guidance, selectedIds, undo, redo, deleteSelected, onSelectAll: () => setSelectedIds(document.primitives.filter((primitive) => primitive.visible !== false).map((primitive) => primitive.id)), onRename: triggerRenameSelected, setCreationStep, setActiveCommand, setGuidance, setSelectedIds, spatialSession, solidWizardOpen, onCancelSolidWizard: closeSolidWizard, onCancelSpatialCreation: () => { updateSpatialSession(null); setActiveCommand(null); setGuidance(null) }, onFinishSpatialCreation: finishSpatialDrawing, onRemoveSpatialAnchor: () => { const session = spatialSessionRef.current; if (session) updateSpatialSession(removeLastSpatialAnchor(session)) } })

  // 优先级：创建步骤 > 3D 显示开关提示（法向量/二面角示例）> 交线预览 > 默认选择提示。
  // 显示开关是用户刚刚按下按钮触发的，必须盖过"选择带来的预览"，否则状态栏会像没反应。
  const statusPrompt = deriveCanvasStatusPrompt({ document, selectedIds, selectedPrimitive, creationMode, creationStep, sceneControl, previewStatus, hovering: hoveredPreview !== null, scenePreviews, previewSweep, canAnchorRotation })

  const spatialPrompt = solidWizardOpen ? "常用立体预览：调整尺寸和底面，确认后才写入文档；取消不会保存。" : spatialSession ? `第 ${spatialSession.anchors.length + 1} 步：在画布点击已有点或工作平面放点${spatialSession.tool === "face3" && spatialSession.anchors.length >= 3 ? "，按 Enter 完成空间面" : ""}` : statusPrompt

  const activeCommandPrompt = ribbonGroups
    .flatMap((group) => group.commands)
    .find((command) => command.id === activeCommand)?.prompt ?? null
  const cadStatusPrompt = creationMode
    ? statusPrompt
    : activeCommandPrompt ?? (cadMode === "draft"
      ? "2D 绘图：在视口中创建对象，新对象写入当前图层。"
      : "工程制图根据当前文档的 3D 点、棱和面显示四个视图。")

  const algebraPanel = <AlgebraView id="algebra-dock" className={`panel${mobileDock === "objects" ? " is-mobile-open" : ""}`} primitives={document.primitives} measurements={document.measurements} parameters={document.parameters} workspace={document.workspace} draftPreview={activeGhostDraft !== null} draftPrimitives={activeGhostDraft?.candidate.primitives} draftMeasurements={activeGhostDraft?.candidate.measurements} draftWorkspace={activeGhostDraft?.candidate.workspace} selectedIds={selectedIds} filter={filterQuery} onSelect={updateSelection} onSelectMany={setSelectedIds} onClearSelection={() => setSelectedIds([])} onDeleteSelected={deleteSelected} onToggle={(id, visible) => { apply({ op: "toggleVisibility", id, visible }) }} onSetParameter={(id, patch) => {
    // 一次提交值 + 元数据。未给出的字段沿用现值（清空输入框暂时等于不改，见文档的已知限制）。
    const current = document.parameters[id]
    if (!current) return
    apply({ op: "setParameter", id, value: patch.value ?? current.value, min: patch.min ?? current.min, max: patch.max ?? current.max, step: patch.step ?? current.step, label: patch.label ?? current.label, ownerId: current.ownerId })
  }} onDeleteParameter={(id) => apply({ op: "deleteParameter", id })} onAddParameter={addParameter} />

  /**
   * 空白画布上**不再有任何**说明文字或快捷按钮（用户口径：中间那块文字与四个按钮都去掉）。
   * 之前这里有一个 `runQuickStart`，把画布上的快捷按钮转发到功能区命令；
   * 入口撤掉之后它没有任何调用者，因此一并删除 —— 功能区那四个按钮仍然照旧工作。
   */

  const planarCanvas = <GraphicsView document={document} ghostCandidate={activeGhostDraft?.candidate} selectedIds={selectedIds} creationMode={creationMode} creationStep={creationStep} onSelect={updateSelection} onBoxSelect={selectBox} onCanvasClick={handleCanvasCreationClick} onCanvasDoubleClick={handleCanvasDoubleClick} onCancelCreation={() => { setCreationStep(null); setActiveCommand(null); setGuidance(null) }} onCanvasContextMenu={handleCanvasContextMenu} onDoubleClickPrimitive={handleDoubleClickPrimitive} onDragEnd={handleDragEnd} onCreateIntersection={(preview) => { setCreationStep(null); setActiveCommand(null); setGuidance(null); createIntersectionFromPreview(preview) }} onPointerCoordinate={setPointerCoordinate} />
  const threeCanvas = <AppErrorBoundary scope="canvas3d"><Suspense fallback={<WorkspaceLoadingFallback label="正在加载 3D 渲染视口…" />}><ThreeSceneView document={activeGhostDraft ? activeGhostDraft.candidate : wizardPreviewDocument} ghostActive={activeGhostDraft !== null} selectedIds={solidWizardOpen ? [] : selectedIds} onSelect={solidWizardOpen ? () => undefined : updateSelection} onCanvasContextMenu={handleCanvasContextMenu} creationSession={spatialSession} solidWizardOpen={solidWizardOpen} solidPreviewActive={solidWizardOpen && wizardPreviewDocument !== document} onOpenSolidWizard={openSolidWizard} onCreationAnchor={handleSpatialAnchor} onCreationError={setGuidance} onFinishCreation={finishSpatialDrawing} onCancelCreation={() => { updateSpatialSession(null); setActiveCommand(null); setGuidance(null) }} onStepBackCreation={() => { const session = spatialSessionRef.current; if (session) updateSpatialSession(removeLastSpatialAnchor(session)) }} onStatusPromptChange={setSceneControl} previews={solidWizardOpen ? [] : scenePreviews} onPreviewHover={(hovering, preview) => setHoveredPreviewKey(hovering ? preview.key : null)} onPreviewClick={solidWizardOpen ? undefined : createFromPreview} onDragEnd={solidWizardOpen ? undefined : commitDrag3End} onMoveSection={(id, distance) => apply({ op: "moveSectionPlane", id, distance })} onHostDragEnd={(id, parameter) => {
    applyBatch(hostPointDragOperations(document, id, parameter))
  }} onRotateEnd={(id, axis, degrees) => apply({ op: "rotatePrimitive3", id, axis, degrees })} onTrackRadiusEnd={(id, radius) => apply({ op: "updatePrimitive", id, patch: { radius3: radius } })} onPickSectionFace={applySectionFace} viewOptions={threeViewOptions} onChangeViewOptions={setThreeViewOptions} onMeasureDihedral={measureDihedralLinked} onMeasureLinePlaneAngle={measureLinePlaneLinked} onMeasureLineAngle={measureLineAngleLinked} /></Suspense></AppErrorBoundary>

  /**
   * 可作宿主的图元：空间直线 / 线段 / 射线 / 棱 / 面 / 圆柱与圆锥侧面，以及**实体的内部**
   *（用户要求："动点的约束应该可以在立方体内"）。列什么与取值编码见 `pointHostOptions`。
   */
  const pointHostCandidates = useMemo(
    () => pointHostOptions(document.primitives).map((option) => ({ id: option.value, label: option.label })),
    [document.primitives]
  )

  const propertiesBarProps: PropertiesBarProps = { selectedPrimitive, selectedIds, selectedCount: selectedIds.length, selectedGroupId: selectedGroup?.id ?? null, allSelectedVisible, canCreateIntersection, onCreateGroup: createGroup, onDeleteGroup: deleteGroup, onCreateIntersection: createIntersection, onAlign: alignSelection, onToggleSelectedVisibility: () => selectedId && apply({ op: "toggleVisibility", id: selectedId, visible: selectedPrimitive?.visible === false }), onToggleSelectedLock: () => selectedId && apply({ op: "toggleLock", id: selectedId, locked: !selectedPrimitive?.locked }), onDeleteSelected: deleteSelected, onToggleBatchVisibility: () => apply({ op: "setPrimitivesVisible", ids: selectedIds, visible: !allSelectedVisible }), onUpdatePrimitive: (patch) => selectedId && apply({ op: "updatePrimitive", id: selectedId, patch }), onRotateSection: rotateSelectedSection, onRotate3: rotateSelected3, onMaterializeSection: materializeSelectedSection, pointHostCandidates, onBindPointHost: bindPointToHost, onCreatePointOnHost: createPointOnHost, onConnectPoint3Segment: addSegment3, onConnectPoint3Line: addLine3, onConnectPoint3Plane: addPlane3, onConnectPoint3Face: addFace3, onSelectPrimitive: (id) => setSelectedIds([id]), onChangeHostParameter: setPointHostParameter, onAddAnnotation: addAnnotation, onAddEngineeringAnnotation: addEngineeringAnnotation, onCreateMeasurement: (metric, dihedralKind) => { setRightDockOpen(true); addMeasurement(metric, dihedralKind) }, onDeleteMeasurement: deleteMeasurement, onCreateMovingCircle: createMovingCircle, onCreateCircleAtPoint: createCircleAtPoint, onCreateCurveTangent: addCurveTangent, onCreatePointTangent: addPointTangent, onUpdateSelectionStyle: (style) => apply({ op: "setPrimitivesStyle", ids: selectedIds, style }), onCreateDerivative: (sourceId) => addFunctionAnalysis(sourceId, "derivative"), onCreateTangent: (sourceId) => addFunctionAnalysis(sourceId, "tangent"), onCreateIntegral: (sourceId) => addFunctionAnalysis(sourceId, "integral"), threeViewOptions, onToggleThreeViewOption: toggleThreeViewOption, onMeasureDihedralQuick: () => { const res = measureDihedralLinked(); if (res === "missing-selection") toggleThreeViewOption("showAngle") }, onMeasureLinePlaneQuick: () => { measureLinePlaneLinked() }, onMeasureLineAngleQuick: () => { measureLineAngleLinked() }, onOpenSolidWizardQuick: openSolidWizard, value: slope?.value ?? 0.5, min: slope?.min ?? 0.15, max: slope?.max ?? 0.85, step: slope?.step ?? 0.05, onChange: (value) => apply({ op: "setParameter", id: "slope", value }), ...(activeGhostDraft ? { documentOverride: activeGhostDraft.candidate, draftPreview: true } : {}) }

  const propertiesPanel = <PropertiesBar {...propertiesBarProps} />

  const inspectorPanel = <aside id="properties-dock" className={`panel right${mobileDock === "properties" ? " is-mobile-open" : ""}`} data-mobile-dock="properties">{solidWizardOpen ? <Suspense fallback={<WorkspaceLoadingFallback label="正在加载立体向导…" />}><SpatialSolidWizard draft={solidWizardDraft} selectedFaceLabel={wizardFace?.label ?? wizardFace?.id} error={wizardError} onChange={setSolidWizardDraft} onConfirm={confirmSolidWizard} onCancel={closeSolidWizard} /></Suspense> : propertiesPanel}</aside>


  const layers = document.layers ?? []
  const drawingViews = document.drawingViews ?? []
  const drawingSheets = document.drawingSheets ?? []
  const currentSheet = drawingSheets.find((sheet) => sheet.id === (activeSheetId ?? document.activeSheetId)) ?? drawingSheets[0] ?? null
  const fallbackSheet: DrawingSheetSpec = { id: "sheet-1", name: "工程图纸", paper: "A4", orientation: "landscape", scale: 1, viewIds: [] }
  const sheetForCanvas = currentSheet ?? fallbackSheet
  const draftViewSpec = defaultDraftView(currentSheet, drawingViews)
  const activeLayerName = cadActiveLayer?.name ?? "几何"
  const activeSheetScale = currentSheet?.scale ?? 1
  /**
   * 来源标签与检查器的"投影来源"解析**必须在两份文档里找**（Task 0.6 Step 3 后半）。
   * 过去两者都只查布局文档，于是切到"投影立体几何"之后，看得见的空间对象会被标成"来源已删除"。
   * 同 id 同时存在于两份文档时，以**当前显示的那一份**（`projectionSourceDocument`）为准。
   */
  /** 引用稳定：它是 `cadInspectorSources` 的依赖，每次渲染新建对象会让那个 memo 白做。 */
  const sourceDocuments = useMemo(
    () => ({ layoutDocument: document, spatialDocument: workspaceDocuments.geometry3d ?? null }),
    [document, workspaceDocuments.geometry3d]
  )

  // Sources referenced by engineering annotations and drawing views; deleted ones stay visible as diagnostics.
  const cadInspectorSources: InspectorSource[] = useMemo(() => {
    if (!projectionSourceDocument) return []
    const ids = new Set<string>()
    for (const annotation of document.engineeringAnnotations ?? []) for (const id of annotation.sourceIds) ids.add(id)
    for (const view of document.drawingViews ?? []) for (const id of view.sourceIds ?? []) ids.add(id)
    return [...ids].map((id) => ({ id, ...resolveProjectionSourceEntity(id, projectionSourceDocument, sourceDocuments) }))
  }, [document, projectionSourceDocument, sourceDocuments])

  /** 图纸树用的标签表：与检查器同一批 id、同一套解析，避免两处各写一份查找。 */
  const sourceLabels = useMemo(() => Object.fromEntries(cadInspectorSources.map((source) => [source.id, source.label])), [cadInspectorSources])

  const activeViewLabel = activeViewId ? drawingViewLabels[drawingViews.find((view) => view.id === activeViewId)?.kind ?? "front"] : null
  const selectedLayerName = selectedPrimitive?.layerId ? layers.find((layer) => layer.id === selectedPrimitive.layerId)?.name ?? selectedPrimitive.layerId : null

  const documentTreePanel = <DocumentTreePanel
    activeTab={treeTab}
    onTabChange={setTreeTab}
    filter={filterQuery}
    onFilterChange={setFilterQuery}
    model={algebraPanel}
    layers={<LayerTree layers={layers} activeLayerId={document.activeLayerId ?? null} expandedIds={expandedIds} filter={filterQuery} onToggleExpanded={toggleExpanded} onActivate={(id) => apply({ op: "setActiveLayer", id })} onToggleVisibility={(id, visible) => apply({ op: "updateLayer", id, patch: { visible } })} onToggleLocked={(id, locked) => apply({ op: "updateLayer", id, patch: { locked } })} onAdd={addLayer} onDelete={deleteLayer} />}
    drawings={<DrawingTree sheets={drawingSheets} views={drawingViews} activeSheetId={currentSheet?.id ?? null} activeViewId={activeViewId} expandedIds={expandedIds} filter={filterQuery} sourceLabels={sourceLabels} onToggleExpanded={toggleExpanded} onSelectSheet={setActiveSheetId} onSelectView={setActiveViewId} onToggleView={(id, visible) => apply({ op: "updateDrawingView", id, patch: { visible } })} />}
  />

  const handleViewLayoutChange = (viewId: string, patch: DrawingViewPatch) => apply({ op: "updateDrawingView", id: viewId, patch })

  /**
   * 偏移 / 修剪 / 延伸：几何与前置条件都在 `draftEditing` 里判定，这里只负责把结果落成一次文档操作。
   * 失败的说明写进 CAD 状态栏提示（`layerNotice`），成功也给一句确认——和命令栏的反馈通道一致。
   */
  const editSelectedGeometry = (request: GeometryEditRequest) => {
    const selected = selectedIds.map((id) => document.primitives.find((primitive) => primitive.id === id)).filter((primitive): primitive is PrimitiveSpec => Boolean(primitive))
    const outcome = resolveGeometryEdit(selected, request, { nextId: nextPrimitiveId(document, request.kind === "offset" ? selected[0]?.type ?? "primitive" : "primitive") })
    if (!outcome.ok) { setLayerNotice(outcome.error); return }
    if (outcome.kind === "create") {
      apply({ op: "addPrimitive", primitive: outcome.primitive })
      setSelectedIds([outcome.primitive.id])
      setLayerNotice("已偏移出一个新对象")
      return
    }
    apply({ op: "updatePrimitive", id: outcome.id, patch: outcome.patch })
    setLayerNotice(request.kind === "trim" ? "已修剪" : "已延伸到边界")
  }

  const effectiveActiveCommand = creationStep
    ? `create-${creationStep.mode}`
    : spatialSession
      ? `draw-${spatialSession.tool}`
      : activeCommand && (activeCommand.startsWith("create-") || activeCommand.startsWith("draw-"))
        ? activeCommand
        : "select-tool"

  useEffect(() => {
    if (!activeGhostDraft) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isTextEditingTarget(event.target)) return
      if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        confirmAgentDraft(activeGhostDraft.runId)
      } else if (event.key === "Escape") {
        const isCreating = Boolean(creationStep) || Boolean(spatialSession) || (activeCommand && (activeCommand.startsWith("create-") || activeCommand.startsWith("draw-")))
        if (!isCreating) {
          event.preventDefault()
          discardAgentDraft(activeGhostDraft.runId)
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [activeGhostDraft, effectiveActiveCommand, creationStep, spatialSession, activeCommand])

  useEffect(() => {
    const bridge = globalThis as typeof globalThis & { __mathcanvasHandleAndroidBack?: () => boolean }
    bridge.__mathcanvasHandleAndroidBack = () => {
      if (contextMenuState) { setContextMenuState(null); return true }
      if (renamingState) { setRenamingState(null); return true }
      if (packagePanelOpen) { setPackagePanelOpen(false); return true }
      if (solidWizardOpen) { setSolidWizardOpen(false); setMobileDock(null); setActiveCommand(null); setGuidance(null); return true }
      if (mobileDock !== null) { setMobileDock(null); return true }
      if (copilotOpen) { setCopilotOpen(false); return true }
      const backEvent = new CustomEvent("mathcanvas:android-back", { cancelable: true })
      window.dispatchEvent(backEvent)
      if (backEvent.defaultPrevented) return true
      if (activeModule !== "traditional") { setOpenImageReader(false); setActiveModule("traditional"); return true }
      return false
    }
    return () => { delete bridge.__mathcanvasHandleAndroidBack }
  }, [contextMenuState, renamingState, packagePanelOpen, solidWizardOpen, mobileDock, copilotOpen, activeModule])

  const copilotDrawer = copilotOpen ? (
    <Suspense fallback={<WorkspaceLoadingFallback label="正在加载 AI 助手…" />}>
      <CopilotDrawer
        open={copilotOpen}
        activeWorkspace={document.workspace}
        onClose={() => setCopilotOpen(false)}
        onRun={runAgentPrompt}
        onConfirm={(runId) => { confirmAgentDraft(runId) }}
        onDiscard={(runId) => { discardAgentDraft(runId) }}
        onStop={(runId) => { stopAgentRun(runId) }}
        onRetry={retryLastPrompt}
      />
    </Suspense>
  ) : null

  const handleModuleChange = useCallback((module: AppModuleId) => {
    setOpenImageReader(false)
    setActiveModule(module)
  }, [])

  return <div className="app-shell" data-app-module={activeModule} style={{ "--inspector-width": `${inspectorWidth}px` } as CSSProperties}>
    {/* 纸纹滤镜的定义。放在 App 里（而不是只放在入口）是因为整个界面的 CSS 都引用 `#paper-grain`，
        任何渲染 App 的地方（含测试与嵌入）都必须有这份定义，否则纹理层会渲染成空白。 */}
    <PaperTexture />
    {/* 顶级导航：模块 A 传统工作区 / 模块 B Agent 工作区。它常驻在最左侧（两个模块都在），
        所以"现在在哪个大板块、怎么换回去"永远看得见，而不是藏在 Agent 区内部的一个按钮里。 */}
    <ModuleRail
      activeModule={activeModule}
      onModuleChange={handleModuleChange}
    />
    {activeModule === "traditional" ? <div className="app-module" data-module="traditional">
      <AppChrome
      activeWorkspace={document.workspace} onWorkspaceChange={handleWorkspaceChange} ribbonGroups={ribbonGroups} onRibbonCommand={handleRibbonCommand} onUndo={undo} onRedo={redo} canUndo={canUndo} canRedo={canRedo} onSave={save} onOpen={() => fileInputRef.current?.click()} onPackage={() => setPackagePanelOpen(true)} activeCommandId={effectiveActiveCommand} />
      {document.workspace === "cad" ? (
        <Suspense fallback={<WorkspaceLoadingFallback label="正在加载 CAD 工程工作台…" />}>
          <CadWorkbenchContainer
            document={document}
            spatialDocument={workspaceDocuments.geometry3d ?? null}
            cadMode={cadMode}
            onModeChange={handleCadModeChange}
            copilotOpen={copilotOpen}
            onToggleCopilot={() => setCopilotOpen((open) => !open)}
            copilotDrawer={copilotDrawer}
            leftDock={documentTreePanel}
            inspectorWidth={inspectorWidth}
            onInspectorResize={resizeInspector}
            inspectorTab={inspectorTab}
            onInspectorTabChange={setInspectorTab}
            sheetForCanvas={sheetForCanvas}
            draftViewSpec={draftViewSpec}
            activeViewId={activeViewId}
            activeViewLabel={activeViewLabel}
            activeLayerName={activeLayerName}
            activeLayerVisible={cadActiveLayer?.visible !== false}
            activeLayerLocked={Boolean(cadActiveLayer?.locked)}
            activeSheetScale={activeSheetScale}
            selectedLayerName={selectedLayerName}
            selectedIds={selectedIds}
            creationStep={creationStep}
            projectionSource={projectionSource}
            onProjectionSourceChange={setProjectionSource}
            cadStatusPrompt={cadStatusPrompt}
            cadInspectorSources={cadInspectorSources}
            propertiesBarProps={propertiesBarProps}
            engineeringDrawings={engineeringDrawings}
            cadDiagnosticCount={cadDiagnosticCount}
            showProjectionDiagnostics={showProjectionDiagnostics}
            layerNotice={layerNotice}
            onSelect={updateSelection}
            onBoxSelect={selectBox}
            onDragEnd={handleDragEnd}
            onEditSelected={editSelectedGeometry}
            onViewSelect={setActiveViewId}
            onViewLayoutChange={handleViewLayoutChange}
            onCreateAt={handleCanvasCreationClick}
          />
        </Suspense>
      ) : document.workspace === "calculus" ? (
        <Suspense fallback={<WorkspaceLoadingFallback label="正在加载大学高数工作台…" />}>
          <CalculusWorkbench
            document={document}
            inspectorWidth={inspectorWidth}
            onInspectorResize={resizeInspector}
            leftDockOpen={leftDockOpen}
            rightDockOpen={rightDockOpen}
            onToggleLeftDock={() => setLeftDockOpen((open) => !open)}
            onToggleRightDock={() => setRightDockOpen((open) => !open)}
            copilotOpen={copilotOpen}
            onToggleCopilot={() => setCopilotOpen((open) => !open)}
            copilotDrawer={copilotDrawer}
          />
        </Suspense>
      ) : document.workspace === "digital" ? (
        <Suspense fallback={<WorkspaceLoadingFallback label="正在加载数字电路工作台…" />}>
          <DigitalLogicWorkbench
            copilotOpen={copilotOpen}
            onToggleCopilot={() => setCopilotOpen((open) => !open)}
            copilotDrawer={copilotDrawer}
          />
        </Suspense>
      ) : document.workspace === "finance" ? (
        <Suspense fallback={<WorkspaceLoadingFallback label="正在加载专业金融分析工作台…" />}>
          <FinanceWorkbench
            copilotOpen={copilotOpen}
            onToggleCopilot={() => setCopilotOpen((open) => !open)}
            copilotDrawer={copilotDrawer}
          />
        </Suspense>
      ) : (
        <div className="workbench" data-left-open={leftDockOpen ? "true" : "false"} data-right-open={rightDockOpen ? "true" : "false"} data-copilot-open={copilotOpen ? "true" : "false"}>
        {activeGhostDraft && (
          <div className="canvas-draft-banner" role="region" aria-label="AI 草稿预览">
            <div className="canvas-draft-banner-info">
              <span className="canvas-draft-banner-sparkle" aria-hidden="true">✨</span>
              <span className="canvas-draft-banner-text">
                AI 草稿预览：包含 {activeGhostDraft.primitiveCount} 个图元
              </span>
            </div>
            <div className="canvas-draft-banner-actions">
              <button
                type="button"
                className="canvas-draft-banner-btn confirm"
                onClick={() => {
                  confirmAgentDraft(activeGhostDraft.runId)
                }}
              >
                ✓ 确认写入 (Enter)
              </button>
              <button
                type="button"
                className="canvas-draft-banner-btn discard"
                onClick={() => {
                  discardAgentDraft(activeGhostDraft.runId)
                }}
              >
                ✕ 放弃草稿 (Esc)
              </button>
            </div>
          </div>
        )}
        <div className="workbench-mobile-controls" role="toolbar" aria-label="画布面板">
          <button type="button" aria-controls="algebra-dock" aria-expanded={mobileDock === "objects"} onClick={() => setMobileDock((current) => current === "objects" ? null : "objects")}>对象列表</button>
          <button type="button" aria-controls="properties-dock" aria-expanded={mobileDock === "properties"} onClick={() => setMobileDock((current) => current === "properties" ? null : "properties")}>属性检查器</button>
          <button type="button" aria-expanded={copilotOpen} onClick={() => { setMobileDock(null); setCopilotOpen((open) => !open) }}>✨ AI</button>
        </div>
        {mobileDock !== null && (
          <button
            type="button"
            className="workbench-mobile-backdrop"
            aria-label="关闭画布侧栏"
            onClick={() => setMobileDock(null)}
          />
        )}
        {algebraPanel}
        {document.workspace === "geometry3d" ? threeCanvas : planarCanvas}
        {inspectorPanel}
        {rightDockOpen && <InspectorResizeHandle controls="properties-dock" width={inspectorWidth} onResize={resizeInspector} />}
        {copilotDrawer}
        {contextMenuState && (
          <ContextMenu
            position={contextMenuState.position}
            targetPrimitive={
              contextMenuState.targetId
                ? (document.primitives.find((p) => p.id === contextMenuState.targetId) as ContextMenuTargetPrimitive) ?? null
                : null
            }
            onClose={() => setContextMenuState(null)}
            onRename={() => {
              if (!contextMenuState.targetId) return
              const p = document.primitives.find((item) => item.id === contextMenuState.targetId)
              if (!p) return
              const pos = contextMenuState.position
              setRenamingState({
                primitiveId: p.id,
                position: pos,
                initialValue: p.label ?? p.id,
              })
            }}
            onToggleVisibility={() => {
              if (!contextMenuState.targetId) return
              const p = document.primitives.find((item) => item.id === contextMenuState.targetId)
              if (!p) return
              apply({ op: "toggleVisibility", id: p.id, visible: p.visible === false })
            }}
            onToggleLock={() => {
              if (!contextMenuState.targetId) return
              const p = document.primitives.find((item) => item.id === contextMenuState.targetId)
              if (!p) return
              apply({ op: "toggleLock", id: p.id, locked: !p.locked })
            }}
            onDelete={() => {
              deleteSelected()
            }}
            onInspectDependencies={() => {
              if (contextMenuState.targetId) {
                handleInspectDependencies(contextMenuState.targetId)
              }
            }}
            onColorChange={(color) => {
              if (contextMenuState.targetId) {
                apply({ op: "setPrimitivesStyle", ids: [contextMenuState.targetId], style: { stroke: color } })
              }
            }}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            onSelectAll={() => setSelectedIds(document.primitives.filter((p) => p.visible !== false).map((p) => p.id))}
            onSelectTool={document.workspace === "conics" ? handleContextMenuSelectTool : undefined}
          />
        )}
        {renamingState && (
          <InlineRenameInput
            position={renamingState.position}
            initialValue={renamingState.initialValue}
            primitiveId={renamingState.primitiveId}
            existingLabels={document.primitives
              .filter((p) => p.id !== renamingState.primitiveId && p.label)
              .map((p) => p.label as string)}
            onCommit={handleCommitRename}
            onCancel={() => setRenamingState(null)}
          />
        )}
        <div className="status-bar" role="status" aria-live="polite" aria-label="操作提示"><span className="status-bar-prompt">{spatialPrompt}</span><PointerCoordinateReadout /><span className="status-bar-item">对象 {document.primitives.length}</span><span className="status-bar-item">工作区 {document.workspace}</span><span className="status-bar-spacer" /><div className="status-bar-dock-toggles" role="group" aria-label="工作台侧栏折叠"><button type="button" className="status-bar-dock-btn" data-copilot-toggle="true" aria-expanded={copilotOpen} onClick={() => setCopilotOpen((open) => !open)} title={copilotOpen ? "收起 AI 助手抽屉" : "展开 AI 助手抽屉"}>✨ AI 助手</button><button type="button" className="status-bar-dock-btn" aria-expanded={leftDockOpen} onClick={() => setLeftDockOpen((open) => !open)} title={leftDockOpen ? "收起左侧对象列表（增大画布）" : "展开左侧对象列表"}>{leftDockOpen ? "◀ 左栏" : "▶ 左栏"}</button><button type="button" className="status-bar-dock-btn" aria-expanded={rightDockOpen} onClick={() => setRightDockOpen((open) => !open)} title={rightDockOpen ? "收起右侧属性栏（增大画布）" : "展开右侧属性栏"}>{rightDockOpen ? "右栏 ▶" : "右栏 ◀"}</button></div></div>
      </div>
      )}
      {(fileError || operationError) && <div role="alert" className="footer-note">
        <span>{fileError ?? operationError}</span>
        {draftRecovery && <span className="draft-recovery-actions">
          <button type="button" onClick={draftRecovery.download}>下载原草稿</button>
          <button type="button" onClick={draftRecovery.discard}>舍弃并解锁自动保存</button>
        </span>}
      </div>}
      {document.workspace !== "cad" && document.workspace !== "calculus" && document.workspace !== "digital" && document.workspace !== "finance" && guidance && <GuidanceHint text={guidance} onDismiss={() => setGuidance(null)} />}
      {/* 项目包（`.mcanvas` 导出/导入 + 附件）：文件级动作，与"打开/保存 .mgeo"同一组入口。
          导入走的是 `load` —— 与打开文件**同一条路**（换文档 + 换一世），所以不需要第二套逻辑。 */}
      {packagePanelOpen && <Suspense fallback={<WorkspaceLoadingFallback label="正在加载项目包面板…" />}><ProjectPackagePanel
        document={document}
        projectId="local"
        onImported={load}
        onNotice={(notice) => setFileError(notice.kind === "error" ? notice.text : null)}
        onClose={() => setPackagePanelOpen(false)}
        unavailableReason={desktopRuntimeHint}
      /></Suspense>}
    </div> : activeModule === "agent" ? <div className="app-module" data-module="agent">
      <WorkspaceHeader title="Agent 工作区" />
      <div className="agent-run-layout">
        <Suspense fallback={<WorkspaceLoadingFallback label="正在加载 Agent 工作区…" />}>
          <AgentWorkspace
            onBackToWorkspace={() => { setOpenImageReader(false); setActiveModule(DEFAULT_APP_MODULE) }}
            initialImageReaderOpen={IMAGE_READER_UI_ENABLED && openImageReader}
            onRun={runAgentPrompt}
            // 点的是哪块面板就确认哪一轮（`runId` 来自那条消息；Fix round 1 / C2）。
            onConfirm={(runId) => { confirmAgentDraft(runId) }}
            onDiscard={(runId) => { discardAgentDraft(runId) }}
            onStop={(runId) => { stopAgentRun(runId) }}
            onRetry={retryLastPrompt}
          />
        </Suspense>
        {activeGhostDraft && <aside className="agent-candidate-preview" role="region" aria-label="草稿画布预览">
          <h2>当前草稿画布</h2>
          <div className="agent-candidate-preview-frame">
            {activeGhostDraft.candidate.workspace === "geometry3d" ? threeCanvas : planarCanvas}
          </div>
        </aside>}
      </div>
      {(fileError || operationError) && <div role="alert" className="footer-note">
        <span>{fileError ?? operationError}</span>
        {draftRecovery && <span className="draft-recovery-actions">
          <button type="button" onClick={draftRecovery.download}>下载原草稿</button>
          <button type="button" onClick={draftRecovery.discard}>舍弃并解锁自动保存</button>
        </span>}
      </div>}
    </div> : <div className="app-module" data-module="settings">
      <WorkspaceHeader title="应用设置" />
      <Suspense fallback={<WorkspaceLoadingFallback label="正在加载应用设置…" />}>
        <SettingsWorkspace unavailableReason={desktopRuntimeHint} onBack={() => setActiveModule("traditional")} />
      </Suspense>
    </div>}
    <input ref={fileInputRef} hidden aria-label="加载 .mgeo 文件" type="file" accept=".mgeo,application/json" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; file.text().then(load).catch(() => setFileError("无法读取 .mgeo 文件")); event.target.value = "" }} />
  </div>
}

