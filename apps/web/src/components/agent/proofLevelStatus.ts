import { PROOF_BACKEND_REVIEW_FIELDS, PROOF_BACKEND_REVIEWS, WIRED_PROOF_BACKENDS, type ClaimEvidenceStatus, type ProofCheckStatus, type ProofReviewVerdict } from "@draw/agent-core"

/** 「证明级别」这一档今天到底是什么状态：界面上最容易腐烂的一句话是"当前不支持形式证明"。 */

/**
 * 界面上要说的三个**词**。
 *
 * 数字与名单从**值**推导；词用**类型**钉住：`ClaimEvidenceStatus` / `ProofCheckStatus` /
 * `ProofReviewVerdict` 里改了名（或删了这一档），`typecheck` 会红 ——
 * 而不是让界面继续说一个已经不存在的词。
 */
const FORMALLY_PROVED: ClaimEvidenceStatus = "formally_proved"
const CHECK_VERIFIED: ProofCheckStatus = "verified"
const REVIEW_PASSED: ProofReviewVerdict = "passed"

/** 决定"这一档今天是什么状态"的**全部**事实。两个字段都来自包根导出，没有第三个来源。 */
export interface ProofLevelFacts {
  /** 真正接进这个构建的后端名（`WIRED_PROOF_BACKENDS`）。 */
  wired: readonly string[]
  /** 交过审查记录的后端条数（`PROOF_BACKEND_REVIEWS.length`）—— 不等于"接上了几个"。 */
  reviewedCount: number
}

/**
 * 这一档的状态与要说的话。
 *
 * **话里的每个数字与名单都是推出来的**（`facts` 的两个字段，或那份审查栏契约的长度），
 * 没有一句把结论写死；涉及的**词**另有类型钉着。见 `describeProofLevel`。
 */
export interface ProofLevelStatus {
  wiredCount: number
  reviewedCount: number
  /** 今天这个构建里，一条 claim 有没有可能升到 `formally_proved`。 */
  reachable: boolean
  heading: string
  lines: string[]
}

/**
 * 本构建的真实事实（在模块加载时取一次，就是那两份包根导出**本身**，不是副本）。
 * 界面侧**唯一**的读取点：`ProofLevelNotice` 的缺省值走这里。
 */
export const PROOF_LEVEL_CURRENT: ProofLevelFacts = {
  wired: WIRED_PROOF_BACKENDS,
  reviewedCount: PROOF_BACKEND_REVIEWS.length
}

/**
 * 把事实说成人话：这里没有任何一个数字或名字是手写下来的：要么来自 `facts`（后端个数、后端名、审查记录条数），
 * 要么来自包根那份审查栏契约的长度。
 */
export function describeProofLevel(facts: ProofLevelFacts): ProofLevelStatus {
  const wiredCount = facts.wired.length
  const reviewedCount = facts.reviewedCount
  // 审查栏数**从契约推导**：手写"十栏"就是在赌那份契约不再增删。
  const requiredReviewFields = PROOF_BACKEND_REVIEW_FIELDS.length

  if (wiredCount === 0) {
    return {
      wiredCount,
      reviewedCount,
      reachable: false,
      heading: "形式证明这一档：当前没有接入任何形式证明后端",
      lines: [
        `接上的形式证明后端 ${wiredCount} 个（交过审查记录的后端 ${reviewedCount} 个）。`,
        // 后果必须说出来：只说"没有接"读起来像一句免责声明，用户不会知道它意味着什么。
        `后果：本条的证明级别不可能升到 ${FORMALLY_PROVED}；能给的只是一个实例的核验 —— 这一组示例值满足题设，不等于题设普遍成立。`,
        `要接上一个后端，得先交一份 ${requiredReviewFields} 栏填齐、结论为 ${REVIEW_PASSED} 的审查记录：名字写进名单不算接上。`
      ]
    }
  }

  const lines = [
    `接上的后端：${facts.wired.join("、")}。`,
    // **刻意不逐项列举"输入绑定了哪几栏"**：那份清单会是 `ProofInput` 的第二份副本，
    // 契约一增删就腐烂（与写死"十栏"同型，复核 I1）。要说清单，去读那份契约本身 ——
    // 这里只说"全部绑定项"，既不丢信息也不留一份会过期的抄本。
    `只有后端回 ${CHECK_VERIFIED}、且产物与本条 claim 与这份输入的全部绑定项都吻合时，本条才会升到 ${FORMALLY_PROVED}。`
  ]
  if (reviewedCount > wiredCount) {
    lines.push(`交过审查记录的后端共 ${reviewedCount} 个，其中 ${wiredCount} 个结论为 ${REVIEW_PASSED} —— 其余的没有接上。`)
  }
  return { wiredCount, reviewedCount, reachable: true, heading: `形式证明这一档：本构建接上了 ${wiredCount} 个形式证明后端`, lines }
}
