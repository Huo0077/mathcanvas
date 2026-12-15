import type { SolidShapeSpec, Vector3 } from "@draw/geometry-kernel"

import type { ClaimEvidence } from "../claimEvidence"
import type { ObligationIR } from "../obligationIR"
import type { Relation } from "../relations"

/**
 * 见证搜索的契约（N2 子任务 2b；计划 N2 的 `Interfaces`）。 这里只放形状，不放任何判定：搜索怎么排候选、怎么验、怎么分类都在
 * `solver/witnessSearch.ts`；纯几何构造与残差在内核 `witness/`；证据词表在 N1 的 `claimEvidence.ts`。
 */
export interface PolyhedronWitness {
  vertices: Vector3[]
  /** 顶点名，与题面一致；关系表按下标约定引用（`v0`、`v1`…）。 */
  names: string[]
  /** 面环，元素是 `vertices` 的下标。 */
  faces: number[][]
  /** 辅助点：不在多面体拓扑里、但题面点名了的点（对角线交点 `O`）。 */
  auxiliaryPoints?: readonly WitnessAuxiliaryPoint[]
}

/** 辅助点的来源：落在哪条线段上、参数多少。 */
export interface WitnessAuxiliaryPoint {
  name: string
  point: Vector3
  hostEdge: readonly [string, string]
  parameter: number
  /** 用户看得懂的来源（"AC 与 BD 的交点"）。 */
  source: string
}

/** 首批图形族。`polyhedron` 表示"任意多面体"，它的坐标只能由调用方给出（见下）。 */
export type WitnessShapeKind = "polyhedron" | "prism" | "pyramid" | "frustum" | "planar-figure"

export interface WitnessSearchInput {
  /** 题设：N1 的统一 IR，而不是裸的 `GeometryObligation[]`。 */
  obligations: ObligationIR
  shape: WitnessShapeKind
  /**
   * **调用方给出的形状描述**（可选）。
   *
   * 有它时搜索层**不再自己从题面推形状**（那是入口语法 S6 的活），直接按 spec 枚举自由标量、
   * 交给内核 `constructShapeFromSpec` 构造 —— 这正是"四层共读一份 spec"要走的那条路。
   * 台体（S4）今天就走它：题面里**没有**"侧棱 ⊥ 底面"那种能把底环与拉伸读出来的句子。
   *
   * 它必须与 `shape` 一致，不一致时**明确拒绝**（不猜）。没有它时行为与从前逐字相同。
   */
  spec?: SolidShapeSpec
  /** 确定性种子：同一 seed 必须给出同一顺序、同一结果（R26）。 */
  seed: number
  /** 候选数上限：真的生效（在候选之间检查），耗尽时如实报"没试完"。 */
  maxCandidates: number
  /** 预算（毫秒）：真的生效（每个候选之前检查），耗尽时如实报超时，不许写成"不存在见证"。 */
  timeoutMs: number
}

/**
 * 三值结果（R25：**不新增第四个值**）。
 *
 * 原因落在 `ClaimEvidence.status` 上（`timeout` / `inconsistent` / `unknown`），
 * 机器可读的原因码落在 `failures` / `reasons` 的每条前缀上。
 */
export type WitnessSearchResult =
  | { status: "verified_instance"; candidate: PolyhedronWitness; evidence: ClaimEvidence; assumptions: string[] }
  | { status: "no_witness"; evidence: ClaimEvidence; failures: readonly string[] }
  | { status: "unverified_instance"; evidence: ClaimEvidence; reasons: readonly string[] }

/**
 * **机器可读的原因码**（R25：`failures` / `reasons` 里必须有码）。
 *
 * 只有一张表：调用方按前缀分流，不许再按文案做字符串匹配 ——
 * 文案会改，码不会。逐条题设的失败**不加新码**，用原话 `sourceText` 作键
 *（`ClaimEvidence.residuals` 也是这套键，两边自然对得上）。
 */
export const WITNESS_SEARCH_CODES = {
  /** 同一条线段被给了两个长度（题设自相矛盾，冲突证据直接可查）。 */
  contradictoryGiven: "contradictory-obligations",
  /** 线段两个端点都在它自称垂直的平面内。 */
  contradictoryLinePlane: "contradictory-line-plane",
  /** 从题设推不出这一族需要的结构（底面环 / 顶点 / 垂足）。 */
  unsupportedShape: "unsupported-shape",
  /** 任意多面体的坐标必须由调用方给出，搜索器不凭空造。 */
  requiresCandidates: "requires-candidates",
  /** 题设里有一条判性不是 `supported` 的 claim：不能按"已核验"处理。 */
  unjudgeable: "unjudgeable-obligation",
  /** 统一核验器对某条题设给不出读数（点名缺失 / 退化 / 算不出角度）。 */
  unverified: "unverified-obligation",
  /** 候选上限用完，后面还有候选没试 —— 不是"题设不成立"。 */
  candidateCapExhausted: "candidate-cap-exhausted",
  /** 预算耗尽（R25：必须写成"在预算内没有找到"）。 */
  budgetTimeout: "budget-timeout",
  /** 所有候选都在构造期被拒，没有得到任何可核验的坐标。 */
  noCandidateConstructed: "no-candidate-constructed",
  /** 有候选通过了几何构造，但没有一个满足全部可判题设。 */
  noCandidateVerified: "no-candidate-verified",
  /** 逐条题设的失败说明（后面接原话）。 */
  failedGiven: "failed-given",
  /** 内核 `buildFromPoints` 拒掉了候选拓扑（绕向 / 共面 / 零体积…）。 */
  topologyRejected: "topology-rejected",
  /** 候选没能通过既有编译路径落成文档。 */
  materialisationFailed: "materialisation-failed",
  /**
   * 2a 给出的 `buildOrder` 不是恒等映射（R34 / M7）。
   *
   * `faces` 与 `points` 共用同一套下标空间，这件事的前提正是"`buildOrder` 恒等"；
   * 前提一破，面环与重排后的顶点就会错位 —— 那未必立刻非法（可能只是换了一只多面体），
   * 所以宁可在这里拒绝，也不静默按一个可能不成立的假设继续。
   */
  buildOrderNotIdentity: "unexpected-build-order"
} as const

export type WitnessSearchCode = (typeof WITNESS_SEARCH_CODES)[keyof typeof WITNESS_SEARCH_CODES]

/** 既有 polyhedron 候选的筛选与排序（R13：这段逻辑的唯一实现）。 */
export interface PolyhedronWitnessSelectionInput {
  candidates: readonly PolyhedronWitness[]
  relations: readonly Relation[]
}

export type PolyhedronWitnessSelection =
  | { status: "selected"; candidate: PolyhedronWitness; index: number; considered: string[] }
  | { status: "none"; considered: string[] }

/** Typed construction DAG summary handed between planner, intent compiler, and solver layers (T06). */
export interface DrawingIntentContractSummary {
  requiredEntityIds: string[]
  executionOrderIds: string[]
  dagValid: boolean
}

/** Parameterized solid construction & topology metadata (T09). */
export interface SolidConstructionEvidence {
  kind: "right_prism" | "oblique_prism" | "foot_pyramid" | "tetrahedron_branch" | "polyhedron" | "open_surface"
  topologyVerified: boolean
  branchTag?: "positive" | "negative" | string
  auxiliaryPointIds?: readonly string[]
}
