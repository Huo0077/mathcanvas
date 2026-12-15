import { normalizeGeometryPrompt, expandExamShorthand } from "./latexNormalisation"
import { type PlanCompileContext, type PlanCompileResult } from "./compiler/planCompilerTypes"
import { compileOnce } from "./compiler/compileOnce"
import { cutFoldedCorner } from "./compiler/witnessCoordinates"
import {
  rescueWithSynthesisedFold,
  rescueWithSolvedFoldAngle,
  rescueWithCoupledFoldAngles,
  rescueWithFoldConstruction
} from "./compiler/foldRescues"
import {
  rescueWithTetrahedronEdges,
  rescueWithCuboid,
  rescueWithRegularTriangularPyramid,
  rescueWithRegularSquarePyramid,
  rescueWithSquarePyramid,
  rescueWithRightPrism,
  rescueWithDihedralTriangle,
  rescueWithSortedFaceRings,
  rescueWithTrapezoidPrism,
  rescueWithPerpendicularPyramid,
  rescueWithCircumcenterPoint,
  rescueWithStructuralRepairs,
  rescueWithSegmentOrder,
  rescueWithMaterialisedPoints
} from "./compiler/solidShapeRescues"
import { rescuedByWitnessSearch, labelModelCoordinates } from "./compiler/witnessRescue"

export {
  DRAFT_ID_PREFIX,
  planHasVerifiableFigure,
  solidDimensionGate,
  type PlanCompileContext,
  type PlanCompileResult
} from "./compiler/planCompilerTypes"
export {
  describeSectionDraft,
  PLAN_REPAIR_LIMIT,
  describeCompileRepairPrompt
} from "./compiler/planValidation"
export { searchWitnessForPrompt } from "./compiler/witnessRescue"

/** 编译一份计划（`input` 是不可信的：模型输出、工具结果或 IPC 载荷）。 */
export function compilePlan(input: unknown, context: PlanCompileContext): PlanCompileResult {
  const first = compileOnce(input, context)
  // A passing default angle still needs independent constraints before we call it a joint solution.
  if (first.result.ok && first.result.diagramVerification?.status === "passed"
    && (first.plan?.actions.filter(action => action.actionId === "solid.fold").length ?? 0) > 1) {
    const joint = rescueWithCoupledFoldAngles(context, first)
    if (joint !== null) {
      if (joint.plan?.kind !== "plan") return joint
      const cut = cutFoldedCorner(joint.plan)
      if (cut === joint.plan) return joint
      const final = compileOnce(cut, context).result
      if (final.ok && final.diagramVerification?.status === "passed") return {
        ...final, materialisedActions: final.actions, assumptions: joint.assumptions
      }
      return joint
    }
    if (!first.result.ok) return first.result
  }
  /**
   * 折角剪裁（2026-10-17 用户截图）：模型坐标已经通过核验时，默认路径不会再走救援。 但 `solid.fold` 只追加折片、不会把折走的角从宿主面上拿走 —— 画面于是同时有平放的
   * AEF 和折起来的 PEF。
   */
  if (first.plan !== null && first.result.diagramVerification?.status === "passed") {
    const cut = cutFoldedCorner(first.plan)
    if (cut !== first.plan) {
      const cutCompiled = compileOnce(cut, context)
      if (cutCompiled.result.ok && cutCompiled.result.draftDocument !== null && cutCompiled.result.diagramVerification?.status === "passed") {
        /**
         * 草稿层会拿 **materialisedActions** 对着候选图再核一遍。剪角之后动作已经变成
         * “五边形面 + A 参考点 + 折片”，不回写就会被原始 A–D 面核验，面数与点名对不上。
         */
        return { ...cutCompiled.result, materialisedActions: cutCompiled.result.actions }
      }
    }
  }
  /**
   * 只对核验复跑一次语法展开：`AB=AA₁=2` 这类链式相等、`△ABC是边长为3的等边三角形` 这类缩写，解析器本身不展开；模型坐标可能是对的，
   * 却因为条件没读全而显示“未核验”。这里用展开后的题面重新编译/核验一次，只接受 `passed`，不改变原文与 span。
   */
  if (first.plan !== null && first.result.diagramVerification?.status === "unverified" && context.prompt !== undefined) {
    const expanded = expandExamShorthand(normalizeGeometryPrompt(context.prompt))
    if (expanded !== context.prompt && expanded !== normalizeGeometryPrompt(context.prompt)) {
      const recheck = compileOnce(first.plan, { ...context, prompt: expanded })
      if (recheck.result.ok && recheck.result.draftDocument !== null && recheck.result.diagramVerification?.status === "passed") {
        return { ...recheck.result, materialisedActions: recheck.result.actions }
      }
    }
  }
  /**
   * **梯形底直四棱柱**先试：它只匹配 `直四棱柱 + AB⊥AD/AB//CD + 体积`，不依赖前面那些
   * 顺序/环清洗是否已经救出一个半成品。solid-20 的模型计划经常在面环处就编不过，
   * 排在结构清洗之后会根本走不到。
   */
  const trapezoidPrism = rescueWithTrapezoidPrism(context, first)
  if (trapezoidPrism !== null) return trapezoidPrism
  const perpendicularPyramid = rescueWithPerpendicularPyramid(context, first)
  if (perpendicularPyramid !== null) return perpendicularPyramid
  const circumcenter = rescueWithCircumcenterPoint(context, first)
  if (circumcenter !== null) return circumcenter
  /**
   * 结构清洗：先修顺序，再把非法折角按 90° 安全默认回填，
   * 然后才编译。旧路径把“顺序”和“折角”分成两次救援，第一处修好后第二处仍会挡住整轮。
   */
  const structural = rescueWithStructuralRepairs(context, first)
  if (structural !== null) return structural
  const sortedRings = rescueWithSortedFaceRings(context, first)
  if (sortedRings !== null) return sortedRings
  /**
   * 线段引用了还没建出来的点：模型把 `EF` 排在了
   * `bound E/F` 之前。移动它到末尾重编一次 —— 只动顺序，不改字段。
   */
  const reordered = rescueWithSegmentOrder(context, first)
  if (reordered !== null) return reordered
  const materialised = rescueWithMaterialisedPoints(context, first)
  if (materialised !== null) return materialised
  /**
   * 六条棱都给了的四面体：坐标由解析构造，不再让模型心算。
   * 排在补折之前：它是纯坐标构造，不依赖折片。
   */
  const tetrahedron = rescueWithTetrahedronEdges(context, first)
  if (tetrahedron !== null) return tetrahedron
  const cuboid = rescueWithCuboid(context, first)
  if (cuboid !== null) return cuboid
  const regularTriangularPyramid = rescueWithRegularTriangularPyramid(context, first)
  if (regularTriangularPyramid !== null) return regularTriangularPyramid
  const regularPyramid = rescueWithRegularSquarePyramid(context, first)
  if (regularPyramid !== null) return regularPyramid
  const pyramid = rescueWithSquarePyramid(context, first)
  if (pyramid !== null) return pyramid
  const prism = rescueWithRightPrism(context, first)
  if (prism !== null) return prism
  const dihedral = rescueWithDihedralTriangle(context, first)
  if (dihedral !== null) return dihedral
  /** 题面说要折、计划里却没有折：按题面补上那一笔（选项②，2026-10-15）。 排在折角反求之前是必须的：折角反求要有一笔 `solid.fold` 才谈得上反求它的角。 */
  const synthesised = rescueWithSynthesisedFold(context, first)
  if (synthesised !== null) return synthesised
  /**
   * 折角反求排在见证搜索之前：它是解析的、确定的、也不吃候选预算。
   * 它同样"只救不抢"：第一遍通过了就一步都不动。
   */
  const solvedFold = rescueWithSolvedFoldAngle(context, first)
  if (solvedFold !== null) return solvedFold
  /**
   * 成熟路径默认可达：题面里确实有翻折、且能确定性地重建时，不该因为"实验性的广义见证搜索没开"而整条落空。
   * 开关的语义一直是"允许按题设做通用候选搜索"，不是"允许单次翻折"——把两者绑在一起，默认产品路径上就只能得到 `ok=false`（E7
   * 的现场）。
   */
  if (context.diagramWitnessSearch !== true) {
    const foldConstruction = rescueWithFoldConstruction(context, first)
    return foldConstruction ?? first.result
  }
  const rescue = rescuedByWitnessSearch(context, first)
  if (rescue.status === "rescued") return rescue.result
  /**
   * 规范折片重建放在最后**：前面的补折/折角反求/见证救援
   * 都能救时优先用它们；都救不回来时，再按题面比例 + 平面见证坐标从头重建折片。
   * 这样既有测试断言的 `synthesised-fold` / `witness.polyhedron` 路径不会被抢走。
   */
  const foldConstruction = rescueWithFoldConstruction(context, first)
  if (foldConstruction !== null) return foldConstruction
  /** 第 ③ 条纪律的**另一半**：救不回来时不但原样交回第一遍，还要**说清这组坐标是谁给的**。 */
  return rescue.status === "not-needed" ? first.result : labelModelCoordinates(first, rescue.reason)
}
