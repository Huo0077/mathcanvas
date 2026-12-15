import type { ConstraintType } from "@draw/dsl"

import type { DiagramObligation, DiagramObligationKind } from "../diagramObligations"

/** 形式证明出口声称支持哪些短目标：证明出口最危险的失效方式不是"证不出来"，而是把没证的东西说成证过了。 */

/** 证明出口的短目标种类（**封闭词表**）。 */
export type ProofGoalKind =
  | "parallel"
  | "perpendicular"
  | "linePlanePerpendicular"
  | "equalLength"
  | "midpoint"
  | "segmentRatio"
  | "collinear"
  | "coplanar"
  | "pythagorean"
  | "tangentSlope"
  | "lineInPlane"
  | "dihedral"

export const PROOF_GOAL_KINDS: readonly ProofGoalKind[] = [
  "parallel", "perpendicular", "linePlanePerpendicular", "equalLength", "midpoint", "segmentRatio",
  "collinear", "coplanar", "pythagorean", "tangentSlope", "lineInPlane", "dihedral"
]

/** 没有直接载体时，允许走一步显式推断：关键区别：这不是"别名"。 */
export interface ProofGoalInference {
  /** 先要证出来的那个目标。 */
  from: ProofGoalKind
  /** 那一步叫什么。**必须点名**（可搜索），不许写成一句"等价"。 */
  theorem: string
  /** 为什么它不是"同一个目标" —— 写给将来接后端的人看。 */
  note: string
}

export interface ProofGoalSupport {
  kind: ProofGoalKind
  /** 给人（与界面）看的一句话。 */
  description: string
  /**
   * **解析层**的载体：哪些 `DiagramObligationKind` 能承载这个目标。
   * **空数组 = 原话里读不出这种目标**（不代表整个仓库都表达不了它 —— 看下面那个字段）。
   */
  obligationKinds: readonly DiagramObligationKind[]
  /**
   * **约束层**的载体：哪些 `ConstraintType` 能承载这个目标。
   * 内核对它们既**判**又**投影**，所以它们是**真实存在的载体**，不是名义上的。
   */
  constraintTypes: readonly ConstraintType[]
  /**
   * **没有直接载体时的推断路线**（`pythagorean` 是唯一一个）。
   * 与上面两个载体字段的区别：载体是"文档/原话里能不能承载它"，这里是"**怎么把它证出来**"。
   */
  inference?: ProofGoalInference
  /** 是否在计划点名的**首批**短目标里。 */
  inFirstBatch: boolean
}

/**
 * 支持矩阵。
 *
 * `equilateral`（等边三角形）映射到 `equalLength`：等边就是三条边两两等长，
 * 作为证明目标与"两边等长"是同一类断言 —— 但**判据仍在内核**，这里只做分类，不做证明。
 */
/**
 * **消解路线**。留 `none` 这一档不是装饰：它是 fail-closed 的默认值 ——
 * 将来加了一个既没载体、也没推断路线的目标时，它会**如实返回 none**，而不是被当成"直接能判"。
 */
export type ProofGoalDischargeRoute =
  | { kind: "direct" }
  | { kind: "via-inference"; from: ProofGoalKind; theorem: string; note: string }
  | { kind: "none" }

export const PROOF_GOAL_SUPPORT: readonly ProofGoalSupport[] = [
  { kind: "parallel", description: "两条线平行", obligationKinds: ["parallel"], constraintTypes: ["parallel"], inFirstBatch: true },
  { kind: "perpendicular", description: "两条线垂直", obligationKinds: ["perpendicular"], constraintTypes: ["perpendicular"], inFirstBatch: true },
  /**
   * 线 ⊥ 平面（2026-10-10 由 `planePerpendicular` 改名而来）。 为什么必须改名：那是一个真实的错配
   * 解析层（`diagramObligations.ts`）里 `planePerpendicular` 这个 kind 是面 ⊥ 面 （`diagramVerification.ts`
   * 比的是两个法向量），而这条目标说的是线 ⊥ 面。
   */
  { kind: "linePlanePerpendicular", description: "线垂直于平面", obligationKinds: ["perpendicular"], constraintTypes: [], inFirstBatch: true },
  { kind: "equalLength", description: "两条线段等长（含等边三角形）", obligationKinds: ["equalLength", "equilateral"], constraintTypes: [], inFirstBatch: true },
  { kind: "midpoint", description: "某点是某线段的中点", obligationKinds: ["midpoint"], constraintTypes: [], inFirstBatch: true },
  { kind: "segmentRatio", description: "两条线段的比", obligationKinds: ["segmentRatio"], constraintTypes: [], inFirstBatch: true },
  { kind: "collinear", description: "若干点共线", obligationKinds: [], constraintTypes: ["collinear"], inFirstBatch: true },
  { kind: "coplanar", description: "若干点共面", obligationKinds: [], constraintTypes: ["coplanar"], inFirstBatch: true },
  {
    kind: "pythagorean",
    description: "勾股关系（两条直角边与斜边）",
    obligationKinds: [],
    constraintTypes: [],
    inFirstBatch: true,
    /** 裁决：走"判成 ⊥ 目标 + 用勾股定理那一步把结论接回来"。 */
    inference: {
      from: "perpendicular",
      theorem: "勾股定理及其逆定理",
      note: "对三点 X/Y/Z：`XY ⊥ YZ` ⟺ `|XY|² + |YZ|² = |XZ|²`。证明里必须先有 ⊥ 的结论，再用这一步接过去。**不许把勾股直接判成 ⊥** —— 那等于把这条推断藏进分类函数。"
    }
  },
  { kind: "dihedral", description: "二面角", obligationKinds: ["dihedral"], constraintTypes: [], inFirstBatch: false },
  /** 切线斜率 = 导数：解析层的 `tangentAt`（"在 `x=1` 处的切线"）是一条作图要求，它并没有断言"斜率等于导数"。 */
  { kind: "tangentSlope", description: "曲线在某点的切线斜率等于该点的导数（割线斜率的极限）", obligationKinds: ["tangentAt"], constraintTypes: [], inFirstBatch: true },
  /**
   * 线在平面内：平面内两点的连线仍在该平面内：载体只有约束层的 `coplanar`（"这些点共面"）；
   * 而这条目标说的是"该平面内两点连线仍在面内"—— 两者不是同一句话，所以这一栏的意思是"这类题设相关的可证明主张是这条"（与
   * `tangentSlope` 同一条口径）。
   */
  { kind: "lineInPlane", description: "平面内两点的连线在该平面内", obligationKinds: [], constraintTypes: ["coplanar"], inFirstBatch: true }
]

/**
 * **一次消解的结论**：命中了哪个目标，以及**这次消解有多确定**。
 *
 * `ambiguous` 不是装饰：解析层的 `perpendicular` / `parallel` 各承载两种读法
 * （线⊥线 vs 线⊥面、线∥线 vs 线∥面），只给 kind 时不能真的"判"出是哪一个。
 * 把这件事写在返回值里，是为了让调用方**看见**它、必要时改用 `declaredProofGoalForObligation`。
 */
export interface ProofGoalResolution {
  goal: ProofGoalKind
  support: ProofGoalSupport
  /** 只按 kind 消解时，这个 kind 是否承载多种读法（`true` = 这个答案只是**记录的默认读法**）。 */
  ambiguous: boolean
  /** 为什么歧义 / 该怎么进一步消解（给人与日志看）。 */
  note: string
}

const AMBIGUOUS_CARRIERS: Record<string, string> = {
  perpendicular: "解析层的 `perpendicular` 同时承载「线⊥线」（2+2 个点名）与「线⊥面」（2+3..6 个点名）；只按 kind 消解时这里返回的是**线⊥线**，要按题设形状消解请用 `declaredProofGoalForObligation`。",
  parallel: "解析层的 `parallel` 同时承载「线∥线」与「线∥面」；只按 kind 消解时这里返回的是**线∥线**，要按题设形状消解请用 `declaredProofGoalForObligation`。"
}

/** 这条题设种类算不算一个"已声明的短目标" —— 证明出口升级证据状态前必须过的门。 */
export function declaredProofGoal(obligationKind: string): ProofGoalResolution | null {
  for (const support of PROOF_GOAL_SUPPORT) {
    if (!support.obligationKinds.includes(obligationKind as DiagramObligationKind)) continue
    if (!support.inFirstBatch) return null
    const note = AMBIGUOUS_CARRIERS[obligationKind]
    return { goal: support.kind, support, ambiguous: note !== undefined, note: note ?? "" }
  }
  return null
}

/**
 * **按题设的形状消解目标**（点名个数 = 解析层已经用来分辨读法的那件事）。
 *
 * 为什么需要它：`perpendicular` 与 `parallel` 这两种 kind **各自承载两种题设**
 * （线与线 / 线与平面）。解析层读的是同一批正则，差别只在**点名分组**；
 * `diagramVerification` 也是按同一件事分流的（`planeCount = vertices.length - 2`）。
 * 所以这里是那条**已有口径**的第二处使用，不是新发明一套判读法。
 *
 * **读不出来的读法如实返回 `null`**：
 * - 线∥面：今天**没有**证明模板（缺口①），不许借"线∥线"的目标；
 * - 面⊥面（`planePerpendicular` 这个 kind）：也**没有**模板，且它与"线⊥面"不是一回事；
 * - 点名个数既不是 4 也不是 ≥5 的（例如 3 个）：形状不完整，**不猜**。
 */
export function declaredProofGoalForObligation(
  obligation: Pick<DiagramObligation, "kind" | "targets">
): ProofGoalResolution | null {
  const { kind, targets } = obligation
  if (kind === "perpendicular" || kind === "parallel") {
    const word = kind === "perpendicular" ? "⊥" : "∥"
    if (targets.length === 4) return declaredProofGoal(kind)
    if (targets.length >= 5) {
      if (kind === "parallel") return null // 线∥面：没有模板，不许借线∥线的目标。
      return declaredProofGoalForGoal("linePlanePerpendicular", `解析层把它读成"线${word}面"（点名 ${targets.length} 个 = 线段 2 + 平面 3..6）。`)
    }
    return null
  }
  return declaredProofGoal(kind)
}

/** 直接按**目标**取一次消解结论（形状已经判清时用；目标不在词表里 ⇒ `null`）。 */
export function declaredProofGoalForGoal(goal: ProofGoalKind, note = ""): ProofGoalResolution | null {
  const support = PROOF_GOAL_SUPPORT.find((entry) => entry.kind === goal)
  if (support === undefined || !support.inFirstBatch) return null
  return { goal: support.kind, support, ambiguous: false, note }
}

/**
 * **同一条门，从约束层问一遍**（`ConstraintType`）。
 *
 * 需要它是因为"共线 / 共面"这两个目标**只有约束层载体**：原话读不出来，但文档里可以持久化
 * 这两条约束，而内核既判又投影。少了这个入口，那两个目标会被错判成"表达不出来"。
 */
export function declaredProofGoalForConstraint(constraintType: string): { goal: ProofGoalKind; support: ProofGoalSupport } | null {
  for (const support of PROOF_GOAL_SUPPORT) {
    if (!support.constraintTypes.includes(constraintType as ConstraintType)) continue
    if (!support.inFirstBatch) return null
    return { goal: support.kind, support }
  }
  return null
}

/** 在首批里、但**解析层读不出来**的目标（要靠约束层或扩解析层，**不等于**整个仓库表达不了）。 */
export function firstBatchGoalsWithoutObligationCarrier(): ProofGoalKind[] {
  return PROOF_GOAL_SUPPORT
    .filter((support) => support.inFirstBatch && support.obligationKinds.length === 0)
    .map((support) => support.kind)
}

/**
 * 在首批里、**一处载体都没有**的目标 —— 这才是"真的需要裁决"的那一份。
 *
 * 第一版把它和上面那个混成了一个函数，于是把"只有约束层载体"的共线/共面也算成了"表达不出来"。
 */
/**
 * **这个目标怎么被消解**：直接判，还是要多走一步显式推断？
 *
 * 接后端的人需要它回答两个不同的问题：**要不要为它准备一个判定器**（`direct`），
 * **还是要在证明里多写一步**（`via-inference`）。
 */
export function proofGoalDischargeRoute(kind: ProofGoalKind): ProofGoalDischargeRoute {
  const support = PROOF_GOAL_SUPPORT.find((entry) => entry.kind === kind)
  if (support === undefined) return { kind: "none" }
  if (support.obligationKinds.length > 0 || support.constraintTypes.length > 0) return { kind: "direct" }
  if (support.inference !== undefined) {
    return { kind: "via-inference", from: support.inference.from, theorem: support.inference.theorem, note: support.inference.note }
  }
  return { kind: "none" }
}

/** 在首批里、**一条路线都没有**的目标（既没有直接载体，也没有推断路线）。今天**是空的**。 */
export function firstBatchGoalsWithoutAnyRoute(): ProofGoalKind[] {
  return PROOF_GOAL_SUPPORT
    .filter((support) => support.inFirstBatch && proofGoalDischargeRoute(support.kind).kind === "none")
    .map((support) => support.kind)
}

export function firstBatchGoalsWithoutAnyCarrier(): ProofGoalKind[] {
  return PROOF_GOAL_SUPPORT
    .filter((support) => support.inFirstBatch && support.obligationKinds.length === 0 && support.constraintTypes.length === 0)
    .map((support) => support.kind)
}
