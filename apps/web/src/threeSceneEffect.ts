import { BEFORE_CANVAS_CAPTURE_EVENT } from "./webglCaptureEvent"
import { createThreeSceneInteraction } from "./threeSceneInteraction"
import { createThreeSceneGrid, type ThreeSceneGridHolder } from "./threeSceneGrid"
import { createThreeSceneRender } from "./threeSceneRender"
import { CANVAS_LABEL_PREFS_EVENT } from "./uiPreferences"
import { createThreeScenePreviewHover } from "./threeScenePreviewHover"
import { createThreeSceneCamera } from "./threeSceneCamera"
import { createThreeSceneDragVisuals } from "./threeSceneDragVisuals"
import { createThreeSceneContent } from "./threeSceneContent"
/**
 * 三维场景的运行时：这里装的是挂载期只建一次的那一个效应：建渲染器与场景、按内容签名增量同步场景对象、指针 / 滚轮 /
 * 键盘交互、取景动画、以及卸载时的清理。
 */

import { useEffect } from "react"
import * as THREE from "three"
import type { Point3Primitive, SectionPrimitive } from "@draw/dsl"
import { pickRaycastHit3, resolveSelectableHit } from "./threePicking"
import { resolveSpatialAnchor, type SpatialPickResult, type WorkPlane } from "./spatialPick"
import { updateThreeCreationPreview } from "./threeCreationPreview"
import { reactive, type Host3, type Host3Parameter } from "@draw/geometry-kernel"
import { resolveMeasurementVisual } from "./measurementVisuals"
import { sceneContentKey } from "./sceneContentKey"
import { applyCameraState, isContentOutOfView, shouldAutoFit, zoomCameraState } from "./threeCamera"
import { rememberCamera } from "./cameraMemory"
import type { ThreeScenePreview } from "./threeScenePreview"
import { dragWorldPoint } from "./threeDrag"
import { PICK_TOLERANCE_PX, pointHandleWorldRadius } from "./threePicking"
import { sectionUnitNormal, disposeScene } from "./threePrimitives"
import type {
  DragSessionState,
  PointerState,
  ThreeSceneEffectDeps,
  ThreeSceneRuntime
} from "./threeSceneTypes"

export type {
  DragSessionState,
  PointerState,
  ThreeSceneEffectDeps,
  ThreeSceneRuntime
} from "./threeSceneTypes"

export function useThreeSceneEffect(deps: ThreeSceneEffectDeps) {
  const { containerRef, renderTargetRef, measurementOverlayRef, pointLabelOverlayRef, cameraStateRef, resetCameraRef, fitCameraRef, fittedDocumentRef, panModeRef, dragModeRef, pointerStateRef, dragSessionRef, selectedIdsRef, dragEndRef, previewHoverKeyRef, moveSectionRef, hostDragEndRef, rotateEndRef, trackRadiusEndRef, rotationHandleRef, trackRadiusHandleRef, circleRadiusPreviewRef, pickSectionFaceRef, documentRef, resumeDragVisualRef, setCurveToleranceBucket, curveToleranceBucketRef, setFacePickMode, facePickModeRef, setWebglAvailable, previewHoverRef, previewsRef, onSelectRef, previewClickRef, displayFlagsRef, runtimeRef, contentKeyRef, sceneBuildsRef, sceneSyncsRef, autoFitRef, cameraFitRef, fitWithoutTouchRef, creationSessionRef } = deps
  /**
   * **挂载期只建一次**：渲染器 / 场景 / 事件监听只该建一遍，父组件的任何重渲染都不重建它。
   * 这句话成立的前提是"它读的一切都经 ref"—— 组件把 props 与显示开关逐个镜像进 ref 就是为了这个
   *（见 `displayFlagsRef` / `onSelectRef` 一类）。
   *
   * 规则在这里报 40 个缺失依赖，是因为它**看不出入参是 ref**：本 hook 收的是一个 deps 对象，
   * 而不是在本函数里 `useRef` 出来的。ref 的身份稳定、setter 也稳定，真按它说的列全会
   * 每次渲染重建渲染器 —— 那不是修复，是把性能问题写进去。
   */
  useEffect(() => {
    const container = renderTargetRef.current
    if (!container) return

    const scene = new THREE.Scene()
    const creationGuide = new THREE.Group()
    scene.add(creationGuide)
    let creationHover: SpatialPickResult | null = null
    const creationAccent = getComputedStyle(container).getPropertyValue("--color-accent").trim() || "#3d5a80"
    /**
     * 背景交给 CSS，不在这里填色。
     *
     * 用户要求"优化立体几何的 ui 设计，主要参考平面几何的 ui 设计"：纸底色、内沿阴影、纸纹与右上角水印
     * 都是**一条** CSS 规则（`data-canvas-surface="graph-paper"`，见 `styles/global.css`）。
     * 渲染器本来就是 `alpha: true`，把 `scene.background` 留空，画布就透出后面那层纸——
     * 纸色只有一处定义，改 CSS 就等于改了两边；在这里再填一个 `#fdfbf3` 就是第二个真源。
     */
    scene.background = null
    // The shell owns the viewport height, so measure it exactly: clamping here would desync the drawing
    // buffer from the CSS box and stretch the projection.
    const viewportSize = () => ({ width: Math.max(container.clientWidth, 1), height: Math.max(container.clientHeight, 1) })
    const { width, height } = viewportSize()
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 1000)
    applyCameraState(camera, cameraStateRef.current)

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false })
    } catch {
      setWebglAvailable(false)
      return
    }
    setWebglAvailable(true)
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2))
    renderer.setSize(width, height, false)
    renderer.domElement.setAttribute("role", "img")
    renderer.domElement.setAttribute("aria-label", "3D 几何画布")
    renderer.domElement.dataset.sceneCanvas = "true"
    container.replaceChildren(renderer.domElement)
    const sceneShell = containerRef.current
    sceneBuildsRef.current += 1
    if (sceneShell) {
      sceneShell.dataset.sceneBuilds = String(sceneBuildsRef.current)
      sceneShell.dataset.sceneSyncs = String(sceneSyncsRef.current)
    }

    scene.add(new THREE.AmbientLight("#ffffff", 1.7))
    const keyLight = new THREE.DirectionalLight("#ffffff", 2.4)
    keyLight.position.set(6, 10, 8)
    scene.add(keyLight)

    /**
     * 场景内容：每次同步先释放再重建，但**渲染器与 canvas 不再重建**。
     *
     * 这段代码过去直接写在效应体内，而效应依赖含 `document` 与每次渲染都换身份的 `onSelect`，
     * 于是任何一次父组件重渲染（悬停、提示、错误、展开动画的每一帧）都会
     * `renderer.dispose()` + `new THREE.WebGLRenderer()` 并换掉 canvas —— 既是性能灾难
     * （浏览器 WebGL 上下文数量有限），也让相机动画与拖动预览随时被打断。
     *
     * 说明：下面这段是**跨阶段共享的稳定容器**：内容同步就地清空再填，取景 / 一帧绘制 / 指针处理都
     * 长期持有它们的引用，所以它们**不能**重新赋值，只能就地里改。内容同步本身已切到
     * `./threeSceneContent`。
     */

    /** 同步时刷新的闭包变量：render() 与指针处理函数都读它们。 */
    const pointHandles: THREE.Mesh[] = []
    const visiblePointLabels: Point3Primitive[] = []
    const measurementVisuals: NonNullable<ReturnType<typeof resolveMeasurementVisual>>[] = []
    const previewGroups = new Map<string, THREE.Group>()
    /** 本轮同步活着的预览：key → 预览内容（命中判定与状态栏都用它，避免每次线性查找）。 */
    const previewByKey = new Map<string, ThreeScenePreview>()
    const sceneBounds = new THREE.Box3()
    /**
     * 空间点索引与"子元素归属哪只模板实体"的映射：指针处理要用，随每次内容同步刷新。
     * **稳定容器**：内容同步就地 `clear` 后重填（见 `./threeSceneContent` 里那两行），交互阶段长期持有。
     */
    const points = new Map<string, Point3Primitive>()
    const topologyOwners = new Map<string, string>()
    /**
     * 三个场景对象 + 当前铺设半径。**稳定容器**：内容同步就地赋值（`keepContent`），栅格落位长期
     * 持有它 —— 别处重新赋值会让引用过期。
     */
    const grid: ThreeSceneGridHolder = { helper: null, majorHelper: null, axes: null, radius: 0 }
    /** 点驱动对象的索引：拖动绑定点时按 id 就地重建受影响的那些。 */
    const objectIndex = new Map<string, THREE.Object3D>()

    const currentContentKey = () => sceneContentKey({
      document: documentRef.current,
      selectedIds: selectedIdsRef.current,
      ...displayFlagsRef.current,
      // 预览由文档与选择派生，这里只把"有哪些预览"写进签名，便于排查"为什么内容没同步"。
      previewKeys: previewsRef.current.map((item) => `${item.key}:${item.kind}`).join("|")
    })

    const viewport = { height }
    /**
     * 曲线细分档位：`0.5px × 世界单位每像素` 量化成 2 的幂。
     *
     * 相机缩放**不会**触发内容同步（同步只认文档 / 选中 / 显示开关 / 预览），所以"放大后真圆的细分点变多"
     * 必须靠这个状态把缩放带进同步依赖里；量化成 2 的幂就是滞回——跨过一档才重建，不是每帧重建。
     * 实现（与"手柄按屏幕尺寸缩放"一起）在 `./threeSceneRender`。
     */

    /**
     * 栅格与坐标轴按当前相机与内容自动铺满可见范围。
     * 旧实现是"固定 14 格、以原点为中心、只按内容对角线取整"，于是内容离原点一远
     * （用户报告：点的坐标到 20 左右）就落在坐标面之外的空白里。
     */
    /**
     * 网格与坐标轴的落位在 `./threeSceneGrid`：收下那三个场景对象（稳定容器）、相机、包围盒、
     * 视口高度与 `sceneShell`，交出 `applyGridPlacement`（由 `render` 每帧调用）。
     */
    const { applyGridPlacement } = createThreeSceneGrid({ grid, camera, cameraStateRef, sceneBounds, viewport, sceneShell })
    /**
     * 一帧的绘制在 `./threeSceneRender`：它收下渲染器 / 场景 / 相机与三个**稳定容器**、点手柄容器与
     * 视口高度，以及仍定义在本函数里的网格落位。**曲线细分档位与手柄缩放也归它**（它们都是"每帧
     * 先做的一点点显示同步"），所以它交回 `syncPointHandleScales` 给下面的首次同步用。
     */
    const { render, syncPointHandleScales } = createThreeSceneRender({ renderer, scene, camera, cameraStateRef, sceneShell, autoFitRef, selectedIdsRef, measurementOverlayRef, pointLabelOverlayRef, measurementVisuals, visiblePointLabels, objectIndex, pointHandles, viewport, curveToleranceBucketRef, setCurveToleranceBucket, applyGridPlacement, documentRef })
    /**
     * **内容同步**已切到 `./threeSceneContent`：按内容签名增量重建场景对象，并把这一轮的重建 / 沿用 /
     * 释放计数写进 `data-scene-*`；正式文档与拖动临时文档共用同一张记录表。
     * 它读写的那批跨阶段共享量都是上面那些**稳定容器**
     *（就地 `clear` / `push` / `copy`），因此传引用是安全的。
     *
     * **工厂调用排在这里**（而不是紧跟在容器声明之后）：同步里要用 `syncPointHandleScales` 先把点手柄
     * 按屏幕尺寸缩放、再算内容包围盒与面片尺寸，而那个函数由上面那行工厂交出 —— 排在它前面会撞上
     * 暂时性死区。
     */
    const { syncContent } = createThreeSceneContent({
      documentRef, selectedIdsRef, displayFlagsRef, previewsRef, previewHoverKeyRef, previewHoverRef,
      curveToleranceBucketRef, circleRadiusPreviewRef, rotationHandleRef, trackRadiusHandleRef,
      sceneSyncsRef, cameraStateRef, scene, camera, sceneShell, viewportSize, syncPointHandleScales,
      pointHandles, visiblePointLabels, measurementVisuals, previewGroups, previewByKey,
      sceneBounds, points, topologyOwners, objectIndex, grid
    })
    /**
     * **首次内容同步放在这里**（而不是 `syncContent` 定义之后立刻调用）：同步里要用到
     * `syncPointHandleScales` 把点手柄先按屏幕尺寸缩放，再算内容包围盒与面片尺寸——
     * 否则"刚建出来的手柄"还是初始尺寸，同一份内容会算出一个偏小的包围盒
     *（实测：三点建平面时自动半边长 7.02，而下一次同步同样内容算出 7.11）。
     *
     * 那个函数现在住在 `./threeSceneRender` 里，所以这一句必须排在**上面那两行工厂调用之后** ——
     * 排在前面会撞上暂时性死区（`const` 还没初始化），整个效应会直接抛错、什么都画不出来。
     */
    syncContent()
    /** Click tolerance in world units, so a grab is always the same number of pixels wide. */
    const pickTolerance = () => pointHandleWorldRadius(camera, cameraStateRef.current.distance, viewport.height, PICK_TOLERANCE_PX)
    /** 自由拖动：把对象沿屏幕平面平移的世界位移。深度不变，所以拖完图形还在原来的纵深上。 */
    const dragDeltaFor = (session: { anchor: THREE.Vector3; origin: THREE.Vector3 }, point: { x: number; y: number }): THREE.Vector3 | null => {
      const current = dragWorldPoint(camera, session.anchor, point)
      return current ? current.sub(session.origin) : null
    }
    /**
     * 相机的取景与动画在 `./threeSceneCamera`：它收下真相机 / ref / 渲染函数与**稳定**的
     * `sceneBounds`，并挂好"复位"与"取景"两个 ref；这里只留后面还要用的两个入口。
     */
    const { setCameraState, animateToFit, cancelFitAnimation } = createThreeSceneCamera({
      camera, cameraStateRef, render, sceneBounds, resetCameraRef, fitCameraRef, fitWithoutTouchRef, contentKeyRef, documentRef, fittedDocumentRef, currentContentKey,
      // 取景动画的状态写到画布上：`running` / `done` / `cancelled`。用例据此先确认"动画确实在跑"，
      // 再断言"用户一按下就被取消" —— 没有这个读数，那条判据只能靠时序猜（写出来往往假绿）。
      onFitAnimationChange: (state) => { if (sceneShell) sceneShell.dataset.fitAnimation = state }
    })
    render()
    // 场景重建后把进行中的拖动偏移补画回去，避免拖动中途回弹（见 resumeDragVisualRef）。
    resumeDragVisualRef.current()
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (container.clientWidth <= 0 || container.clientHeight <= 0) return
      const next = viewportSize()
      viewport.height = next.height
      camera.aspect = next.width / next.height
      camera.updateProjectionMatrix()
      renderer.setSize(next.width, next.height, false)
      render()
    })
    resizeObserver?.observe(container)

    const handleWebglContextLost = (event: Event) => {
      event.preventDefault()
      cancelFitAnimation()
      setWebglAvailable(false)
    }
    const handleWebglContextRestored = () => {
      setWebglAvailable(true)
      try {
        syncContent()
        render()
      } catch (error) {
        console.error("[MathCanvas] WebGL context restore sync failed:", error)
      }
    }
    renderer.domElement.addEventListener("webglcontextlost", handleWebglContextLost)
    renderer.domElement.addEventListener("webglcontextrestored", handleWebglContextRestored)

    /**
     * 拖动期间的画面（半径预览 / 手柄落位 / 场景重建后补画）在 `./threeSceneDragVisuals`。
     * 调用方照旧把它挂进 `resumeDragVisualRef`：内容同步效应在签名变化时调它补画。
     */
    const { previewDrag, clearDragPreview, resumeDragVisual } = createThreeSceneDragVisuals({
      documentRef, dragSessionRef, syncContent, render
    })
    resumeDragVisualRef.current = resumeDragVisual
    /**
     * 场景运行时句柄：内容同步 + 补画进行中的拖动偏移 + 重画。
     * 由"内容同步效应"在签名变化时调用；渲染器与事件监听都留在本次挂载里，不再重建。
     */
    const creationPoint = (clientX: number, clientY: number) => {
      const bounds = renderer.domElement.getBoundingClientRect()
      if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return null
      return { x: (clientX - bounds.left) / Math.max(bounds.width, 1), y: (clientY - bounds.top) / Math.max(bounds.height, 1) }
    }
    const resolveCreationAt = (clientX: number, clientY: number, workPlane: WorkPlane): SpatialPickResult => {
      const point = creationPoint(clientX, clientY)
      if (!point) return { reason: "请在画布内选择位置" }
      const picked = pickRaycastHit3(scene, camera, point, { tolerance: pickTolerance() })
      const primitive = picked ? documentRef.current.primitives.find((item) => item.id === picked.primitiveId) : null
      const hit = primitive?.visible === false || primitive?.locked || (primitive?.type === "point3" && primitive.tessellation) ? null : picked
      /** 吸附到已有点时，落点取那个点自己的坐标：射线命中的是点手柄球面上的一点，与点中心差一个手柄半径（默认相机下实测 `(0. */
      if (hit?.kind === "point" && primitive?.type === "point3") return { position: { ...primitive.position }, pointId: primitive.id, source: "point" }
      const surfaceHit = hit && (hit.kind === "solid" || hit.kind === "plane") ? { ...hit, kind: "face" as const } : hit
      const anchor = resolveSpatialAnchor(surfaceHit, raycasterAt(point).ray, workPlane)
      if ("position" in anchor && hit && ["line", "edge"].includes(hit.kind) && hit.primitiveId) {
        return { ...anchor, hostId: hit.primitiveId }
      }
      return anchor
    }
    const syncCreationPreview = () => {
      updateThreeCreationPreview(creationGuide, creationSessionRef.current, creationHover && "position" in creationHover ? creationHover.position : null, creationAccent)
      render()
    }
    runtimeRef.current = {
      pickContextTarget: (clientX, clientY, keepSubElement) => {
        const hit = pickRaycastHit3(scene, camera, pointFromEvent({ clientX, clientY }), { tolerance: pickTolerance() })
        return resolveSelectableHit(hit?.primitiveId ?? null, topologyOwners, keepSubElement)
      },
      resolveCreationAnchorAt: resolveCreationAt,
      previewCreationAt: (clientX, clientY, workPlane) => {
        creationHover = resolveCreationAt(clientX, clientY, workPlane)
        syncCreationPreview()
        // 返回拾取结果：调用方（`threeScene.tsx`）据此算出悬停读数（"吸附到谁 + 世界坐标 + 工作平面"）
        return creationHover
      },
      syncCreationPreview,
      clearCreationPreview: () => {
        creationHover = null
        syncCreationPreview()
      },
      syncContent: () => {
        syncContent()
        /**
         * **悬停自愈**：预览刚重建完，用最后一次指针位置再算一遍 —— 否则"指针先到、预览后到"
         * 那次移动就白费了（`data-preview-hovering` 只由 pointermove 写，事件不会再来一次）。
         * 见 `refreshPreviewHover` 的注释。
         */
        refreshPreviewHover()
        /**
         * 自动取景的决策：文档换了或内容越界一定要拟合；内容变了但用户没动过相机也拟合；
         * 用户一旦手动调过视角，就只有"内容越界"才允许再抢（见 shouldAutoFit）。
         */
        const documentId = documentRef.current.metadata.id
        const documentChanged = fittedDocumentRef.current !== documentId
        const outOfView = isContentOutOfView(cameraStateRef.current, sceneBounds, camera)
        const shouldFit = shouldAutoFit({
          enabled: autoFitRef.current,
          dragging: dragSessionRef.current !== null,
          documentChanged,
          outOfView
        })
        fittedDocumentRef.current = documentId
        resumeDragVisualRef.current()
        render()
        if (shouldFit) {
          cameraFitRef.current += 1
          if (sceneShell) sceneShell.dataset.cameraFit = String(cameraFitRef.current)
          animateToFit()
        }
      }
    }
    const pointFromEvent = (event: Pick<MouseEvent, "clientX" | "clientY">) => {
      const bounds = renderer.domElement.getBoundingClientRect()
      return { x: (event.clientX - bounds.left) / Math.max(bounds.width, 1), y: (event.clientY - bounds.top) / Math.max(bounds.height, 1) }
    }
    /**
     * 预览的悬停判定与高亮在 `./threeScenePreviewHover`：它收下相机、两张"稳定身份"的预览表与
     * 指针换算，交出两个监听器（注册与注销仍在本函数里，见下面的 addEventListener）。
     */
    const { raycasterAt, previewHitAt, handlePointerMoveForPreview, handlePointerLeaveForPreview, refreshPreviewHover } = createThreeScenePreviewHover({ camera, previewGroups, previewByKey, previewHoverKeyRef, previewHoverRef, sceneShell, pointFromEvent, pickTolerance })
    /**
     * 指针交互（按下 / 移动 / 抬起、拖拽会话、拾取判定）在 `./threeSceneInteraction`：约 380 行。
     * 依赖面宽是这一层的性质；三个监听器由下面的注册行使用。
     */
    const { handlePointerDown, handlePointerMove, handlePointerUp } = createThreeSceneInteraction({ 
cameraStateRef, panModeRef, dragModeRef, pointerStateRef, dragSessionRef, selectedIdsRef, dragEndRef, moveSectionRef, hostDragEndRef, rotateEndRef, trackRadiusEndRef, rotationHandleRef, trackRadiusHandleRef, circleRadiusPreviewRef, pickSectionFaceRef, documentRef, setFacePickMode, facePickModeRef, onSelectRef, previewClickRef, scene, camera, renderer, sceneShell, sceneBounds, points, topologyOwners, previewDrag, clearDragPreview, render, pickTolerance, dragDeltaFor, setCameraState, pointFromEvent, raycasterAt, previewHitAt
 })
    renderer.domElement.addEventListener("pointermove", handlePointerMoveForPreview)
    renderer.domElement.addEventListener("pointerleave", handlePointerLeaveForPreview)
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      // 滚轮缩放同属"用户自己动相机"：进行中的取景不许在随后的帧里覆盖它。
      cancelFitAnimation()
      setCameraState(zoomCameraState(cameraStateRef.current, Math.exp(event.deltaY * 0.001)))
    }
    const handleContextMenu = (event: MouseEvent) => event.preventDefault()
    /**
     * 方向键微调剖切面：只在「自由拖动」开着、且选中的是截面时生效（与拖动的语义一致）。
     * 上下键沿法向 1 个单位、左右键反向；按住 Shift 走 0.2，用来贴近某个面。
     */
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!dragModeRef.current || event.altKey || event.ctrlKey || event.metaKey) return
      const section = documentRef.current.primitives.find((primitive): primitive is SectionPrimitive => primitive.type === "section" && selectedIdsRef.current.includes(primitive.id))
      if (!section || !sectionUnitNormal(section.plane.normal)) return
      const direction = event.key === "ArrowUp" || event.key === "ArrowRight" ? 1 : event.key === "ArrowDown" || event.key === "ArrowLeft" ? -1 : 0
      if (direction === 0) return
      event.preventDefault()
      moveSectionRef.current?.(section.id, direction * (event.shiftKey ? 0.2 : 1))
    }
    globalThis.addEventListener("keydown", handleKeyDown)
    /**
     * 用户一动手，进行中的自动取景立刻停：现场：`cancelFitAnimation` 过去只在副作用清理（卸载）里被调用，
     * 于是"换文档触发取景"之后在 250 ms 窗口内开始拖，拖动结束后剩下的帧会把用户刚拖出来的视角覆盖回去 ——用户看到的是"我明明拖了，
     * 它自己又转回去了"。
     */
    const handlePointerDownForCamera = (event: PointerEvent) => {
      cancelFitAnimation()
      handlePointerDown(event)
    }
    const handleLabelPrefsChange = () => render()
    const handleBeforeCapture = () => render()
    globalThis.addEventListener(CANVAS_LABEL_PREFS_EVENT, handleLabelPrefsChange)
    globalThis.addEventListener(BEFORE_CANVAS_CAPTURE_EVENT, handleBeforeCapture)
    renderer.domElement.addEventListener("pointerdown", handlePointerDownForCamera)
    renderer.domElement.addEventListener("pointermove", handlePointerMove)
    renderer.domElement.addEventListener("pointerup", handlePointerUp)
    renderer.domElement.addEventListener("pointercancel", handlePointerUp)
    renderer.domElement.addEventListener("wheel", handleWheel, { passive: false })
    renderer.domElement.addEventListener("contextmenu", handleContextMenu)
    return () => {
      /**
       * 卸载前把视角记下来：工作区来回切换时才能回到用户离开时的样子。
       *
       * 这里**必须**读 `documentRef.current` 的最新值（"卸载那一刻是哪份文档"），规则提示
       * "ref 到 cleanup 时可能已经变了"说的正是我们要的那件事 —— 所以不改写法，只说明原因。
       */
      // eslint-disable-next-line react-hooks/exhaustive-deps
      rememberCamera(documentRef.current.metadata.id, cameraStateRef.current)
      resetCameraRef.current = () => undefined
      fitCameraRef.current = () => undefined
      runtimeRef.current = null
      contentKeyRef.current = null
      cancelFitAnimation()
      renderer.domElement.removeEventListener("pointerdown", handlePointerDownForCamera)
      renderer.domElement.removeEventListener("pointermove", handlePointerMove)
      renderer.domElement.removeEventListener("pointerup", handlePointerUp)
      renderer.domElement.removeEventListener("pointercancel", handlePointerUp)
      renderer.domElement.removeEventListener("pointermove", handlePointerMoveForPreview)
      renderer.domElement.removeEventListener("pointerleave", handlePointerLeaveForPreview)
      renderer.domElement.removeEventListener("wheel", handleWheel)
      renderer.domElement.removeEventListener("contextmenu", handleContextMenu)
      renderer.domElement.removeEventListener("webglcontextlost", handleWebglContextLost)
      renderer.domElement.removeEventListener("webglcontextrestored", handleWebglContextRestored)
      globalThis.removeEventListener("keydown", handleKeyDown)
      globalThis.removeEventListener(CANVAS_LABEL_PREFS_EVENT, handleLabelPrefsChange)
      globalThis.removeEventListener(BEFORE_CANVAS_CAPTURE_EVENT, handleBeforeCapture)
      resizeObserver?.disconnect()
      disposeScene(scene)
      renderer.dispose()
      renderer.forceContextLoss?.()
      if (container.contains(renderer.domElement)) container.removeChild(renderer.domElement)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 入参是 ref（见上面那段说明），规则看不出
  }, [])
}
