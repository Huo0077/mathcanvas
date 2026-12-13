/** 背景坐标系（栅格 + 坐标轴）的尺寸与位置：用户反馈："立体缩放不要改变网格图大小，网格大小要严格对应一比一。 */
export const GRID_CELL = 1
export const GRID_MAJOR_EVERY = 10
/** 最小覆盖半径（格）。空场景也至少铺这么大，免得只剩原点周围一小块。 */
export const GRID_MIN_RADIUS = 8
/** 覆盖半径上限：再远就靠主线表达，"1 格 = 1 单位"的读数不变。 */
export const GRID_MAX_RADIUS = 4096
/**
 * 径向淡出从覆盖半径的这个比例开始（到边界正好为 0）。
 *
 * 它同时是**覆盖率**的依据：要"满实区盖住可见地面脚印"，覆盖半径就得 ≥ 脚印 / 这个比例。
 * `threeGrid.gridFadeBand` 用的是同一个常量（那边只管画，这边管铺多大）。
 */
export const GRID_FADE_START_RATIO = 0.6

/** 把半个可见跨度向上取到 2 的幂档，保证覆盖范围不小于请求值。 */
export function gridRadius(halfSpan: number): number {
  if (!Number.isFinite(halfSpan) || halfSpan <= 0) return GRID_MIN_RADIUS
  const steps = Math.ceil(Math.log2(halfSpan / GRID_MIN_RADIUS))
  return GRID_MIN_RADIUS * 2 ** Math.max(0, steps)
}

/** 取一个"好读"的格边长（1/2/5 × 10ⁿ）。保留给历史对照与其它比例尺场景使用。 */
export function niceGridStep(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1
  const magnitude = 10 ** Math.floor(Math.log10(value))
  const normalized = value / magnitude
  return (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude
}

export interface GridInputs {
  /** 相机到视点中心的距离。 */
  distance: number
  /** 垂直视角（度）。 */
  fovDegrees: number
  /** 画布宽高比。 */
  aspect: number
  /** 视点中心在地面上的投影。 */
  target: { x: number; y: number }
  /** 内容 AABB 的对角线长度（空场景传 0）。 */
  contentSpan: number
  /** 内容里离原点最远的角在地面上的距离（空场景传 0）。 */
  contentReach: number
  /**
   * **可见地面脚印**上离视点中心最远的距离（z=0 平面与视锥取样射线的交点，见 `threeSceneGrid`）。
   * 相机平视 / 朝天看、或空场景时传 0（可选，缺省即 0）。
   */
  groundReach?: number
}

export interface GridPlacement {
  /** 格边长（世界单位）。恒为 `GRID_CELL`；保留在读数里是为了让"一比一"可被断言。 */
  cell: number
  centre: { x: number; y: number }
  /** 从中心到栅格边缘的距离，单位是格（= 覆盖半径）。 */
  extent: number
  axesLength: number
  /** 每多少格一条主线。 */
  majorEvery: number
}

export function gridPlacement(inputs: GridInputs): GridPlacement {
  const vertical = (inputs.fovDegrees * Math.PI) / 360
  const visibleHeight = 2 * inputs.distance * Math.tan(vertical)
  const visibleWidth = visibleHeight * Math.max(inputs.aspect, 0.1)
  // `contentReach * 2` 是让栅格铺到"最远的那个角"：从吸附后的中心往两边各铺 extent，覆盖范围是中点的 ±extent。
  const span = Math.max(visibleWidth, visibleHeight, inputs.contentSpan, inputs.contentReach * 2, 4)
  /**
   * 可见脚印要落在**满实区**里（淡出从 `GRID_FADE_START_RATIO × extent` 才开始），
   * 所以先按这个比例把脚印折算成"需要的覆盖半径"，再交给 2 的幂分档。
   */
  const groundReach = Number.isFinite(inputs.groundReach) ? Math.max(0, inputs.groundReach ?? 0) : 0
  const requiredReach = Math.max(span / 2, groundReach / GRID_FADE_START_RATIO)
  return {
    cell: GRID_CELL,
    // 吸附到整格：轨道旋转 / 平移时线不会跟着爬。
    centre: { x: Math.round(inputs.target.x / GRID_CELL) * GRID_CELL, y: Math.round(inputs.target.y / GRID_CELL) * GRID_CELL },
    extent: Math.min(gridRadius(requiredReach), GRID_MAX_RADIUS),
    axesLength: Math.max(span * 0.6, 1.2),
    majorEvery: GRID_MAJOR_EVERY
  }
}
