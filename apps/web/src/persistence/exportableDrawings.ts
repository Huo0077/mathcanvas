import type { DrawingViewSpec } from "@draw/dsl"

import type { ProjectedDrawing } from "../projectionVisuals"

/** 只导出图纸上还留着可见的视图：隐藏的视图绝不产出凭空补出来的几何。没有持久化规格的视图保留它投影出来的内容。 */
export function selectExportableDrawings(drawings: ProjectedDrawing[], views: DrawingViewSpec[] = []): ProjectedDrawing[] {
  if (views.length === 0) return drawings
  return drawings.filter((drawing) => views.find((view) => view.kind === drawing.view)?.visible !== false)
}
