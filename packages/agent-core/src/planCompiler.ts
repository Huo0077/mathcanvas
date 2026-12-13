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

/**
 * **编译一份计划**（`input` 是**不可信**的：模型输出、工具结果或 IPC 载荷）。
 *
 * 返回的结果永远是"一条条说得清的诊断"，绝不抛异常跨边界：调用方（worker / 草稿适配器）
 * 需要的是原因码，而不是一个被打断的通道。
 *
 * ## Phase N2：开关打开时多一层"救回"（裁决 R37）
 *
 * 六层编译照旧跑一遍（`compileOnce`）。**只有当**这一遍真的物化出了候选、而题设核验
 * 没能 `passed`、题面指定的题型又受支持时，才去问 `solver/witnessSearch.ts` 要一组候选坐标；
 * 拿到之后**替换坐标、重跑同一个 `compileOnce`、要求第二遍核验真的 `passed`**。
 * 三条纪律各有名字：
 *
 * ① **只救不抢** —— 模型自己的坐标已经 `passed` 时连搜索都不调用（`diagramVerification`
 *    `passed` 就原样返回第一遍的结果）；
 * ② **生成物不豁免核验** —— 替换之后走的是**同一个** `buildFromPoints` → 编译路径 →
 *    `verifyDiagramObligations`，"是系统自己生成的"不构成任何捷径；
 * ③ **没有候选就不产生草稿** —— 搜不到（无解 / 不支持的题型 / 预算耗尽 / 构造被拒）
 *    一律把**第一遍**的结果原样交回去，也就是今天那条 fail-closed 路径，不产出半份草稿。
 *
 * ## 两条救援，顺序固定
 *
 * 1. **补建题面点到、图上没有的点**（`rescueWithMaterialisedPoints`，2026-10-10）：**默认路径**就跑，
 *    不挂开关 —— 它是**修缺陷**（题面点到的点必须真的存在），不是实验特性。它只做题设唯一确定了
 *    构造的两种点，而且第二遍核验必须真的 `passed` 才算数。
 * 2. **见证搜索**（`rescuedByWitnessSearch`，开关打开时）：坐标整体不合格时按题设搜一组候选。
 *
 * 补建排在前面，因为它比搜索便宜、而且是确定性的；它救不回来时**原样交回第一遍**，下面那条
 * 照旧按自己的开关决定要不要跑。
 *
 * 开关关着、又不需要补建时（缺省），这个函数就是 `compileOnce(input, context).result` ——
 * 与改动之前逐字相同；`planCompiler.offPath.golden.test.ts` 钉住这一点（含"off 路径上不存在
 * `materialisedActions`"）。
 */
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
   * **折角剪裁**（2026-10-17 用户截图）：模型坐标已经通过核验时，默认路径不会再走救援。
   * 但 `solid.fold` 只追加折片、不会把折走的角从宿主面上拿走 —— 画面于是同时有平放的 AEF
   * 和折起来的 PEF。这里把宿主面重写成五边形（A 保留为参考点），再编一遍；**只改可见拓扑**，
   * 题设仍由同一个核验器按最终坐标复核。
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
   * **只对核验复跑一次语法展开**（2026-10-19，solid-32 现场）：`AB=AA₁=2` 这类链式
   * 相等、`△ABC是边长为3的等边三角形` 这类缩写，解析器本身不展开；模型坐标可能是对的，
   * 却因为条件没读全而显示“未核验”。这里用展开后的题面重新编译/核验一次，
   * 只接受 `passed`，不改变原文与 span。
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
   * **结构清洗**（2026-10-19，任务 P1-3）：先修顺序，再把非法折角按 90° 安全默认回填，
   * 然后才编译。旧路径把“顺序”和“折角”分成两次救援，第一处修好后第二处仍会挡住整轮。
   */
  const structural = rescueWithStructuralRepairs(context, first)
  if (structural !== null) return structural
  const sortedRings = rescueWithSortedFaceRings(context, first)
  if (sortedRings !== null) return sortedRings
  /**
   * **线段引用了还没建出来的点**（2026-10-17 评测现场）：模型把 `EF` 排在了
   * `bound E/F` 之前。移动它到末尾重编一次 —— 只动顺序，不改字段。
   */
  const reordered = rescueWithSegmentOrder(context, first)
  if (reordered !== null) return reordered
  const materialised = rescueWithMaterialisedPoints(context, first)
  if (materialised !== null) return materialised
  /**
   * **六条棱都给了的四面体**（2026-10-19，P1-1）：坐标由解析构造，不再让模型心算。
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
  /**
   * **题面说要折、计划里却没有折**：按题面补上那一笔（选项②，2026-10-15）。
   *
   * 排在折角反求**之前**是必须的：折角反求要有一笔 `solid.fold` 才谈得上反求它的角。
   * 顺序因此是「补点 → **补折** → 反求折角 → 见证搜索」。
   */
  const synthesised = rescueWithSynthesisedFold(context, first)
  if (synthesised !== null) return synthesised
  /**
   * **折角反求**排在见证搜索之前：它是**解析**的、确定的、也不吃候选预算（Task 12）。
   * 它同样"只救不抢"：第一遍通过了就一步都不动。
   */
  const solvedFold = rescueWithSolvedFoldAngle(context, first)
  if (solvedFold !== null) return solvedFold
  /**
   * **成熟路径默认可达**（T5.8，2026-10-24）：题面里确实有翻折、且能确定性地重建时，
   * 不该因为"实验性的广义见证搜索没开"而整条落空。开关的语义一直是"允许按题设做通用候选搜索"，
   * 不是"允许单次翻折"——把两者绑在一起，默认产品路径上就只能得到 `ok=false`（E7 的现场）。
   *
   * 顺序仍是"开关打开时广义搜索优先"（既有断言不被抢走）；开关关闭时，规范重建就是默认路径里唯一的救援。
   */
  if (context.diagramWitnessSearch !== true) {
    const foldConstruction = rescueWithFoldConstruction(context, first)
    return foldConstruction ?? first.result
  }
  const rescue = rescuedByWitnessSearch(context, first)
  if (rescue.status === "rescued") return rescue.result
  /**
   * **规范折片重建**放在最后**（2026-10-19 稳定性复跑）：前面的补折/折角反求/见证救援
   * 都能救时优先用它们；都救不回来时，再按题面比例 + 平面见证坐标从头重建折片。
   * 这样既有测试断言的 `synthesised-fold` / `witness.polyhedron` 路径不会被抢走。
   */
  const foldConstruction = rescueWithFoldConstruction(context, first)
  if (foldConstruction !== null) return foldConstruction
  /** 第 ③ 条纪律的**另一半**：救不回来时不但原样交回第一遍，还要**说清这组坐标是谁给的**。 */
  return rescue.status === "not-needed" ? first.result : labelModelCoordinates(first, rescue.reason)
}
