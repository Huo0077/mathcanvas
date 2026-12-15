import { loadConstrainedDragEnabled, loadProofExportEnabled, loadWitnessSearchEnabled } from "../persistence/nextPhasePreferences"

/** 下一阶段能力的项目级开关：验收条件逐字是："`flags=false` 时旧静态示意图链路行为不变"。 */

export interface AgentNextPhaseFlags {
  /** Phase N1：统一数学状态 IR（`obligationIR.ts` / `constraintIR.ts` / `claimEvidence.ts`）。 */
  obligationIR: boolean
  /** Phase N2：小型解析求解器 + 有限预算数值后端（`solver/witnessSearch.ts`，编译期的救回路径）。 */
  witnessSearch: boolean
  /** Phase N3：拖动时保持约束。 */
  constrainedDrag: boolean
  /** Phase N4：开放式题面编译。 */
  openProblemCompiler: boolean
  /** Phase N5：形式证明出口。 */
  proofExport: boolean
}

/**
 * 开关名的**唯一来源**：每条都必须是接口里真实存在的键。
 *
 * `satisfies readonly (keyof AgentNextPhaseFlags)[]` 挡住"表里写了一个接口没有的名字"；
 * 反方向（接口加了开关、表里忘了加）由 `featureFlags.test.ts` 的等集断言挡住 ——
 * 这一条**必须是运行时断言**：TypeScript 的 `satisfies` 无法在数组这种元组上比较"键集合相等"
 *（试过 `{[K in keyof T]: K}` 的写法，它要求对象形状，对元组一律报 TS1360）。
 *
 * 为什么需要这张表：运行 trace 与 benchmark report 要记录"这一轮开了哪些开关"，
 * 而它们只能按名字遍历 —— 名字写在第二处就一定会与接口分叉。
 */
export const AGENT_NEXT_PHASE_FLAG_NAMES = [
  "obligationIR", "witnessSearch", "constrainedDrag", "openProblemCompiler", "proofExport"
] as const satisfies readonly (keyof AgentNextPhaseFlags)[]

export type AgentNextPhaseFlagName = (typeof AGENT_NEXT_PHASE_FLAG_NAMES)[number]

/** 全关的一份（默认值也按名字表**逐项**写出：漏一项就编译不过）。 */
const OFF: Record<AgentNextPhaseFlagName, false> = {
  obligationIR: false, witnessSearch: false, constrainedDrag: false, openProblemCompiler: false, proofExport: false
}

/** 全关的一份；**每次调用返回新对象**，免得调用方改了它却影响别处。 */
export function createAgentNextPhaseFlags(overrides: Partial<AgentNextPhaseFlags> = {}): AgentNextPhaseFlags {
  return { ...OFF, ...overrides }
}

/**
 * 应用层持有的那一份开关（控制器裁决 R6："由应用层持有并显式传入 flag"）。 这是"开关从哪来"的唯一答案：`agent-core` 是纯函数库、不读它（读了就无法用测试钉住
 * "同一份输入给同一份结果"），所以应用侧必须有这么一处把开关交出去 —— 而不是由 `draftStore.stage` 或 `compilePlan` 各自去猜。
 */
export function agentNextPhaseFlags(): AgentNextPhaseFlags {
  /**
   * 偏好只读取有三个入口的那三个（`constrainedDrag` / `witnessSearch` / `proofExport`）；
   * 另外两项故意不读偏好，防止无产品读取点的能力被本地数据意外打开。
   */
  return createAgentNextPhaseFlags({
    constrainedDrag: loadConstrainedDragEnabled(),
    witnessSearch: loadWitnessSearchEnabled(),
    proofExport: loadProofExportEnabled()
  })
}
