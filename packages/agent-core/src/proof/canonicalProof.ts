import type { PremiseBridgeGoal } from "./proofPremiseBridge"

/** 系统按类给出的证明正文（canonical proof body）。 */

export interface CanonicalProof {
  /** 直接进生成文件 `:= by` 那一段的正文（**原样照抄**）。 */
  body: string
  /** 给人看的一句话：这份正文是怎么来的、它凭什么成立。 */
  note: string
}

const LINE_PLANE_BODY = [
  "rw [Submodule.mem_orthogonal']",
  "intro y hy",
  "induction hy using Submodule.span_induction with",
  "| mem z hz =>",
  "    rcases hz with rfl | rfl",
  "    · simpa using h1",
  "    · simpa using h2",
  "| zero => simp",
  "| add x y hx hy ihx ihy => rw [inner_add_right, ihx, ihy, add_zero]",
  "| smul a x hx ih => rw [inner_smul_right, ih, mul_zero]"
].join("\n")

const TANGENT_BODY = "exact hasDerivAt_iff_tendsto_slope.mp h"

/**
 * **按目标给出正文**；这一类没有系统正文时返回 `null`（调用方据此如实报"没有正文"，**不猜**）。
 */
export function canonicalProofBody(goal: PremiseBridgeGoal): CanonicalProof | null {
  if (goal.goalKind === "linePlanePerpendicular") {
    return {
      body: LINE_PLANE_BODY,
      note: "判定定理那一类的正文由**系统**给出（对生成子空间做归纳；`h1` / `h2` 就是生成文件里那两个前提名），不是模型写的。"
    }
  }
  if (goal.goalKind === "perpendicular") {
    return {
      body: `simpa [inner_eq_zero_symm] using hu (${goal.lineB.second} - ${goal.lineB.first}) hv`,
      note: "性质定理那一类的正文由**系统**给出（`ᗮ` 给的方向与结论相反，所以要带 `inner_eq_zero_symm`；目标线那一段要写成生成文件里真有的表达式），不是模型写的。"
    }
  }
  if (goal.goalKind === "lineInPlane") {
    return {
      body: `have h : ${goal.line.second} - ${goal.line.first} = (${goal.line.second} - ${goal.planePoints[0]}) - (${goal.line.first} - ${goal.planePoints[0]}) := by abel
rw [h]
exact Submodule.sub_mem _ h2 h1`,
      note: "线在平面内那一类的正文由**系统**给出（把连线方向拆成「两个端点各自减去基点」再交给子空间的 `sub_mem`；**每一行都不带内部缩进**（适配器会给每行统一加两个空格；第一行带 0、后几行带 2 会让后几行被算进 `have` 的证明块里，实测真跑报 `unsolved goals` + 语法错）），不是模型写的。"
    }
  }  if (goal.goalKind === "tangentSlope") {
    return {
      body: TANGENT_BODY,
      note: "切线/导数那一类的正文由**系统**给出（mathlib 里现成的那一步：`hasDerivAt_iff_tendsto_slope`），不是模型写的。"
    }
  }
  return null
}
