import { buildLayoutModel, buildPlanRequest, CAPABILITY_REGISTRY_REVISION, compilePlan, createBudget, SKILL_MANIFESTS, type DocumentHandle, type PlannerPort, type PlanRequest, type RunContext } from "@draw/agent-core"
import { createEmptyDocument } from "@draw/dsl"
import { contentFingerprint } from "@draw/scene-graph"

import { MODEL_PLANNER_SKILL_IDS } from "../agentRunner"
import { createLocalPlanner, localIntentSkillIds } from "../localPlanner"
import { AGENT_TASK_FIXTURES } from "./agentTaskFixtures"
import { evaluateAgentTask } from "./agentTaskJudge"
import { scoreAgentAttempts, type AgentEvalAttempt, type AgentEvalScorecard } from "./agentEvalRunner"
import { planOf } from "@draw/agent-core"

export interface OfflineEvalResult {
  mode: "deterministic_local"
  attempts: AgentEvalAttempt[]
  scorecard: AgentEvalScorecard
}

/**
 * 本通道请求哪些技能 —— 这是输入，不是形状（N4d）：请求的形状只有一处（`@draw/agent-core` 的
 * `buildPlanRequest`）；"这一轮请求了哪些技能"是每个调用方自己的决定，与 `agentRunner.
 */
export type RequestedSkillIds = (prompt: string) => readonly string[]

export const MODEL_PATH_SKILL_IDS: RequestedSkillIds = () => MODEL_PLANNER_SKILL_IDS
export const LOCAL_PLANNER_SKILL_IDS: RequestedSkillIds = (prompt) => localIntentSkillIds(prompt)

/** 技能清单 → 可用动作名（与 `agentRuntime.ts` 同一条口径：技能 id 先过清单，再从清单取动作）。 */
export function availableActionsFor(requestedSkillIds: readonly string[]): readonly string[] {
  return [...new Set(SKILL_MANIFESTS.filter((manifest) => requestedSkillIds.includes(manifest.id)).flatMap((manifest) => manifest.actionIds))]
}

/** 这一条尝试的 `PlanRequest`（N4d）：这里原来写的是 `plan({ userMessage: fixture. */
export function agentEvalPlanRequest(
  prompt: string,
  workspace: "geometry3d" | "cad",
  runId: string,
  document: ReturnType<typeof createEmptyDocument>,
  requestedSkillIds: readonly string[]
): PlanRequest {
  const handle: DocumentHandle = {
    projectId: "local",
    documentId: document.metadata.id,
    workspace,
    epoch: `epoch:${document.metadata.id}`,
    generation: document.revision,
    // 与题集通道同一条口径：句柄里的内容哈希是"这份文档在此刻长什么样"，不能留空。
    contentHash: contentFingerprint(document)
  }
  const run: RunContext = {
    runId,
    conversationId: runId,
    promptMessageId: `${runId}-prompt`,
    target: handle,
    sources: [],
    // 这一轮是**评测**在问，不是某一份用户配置 —— 名字要说清这件事。
    textProfileId: "agent-fixture-eval",
    capabilityRevision: CAPABILITY_REGISTRY_REVISION,
    policyRevision: "local"
  }
  return buildPlanRequest({
    run,
    userMessage: prompt,
    budget: createBudget(),
    signal: new AbortController().signal,
    observation: { facts: [], summary: `${document.primitives.length} object(s) in ${document.metadata.id}` },
    requestedSkillIds,
    availableActions: availableActionsFor(requestedSkillIds)
  })
}

/** 一次尝试：把一条 fixture 走一遍"规划 → 编译 → 判题"。 */
export async function runOneEvalAttempt(
  createPlanner: () => PlannerPort,
  fixtureId: string,
  trial: 1 | 2 | 3,
  requestedSkillIds: RequestedSkillIds = MODEL_PATH_SKILL_IDS
): Promise<AgentEvalAttempt> {
  const fixture = AGENT_TASK_FIXTURES.find((entry) => entry.id === fixtureId)!
  const started = Date.now()
  const document = createEmptyDocument("geometry3d")
  const request = agentEvalPlanRequest(fixture.prompt, "geometry3d", `agent-eval-${fixture.id}-${trial}`, document, requestedSkillIds(fixture.prompt))
  const envelope = planOf((await createPlanner().plan(request)))
  const compiled = compilePlan(envelope, { document, prompt: fixture.prompt, conversationId: `eval-${trial}`, documentGeneration: document.revision })
  /**
   * **布局读数来自候选文档本身**（Phase 4）：它是纯本地的，不依赖 provider vision、
   * 不依赖浏览器。因此视觉类任务（"对象有没有被裁掉""标签有没有叠在一起"）
   * 在这里能被真的判定，而不是一律 `not_supported`。
   *
   * 注意它在**编译失败**（`draftDocument` 为 null）时缺省 —— 那种情况下
   * 判题器会如实报 `not_supported`，而不是拿空文档去算一个"没问题"。
   */
  const layout = compiled.ok && compiled.draftDocument ? buildLayoutModel(compiled.draftDocument as never) : undefined
  const report = evaluateAgentTask(fixture, { phase: compiled.ok ? "awaiting_confirmation" : "failed", candidate: compiled.draftDocument, ...(layout === undefined ? {} : { layout }) })
  return { fixtureId, trial, report, toolCalls: fixture.expected.toolIntent, toolErrors: compiled.ok ? 0 : 1, durationMs: Math.max(0, Date.now() - started) }
}

/**
 * **把整套 fixture 跑满轮数**（离线与真实 provider 共用同一条扫描）。
 *
 * `costUsd` 在这里**不填** —— 它要价目表，而仓里没有（见 `providerAgentEval.ts` 的说明）。
 * 填一个猜出来的钱数，比留空坏得多：`scoreAgentAttempts` 只有在**每次成功尝试都带成本**时
 * 才给平均值，所以留空会让报告如实显示 `not measured`。
 */
export async function runEvalSweep(createPlanner: () => PlannerPort, trials: 1 | 3, requestedSkillIds: RequestedSkillIds = MODEL_PATH_SKILL_IDS): Promise<AgentEvalAttempt[]> {
  const attempts: AgentEvalAttempt[] = []
  for (const fixture of AGENT_TASK_FIXTURES) {
    for (const trial of (trials === 1 ? [1] as const : [1, 2, 3] as const)) attempts.push(await runOneEvalAttempt(createPlanner, fixture.id, trial, requestedSkillIds))
  }
  return attempts
}

/**
 * **离线那一轮**：规划器是本地确定性那一份，所以技能口径也跟着换成它的
 *（`localIntentSkillIds` —— 与 `agentRunner.ts` 的 `selectPlanner` 对本地规划器的口径一致）。
 */
export async function runOfflineAgentEval(trials: 1 | 3 = 3): Promise<OfflineEvalResult> {
  const attempts = await runEvalSweep(() => createLocalPlanner(), trials, LOCAL_PLANNER_SKILL_IDS)
  return { mode: "deterministic_local", attempts, scorecard: scoreAgentAttempts(AGENT_TASK_FIXTURES, attempts) }
}
