import type { ClaimEvidenceStatus } from "../claimEvidence"
import { canonicalContentHash } from "../hashing"
import type { ProofGoalKind } from "./proofGoals"
import { isReviewPassed, PROOF_BACKEND_REVIEWS } from "./proofBackendReview"

/**
 * 形式证明出口的边界：计划原文的判据是：`verified_instance` / `sampled` 不能变成
 * `formally_proved`；伪造、缺字段、版本不匹配的产物一律拒绝。
 */

/**
 * 这个构建里真正接上的证明后端（今天是空）。 为什么必须有这张名单（上一版漏掉的那一环） 上一版只校验产物的形状、版本与绑定 —— 而一份手工编的产物可以把这些都满足：
 * `backend.name` 写 `lean4`、`proof` 里放一段字符串、`result.status` 写 `verified`。
 */
export const WIRED_PROOF_BACKENDS: readonly string[] = PROOF_BACKEND_REVIEWS
  .filter((review) => isReviewPassed(review))
  .map((review) => review.name)

export interface ProofVerifyOptions {
  /**
   * 允许哪些后端。**缺省就是"一个都没接"**（`WIRED_PROOF_BACKENDS`），
   * 于是今天任何 `verified` 产物都过不去。测试可以注入一个假后端来验"这条路本身是通的"。
   */
  wiredBackends?: readonly string[]
}
/** 产物格式版本。**不匹配就拒**，不做"兼容猜测"。 */
export const PROOF_ARTIFACT_VERSION = 1

/** 后端自己的判定。**只有 `verified` 能让一条 claim 升到 `formally_proved`。** */
export type ProofCheckStatus = "verified" | "failed" | "unsupported" | "timeout"
export const PROOF_CHECK_STATUSES: readonly ProofCheckStatus[] = ["verified", "failed", "unsupported", "timeout"]

export interface ProofBackendIdentity {
  /** 后端名（例如 `lean4` / `newclid`）。空名字一律拒 —— 说不清是谁证的不算证。 */
  name: string
  version: string
}

export interface ProofArtifact {
  version: number
  /** 这份产物证明的是**哪一条** claim。 */
  claimId: string
  /** 它是对**哪一份输入**证出来的（见 `proofInputHash`）。输入变了，产物就失效。 */
  inputHash: string
  backend: ProofBackendIdentity
  /** 后端自己的证明正文。本模块**不解释**它。 */
  proof: string
  result: { status: ProofCheckStatus; detail: string }
}

/** 调用方期望这份产物证明什么。**三个字段都必须给** —— 见文件头"为什么必须带 expectation"。 */
export interface ProofExpectation {
  claimId: string
  inputHash: string
  /**
   * 这条 goal 属于哪个**已声明**的短目标（`proofGoals.ts` 的封闭词表）。
   *
   * **`null` 表示"它不在我们声称支持的首批里"**，此时无论产物多合法都**不许**升级 ——
   * 这就是"表外目标绝不变成 `formally_proved`"那条判据的落点。刻意不做成可选参数：
   * 调用方**必须**显式回答这个问题，而不是靠默认值蒙过去。
   */
  goalKind: ProofGoalKind | null
}

export type ProofRejectionCode =
  /** 根本不是对象（模型直接给了一句话 / 一个数组）。 */
  | "not-an-object"
  /** 缺必需字段。 */
  | "missing-field"
  /** 字段类型不对。 */
  | "wrong-type"
  /** `result.status` 不在四个结局里。 */
  | "unknown-status"
  /** 产物版本与本模块不一致。 */
  | "version-mismatch"
  /** 声称 `verified` 却拿不出正文。 */
  | "empty-proof"
  /** 声称 `verified` 却说不清是哪个后端（空名字）。 */
  | "unnamed-backend"
  /** 产物证明的是另一条 claim。 */
  | "claim-mismatch"
  /** 产物是对另一份输入证出来的 —— 输入变了，它就不再证明这件事。 */
  | "input-mismatch"
  /** 这条 goal 不在我们声称支持的首批短目标里（`proofGoals.ts`）—— 表外目标绝不升级。 */
  | "undeclared-goal"
  /** 产物自称来自一个**没有接进这个构建**的后端：形状再合格也不等于真的验过。 */
  | "backend-not-wired"
  /** 产物自身合法，是**后端**报的 failed / unsupported / timeout。 */
  | "backend-verdict"

export interface ProofRejection {
  code: ProofRejectionCode
  detail: string
}

export interface ProofVerification {
  status: ProofCheckStatus
  /** `verified` 时为空；其余情况逐条说明。 */
  reasons: ProofRejection[]
  /** 只有结构、版本、绑定**全部**通过时才是那份产物；否则 `null`。 */
  artifact: ProofArtifact | null
}

/** `proofInputHash` 的入参。**每一栏都是"这份证明到底在说什么"的一部分**，不是可选的修饰。 */
export interface ProofInput {
  /** 题设原话（用户的原始表述）。 */
  prompt: string
  /** 这条 claim 的原话（不是 id —— id 会因为重新编号而漂移，原话不会）。 */
  claimSourceText: string
  /** 这条 goal 属于哪一类短目标（可选：`proofGoals.ts` 的词表项）。 */
  goal?: string
  /**
   * **系统替用户定的假设**（`witnessSearch` 那条 `assumptions`：多给了一条约束、把某个自由点钉在
   * 示例坐标上等等）。**必绑**，理由见下面 `proofInputHash` 的注释。
   */
  assumptions?: readonly string[]
  /**
   * **被证明的那条命题本身**（适配器由 IR 生成的命题原文，例如 Lean 里那句 `theorem ... : ...`）。
   * **必绑**，理由见下面 `proofInputHash` 的注释。今天没有适配器，所以它是可选的 ——
   * 但**接后端的那一天，适配器必须传它**，否则第一批产物的绑定就是松的。
   */
  statement?: string
}

/**
 * 证明输入的指纹：题设原话 + 这条 claim 的原话 + 目标 + 系统替你定的假设 +被证明的那条命题原文。不绑文档内容指纹（坐标 / 形状
 * / 标签）。
 */
export function proofInputHash(input: ProofInput): string {
  return canonicalContentHash({
    prompt: input.prompt,
    claim: input.claimSourceText,
    goal: input.goal ?? null,
    assumptions: [...new Set(input.assumptions ?? [])].sort(),
    statement: input.statement ?? null
  })
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function reject(status: ProofCheckStatus, code: ProofRejectionCode, detail: string): ProofVerification {
  return { status, reasons: [{ code, detail }], artifact: null }
}

/**
 * **校验一份产物**：形状 → 版本 → 绑定 → 后端判定。
 *
 * 只要任何一步不过，返回的 `artifact` 就是 `null` —— 调用方拿不到"半个产物"去贴到别处。
 * 输入来自不可信的一侧（模型），所以这里**不抛异常**：坏形状退化成 `failed` + `reasons`。
 */
export function verifyProofArtifact(artifact: unknown, expectation: ProofExpectation, options: ProofVerifyOptions = {}): ProofVerification {
  const record = asRecord(artifact)
  if (record === null) return reject("failed", "not-an-object", "证明产物必须是一个对象。")

  for (const field of ["version", "claimId", "inputHash", "backend", "proof", "result"]) {
    if (!(field in record)) return reject("failed", "missing-field", `证明产物缺少字段 ${field}。`)
  }
  if (typeof record.version !== "number") return reject("failed", "wrong-type", "version 必须是数字。")
  if (typeof record.claimId !== "string" || typeof record.inputHash !== "string") {
    return reject("failed", "wrong-type", "claimId 与 inputHash 必须是字符串。")
  }
  if (typeof record.proof !== "string") return reject("failed", "wrong-type", "proof 必须是字符串。")

  const backend = asRecord(record.backend)
  if (backend === null || typeof backend.name !== "string" || typeof backend.version !== "string") {
    return reject("failed", "wrong-type", "backend 必须是 { name, version } 且两者都是字符串。")
  }
  const result = asRecord(record.result)
  if (result === null || typeof result.detail !== "string") {
    return reject("failed", "wrong-type", "result 必须是 { status, detail } 且 detail 是字符串。")
  }
  if (!PROOF_CHECK_STATUSES.includes(result.status as ProofCheckStatus)) {
    return reject("failed", "unknown-status", `result.status「${String(result.status)}」不在词表里：${PROOF_CHECK_STATUSES.join(" / ")}`)
  }
  const status = result.status as ProofCheckStatus

  /**
   * **表外目标绝不升级**：这一步与产物自身是否合法无关，所以放在绑定检查之前 ——
   * 一份"证明了别的东西"的产物会先撞上这条，报的是"这个目标我们不声称支持"，
   * 而不是让调用方误以为"产物有问题、但目标本身是支持的"。
   */
  if (expectation.goalKind === null) {
    return reject("failed", "undeclared-goal", "这条目标不在形式证明出口声称支持的首批短目标里（见 proofGoals.ts 的支持矩阵）：不许升级成 formally_proved。")
  }
  if (record.version !== PROOF_ARTIFACT_VERSION) {
    return reject("failed", "version-mismatch", `产物版本 ${record.version} 与本模块的 ${PROOF_ARTIFACT_VERSION} 不一致：不做兼容猜测。`)
  }
  if (record.claimId !== expectation.claimId) {
    return reject("failed", "claim-mismatch", `产物证明的是「${record.claimId}」，而这里是「${expectation.claimId}」。`)
  }
  if (record.inputHash !== expectation.inputHash) {
    return reject("failed", "input-mismatch", "产物是对另一份输入证出来的：输入变了，它就不再证明这件事。")
  }

  const verified: ProofArtifact = {
    version: record.version,
    claimId: record.claimId,
    inputHash: record.inputHash,
    backend: { name: backend.name, version: backend.version },
    proof: record.proof,
    result: { status, detail: result.detail }
  }

  if (status !== "verified") {
    // 产物自身合法，是**后端**说没证成 —— 如实转述，不替它加分也不替它减分。
    return { status, reasons: [{ code: "backend-verdict", detail: result.detail }], artifact: null }
  }
  if (backend.name.trim().length === 0) {
    return reject("failed", "unnamed-backend", "声称 verified 却说不清是哪个后端：没有名字的证明不算证明。")
  }
  if (record.proof.trim().length === 0) {
    return reject("failed", "empty-proof", "声称 verified 却拿不出证明正文。")
  }
  /**
   * **最后一道，也是最要紧的一道**：这个后端**接上了没有**。
   * 前面几条只能证明"这份产物长得像一份证明"；只有这一条问的是"我们真的跑过它吗"。
   */
  const wired = options.wiredBackends ?? WIRED_PROOF_BACKENDS
  if (!wired.includes(backend.name)) {
    return reject("failed", "backend-not-wired", `后端「${backend.name}」没有接进这个构建（当前接上的：${wired.length === 0 ? "一个都没有" : wired.join(" / ")}）：形状合格的产物不等于真的验过。`)
  }

  return { status: "verified", reasons: [], artifact: verified }
}

export interface ProofEvidenceOutcome {
  /**
   * 这条 claim 应该显示的**证据状态**。没有合格产物时**恒等于 `base`** ——
   * 这就是计划那条判据（`verified_instance` / `sampled` 不能变成 `formally_proved`）的落点。
   */
  status: ClaimEvidenceStatus
  verification: ProofVerification
}

/**
 * **把一条 claim 的证据状态升级成 `formally_proved`** —— 只有在该 claim 有一份
 * `verified`、且绑定到**同一份输入**的产物时才升。其余一切情况原样返回 `base`。
 *
 * 传进来的 `artifacts` 是不可信的一侧给的（可能是模型贴的），所以逐份校验；
 * 多份里只要有一份真通过就用它，一份都没有就带上**第一份失败的原因**（便于诊断）。
 */
export function evidenceStatusWithProof(
  base: ClaimEvidenceStatus,
  expectation: ProofExpectation,
  artifacts: readonly unknown[],
  options: ProofVerifyOptions = {}
): ProofEvidenceOutcome {
  let firstFailure: ProofVerification | null = null
  for (const artifact of artifacts) {
    const verification = verifyProofArtifact(artifact, expectation, options)
    if (verification.status === "verified") return { status: "formally_proved", verification }
    if (firstFailure === null) firstFailure = verification
  }
  return {
    status: base,
    verification: firstFailure ?? reject("unsupported", "backend-verdict", "没有任何与本条 claim、这份输入绑定的证明产物。")
  }
}

/** 发起一次证明时捕获的身份：一次真证明要跑几十秒到几分钟，而用户在这段时间里照样能改题、改图、撤销、切工作区、导入别的文档。 */
export interface ProofAttemptIdentity {
  /** 哪一份草稿（切工作区 / 导入别的文档都会换掉它）。 */
  draftId: string
  /** 被证明时那份文档的**内容哈希**（`canonicalContentHash`）。 */
  documentHash: string
  /** 版本号只留作显示（**判过期看哈希，不看它** —— 与画布证据同一条口径）。 */
  revision: number
  /** 目标 claim。 */
  claimId: string
  /** 目标句出自题面的哪一条原文条件。*/
  goalSourceId: string | null
  /** 命题一级的绑定（`proofInputHash`）。 */
  inputHash: string
  /** 实测的后端版本串（换了工具链就不是同一次证明）。 */
  backendVersion: string
}

export type ProofAttemptStaleKind =
  /** 台上换成了另一份草稿（切工作区 / 导入别的文档）。 */
  | "draft_replaced"
  /** 同一份草稿、内容变了（**改题 / 改图 / 撤销**）。 */
  | "document_changed"
  /** 目标 claim 换了。 */
  | "claim_replaced"
  /** 目标句的出处的原文条件换了。 */
  | "condition_replaced"
  /** 命题或假设变了（`inputHash`）。 */
  | "input_changed"
  /** 后端版本换了。 */
  | "backend_replaced"

export type ProofAttemptStaleness =
  | { stale: false; kind: "fresh" }
  | { stale: true; kind: ProofAttemptStaleKind; detail: string }

/** 这份迟到的结果还配不配升级现在这条 claim：`verifyProofArtifact` 判的是命题一级：这份产物证的是不是这条命题。 */
export function proofAttemptStaleness(attempt: ProofAttemptIdentity, live: ProofAttemptIdentity): ProofAttemptStaleness {
  if (live.draftId.length === 0 || attempt.draftId.length === 0 || attempt.draftId !== live.draftId) {
    return {
      stale: true,
      kind: "draft_replaced",
      detail: `这份证明是草稿 ${attempt.draftId || "（没绑上）"} 的，现在台上是 ${live.draftId || "（没有草稿）"} —— 它属于另一份文档，不能拿来升级这一条。`
    }
  }
  /**
   * **没绑上内容哈希 ⇒ 一律过期**（fail-closed）：那样才谈得上"这份结果说的是哪一张图"。
   * 反方向（绑了、而且一样）才是新鲜。
   */
  if (attempt.documentHash.length === 0) {
    return { stale: true, kind: "document_changed", detail: "这次尝试没有绑上被证明那份文档的内容哈希 —— 说不清它说的是哪一张图，所以不许据此升级。" }
  }
  if (attempt.documentHash !== live.documentHash) {
    return {
      stale: true,
      kind: "document_changed",
      detail: `证明跑的是内容 ${attempt.documentHash.slice(0, 12)}…（第 ${attempt.revision} 版），现在这张图是 ${live.documentHash.slice(0, 12)}… —— 改题/改图/撤销之后，这一轮的 claim 不能凭它升级（那条命题本身成不成立是另一句话，由输入绑定单独判）。`
    }
  }
  /**
   * 下面几栏**没捕获就不参与判定**（调用方拿不到就不许拿它当判据），
   * 但只要捕获到了、又对不上，就是过期。
   */
  if (attempt.claimId.length > 0 && live.claimId.length > 0 && attempt.claimId !== live.claimId) {
    return { stale: true, kind: "claim_replaced", detail: `这份产物绑的是 claim「${attempt.claimId}」，现在这条是「${live.claimId}」。` }
  }
  if (attempt.goalSourceId !== null && attempt.goalSourceId !== live.goalSourceId) {
    return { stale: true, kind: "condition_replaced", detail: `目标句当初出自题面的 ${attempt.goalSourceId}，现在是 ${live.goalSourceId ?? "（没有出处）"}。` }
  }
  if (attempt.inputHash.length > 0 && live.inputHash.length > 0 && attempt.inputHash !== live.inputHash) {
    return { stale: true, kind: "input_changed", detail: "命题或系统替你定的假设变了（inputHash 不同）—— 旧产物的那一步已经不在说同一件事。" }
  }
  if (attempt.backendVersion.length > 0 && live.backendVersion.length > 0 && attempt.backendVersion !== live.backendVersion) {
    return { stale: true, kind: "backend_replaced", detail: `这份产物来自后端版本「${attempt.backendVersion}」，现在是「${live.backendVersion}」—— 换了工具链就不是同一次证明。` }
  }
  return { stale: false, kind: "fresh" }
}
