import { isInvariantRequest } from "./invariantRequest"
import type { PolyhedronWitness } from "./solver/solverContracts"
import { selectPolyhedronWitness } from "./solver/witnessSearch"
import { rejectedSelection, selectWitnessWithoutSearch, symbolicSelection, type WitnessRequest, type WitnessSelection } from "./witnessSelection"

/** 欠定题目的特值选择：兼容 facade：这个文件现在只做两件事。 */

/**
 * 叶子模块的整份对外表面直接透出（`WitnessKind` / `WitnessRequest` / `WitnessSelection` /
 * `validateTriangleWitness` / `firstAcceptableTriangle` …）：搬迁之前这些名字都在本文件里，
 * `underdetermined.test.ts` 与 `@draw/agent-core` 的 barrel 都按老位置 import，所以一个都不能少。
 */
export * from "./witnessSelection"

export type { PolyhedronWitness }

export { isInvariantRequest }

/**
 * 多面体：候选来自 `request`，这里只做转调：与其它族的关键区别：其它族的候选是常量表（`witnessTriangleCandidates`），而"四棱锥满足 PA ⊥ 底面"这组坐标不可能预置 —— 它取决于题面。
 */
function selectPolyhedron(request: WitnessRequest & { kind: "polyhedron" }): WitnessSelection {
  const considered: string[] = []
  /**
   * **符号优先**（规格 §6.3 的硬要求）：任务要求普遍证明或动态参数时，连候选都不挑。
   * 这一段与叶子模块的第一段是同一条规则、同一份文案（`symbolicSelection`），
   * 只是 polyhedron 的分支不能整体转调叶子（它要编译器），所以在这里按同样的顺序重放一次。
   */
  if (isInvariantRequest(request.prompt)) {
    considered.push("symbolic: 题目要求任意/恒定，保留符号参数。")
    return symbolicSelection("polyhedron", considered)
  }

  const selection = selectPolyhedronWitness({ candidates: request.candidates ?? [], relations: request.relations ?? [] })
  considered.push(...selection.considered)
  if (selection.status === "none") return rejectedSelection("polyhedron", "no_acceptable_witness", "没有候选能同时满足题面关系与几何合法性。", considered)
  const candidate = selection.candidate
  const described = candidate.names
    .map((name, position) => `${name}(${candidate.vertices[position].x}, ${candidate.vertices[position].y}, ${candidate.vertices[position].z})`)
    .join("、")
  return {
    status: "witness",
    value: { kind: "polyhedron", ...candidate },
    assumption: {
      id: "witness:polyhedron",
      text: `题目没有给定具体尺寸，以下为系统选取的一组示例值（满足题面全部关系，可在属性栏修改）：${described}。`,
      kind: "witness",
      value: candidate,
      overridable: true,
      path: "witness.polyhedron"
    },
    considered,
    diagnostics: []
  }
}

/**
 * **挑一个满足显式约束、非退化、非特殊、尽量小的特值**（规格 §6.3）。
 *
 * `polyhedron` 需要搜索器（因此需要编译器）⇒ 留在本文件的 `selectPolyhedron`；
 * 其余族整段转调叶子模块 `witnessSelection.ts`。两边的顺序完全一致：
 * 符号优先 → 显式约束 → 候选表。
 */
export function selectWitness(request: WitnessRequest): WitnessSelection {
  if (request.kind === "polyhedron") return selectPolyhedron({ ...request, kind: "polyhedron" })
  return selectWitnessWithoutSearch({ ...request, kind: request.kind })
}
