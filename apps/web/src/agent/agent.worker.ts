import { WORKER_SCHEMA_VERSION } from "./workerContracts"

/** Agent worker 入口：按决定禁用。 */

export const AGENT_WORKER_READY = false

export interface AgentUnavailableResponse {
  kind: "agent.unavailable"
  schemaVersion: string
  requestId: string
  code: string
  detail: string
}

/**
 * 对任何消息的唯一回答。**不抛异常、不沉默**：
 * 沉默会让主线程分不清"worker 没起来"和"这条消息被丢了"；
 * 抛异常穿过 `postMessage` 会变成 `ErrorEvent`，调用方拿不到原因码。
 *
 * 处理逻辑刻意与 `self.onmessage` 分开（与 `workerRuntime.ts` 同一条理由）：
 * 在 worker 全局里写业务逻辑的代价是它在 jsdom 里跑不起来，那段判断就永远没有测试。
 */
export function handleAgentRequest(input: unknown): AgentUnavailableResponse {
  const value = (input as { requestId?: unknown } | null)?.requestId
  return {
    kind: "agent.unavailable",
    schemaVersion: WORKER_SCHEMA_VERSION,
    requestId: typeof value === "string" ? value : "",
    code: "coordinator_not_implemented",
    detail: "the Agent worker entry point is disabled by decision (docs/decisions/2026-09-28-agent-worker-strategy.md); the run coordinator executes on the main thread and geometry compilation runs in geometry.worker"
  }
}

/**
 * worker 接线。**只在真的作为 worker 被加载时执行** —— 判据是 `self` 存在。
 *
 * 这一句不是防御性编程的洁癖：`agentWorker.test.ts` 要 import 上面那个纯函数，
 * 而在 jsdom 里**没有全局 `self`**，无保护的顶层赋值会让那份测试根本跑不起来。
 * 结果是这个文件又会回到"没有任何测试"的状态 —— 那正是这次决定要修掉的问题。
 */
if (typeof self !== "undefined") {
  self.onmessage = (event: MessageEvent<unknown>) => {
    self.postMessage(handleAgentRequest(event.data))
  }
}
