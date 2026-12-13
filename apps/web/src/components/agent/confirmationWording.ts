import type { DiagramCheck, DiagramVerificationReport } from "@draw/agent-core"

/**
 * 核验那一条在确认面板上怎么念（2026-10-12 裁决 A；单独成模块的理由与`confirmationCounts.ts`
 * 相同：面板只导出组件，`react-refresh` 才能正确热替换它）。
 */
const GENERIC_ZERO_DEFECT = /^实测 \S+，题设要求 0。$/

export function describeCheckReason(check: Pick<DiagramCheck, "status" | "reason" | "expected" | "actual">): string {
  if (
    check.status === "failed" &&
    check.expected === 0 &&
    typeof check.actual === "number" &&
    GENERIC_ZERO_DEFECT.test(check.reason)
  ) {
    // 数字的五位有效数字**与编译器那句保持一致**（`diagramVerification.ts` 也是 `toPrecision(5)`），
    // 否则同一个偏差在两处显示成两个数。
    return `实测偏差 ${check.actual.toPrecision(5)}（这一类条件要求偏差归零）。`
  }
  return check.reason
}

/**
 * 每一条读数的证据等级怎么念：三种等级不是"可信度打分"，而是这条读数是怎么来的：代数判别式（不依赖采样分辨率）／数值求根 +
 * 独立回代／只有采样折线上的比较。
 */
export const EVIDENCE_LABEL: Record<NonNullable<DiagramCheck["evidence"]>, string> = {
  algebraic: "由代数判别式解出",
  "verified-numeric": "数值求根并独立回代",
  "plot-only": "只有采样折线上的比较"
}

export function describeCheckEvidence(check: Pick<DiagramCheck, "evidence">): string | null {
  return check.evidence === undefined ? null : EVIDENCE_LABEL[check.evidence]
}

/** 这一轮核验的范围怎么念：面板上"通过 2 / 失败 0 / 未核验 0"很容易被读成"这道题做对了"。 */
export const PROOF_SCOPE_LABEL: Record<DiagramVerificationReport["proofScope"], string> = {
  "figure-instance": "一个图形实例",
  "parameter-instance": "图上带参数取值的实例"
}

export const UNIVERSAL_CLAIMS_LABEL: Record<DiagramVerificationReport["universalClaims"], string> = {
  "not-proven": "图上成立不等于全称成立：这一轮没有证明任何「对所有参数 / 整个定义域都成立」的主张。"
}
