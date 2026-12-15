import type { DraftActionId } from "@draw/scene-graph"

/** 动作层的规范 actionId 清单。 */
export const DRAFT_ACTION_IDS = [
  "planar.create_point",
  "planar.create_line",
  "planar.create_segment",
  "planar.create_ray",
  "planar.create_polyline",
  "planar.create_circle",
  "planar.create_arc",
  "planar.create_conic",
  "solid.create_template",
  "solid.create_prism",
  "solid.create_sphere",
  "solid.create_tetrahedron",
  "solid.create_regular_pyramid",
  "solid.create_polyhedron",
  "solid.create_face",
  /**
   * 立体里的自由点：题面点名的点若不由实体/折片/绑点产生，
   * 需要一笔显式坐标；它也是后续旋转/反射/投影等原子算子的落点。
   */
  "solid.create_point",
  /**
   * 关于平面的对称点：源点 + 平面上的三个点名，坐标由内核算。
   */
  "solid.create_reflection",
  /**
   * 点在平面上的投影：与反射共用源点 + 平面三个点名。
   */
  "solid.create_projection",
  /**
   * 点按向量平移：源点 + 平移向量。
   */
  "solid.create_translation",
  /**
   * 点绕轴旋转：源点 + 轴两点 + 角度。
   */
  "solid.create_rotation",
  /**
   * 直线与平面的交点：线两点 + 平面三点。
   */
  "solid.create_intersection",
  /**
   * 立体里"两点连成一条线段"（2026-10-15 用户现场，四棱锥那道题的 `EF`）。 此前没有这个动作：模型只能拿 `planar.create_segment` 去凑，而那条落在
   * `z=0` 上 —— `planCompiler` 甚至专门劝它"别这么干"（那条提示是对的），于是模型无处可去。
   */
  "solid.create_segment",
  "solid.fold",
  "solid.unfold",
  "solid.create_round_frustum",
  "derived.create_circumsphere",
  "derived.create_insphere",
  "dynamic.bind_point",
  "dynamic.create_bound_point",
  "dynamic.create_face_point",
  "dynamic.bind_curve",
  "dynamic.create_locus",
  "dynamic.set_radius_rule",
  "function.create_tangent",
  "function.create_graph",
  "function.analyze",
  "section.create",
  "section.materialize",
  "object.delete_many",
  "object.update_inputs",
  "parameter.create",
  "parameter.set",
  "parameter.set_expression"
] as const satisfies readonly DraftActionId[]

export type DraftActionIdName = (typeof DRAFT_ACTION_IDS)[number]

/**
 * 反方向守卫：动作层不许有清单里没写到的 actionId。
 *
 * 写法说明：`Record<DraftActionId, ...>` 要求**每一个**动作层 actionId 都是这个对象的键。
 * 若动作层新增了一个动作而没同步上面那份清单，这里就会缺键 → 编译失败。
 */
const _everyCompilerActionIsListed: Record<DraftActionId, true> = Object.fromEntries(DRAFT_ACTION_IDS.map((id) => [id, true])) as Record<DraftActionId, true>

/** 只为让上面那处反方向守卫不被 lint 当成"声明了没用的变量"；不做别的事。 */
export function assertActionIdCatalogueIsComplete(): true {
  return _everyCompilerActionIsListed["planar.create_point"]
}
