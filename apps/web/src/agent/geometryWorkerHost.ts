import { compileInWorker } from "./geometryWorkerCompile"
import { createGeometryWorkerClient, spawnGeometryWorker, type GeometryWorkerClient, type WorkerLike } from "./geometryWorkerClient"
import { compileInProcess, type CompileStrategy, type StagedCompileResult } from "./draftStore"

/**
 * 几何 Worker 的宿主生命周期（方案 3 的最后一块）：`createAgentRuntime` 是每轮 Agent
 * 运行建一次的（`agentRunner.
 */

const DEFAULT_IDLE_RECLAIM_MS = 180_000

let client: GeometryWorkerClient | null = null
let unloadHooked = false
/** 降级提示只报一次（见 `createWorkerCompileStrategy`）。 */
let fallbackWarned = false
let inFlightCompiles = 0
let idleTimer: ReturnType<typeof setTimeout> | null = null
let idleReclaimMs = DEFAULT_IDLE_RECLAIM_MS

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
}

function scheduleIdleReclaim(): void {
  clearIdleTimer()
  if (!client || inFlightCompiles > 0 || idleReclaimMs <= 0) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (inFlightCompiles > 0 || !client) return
    client.dispose()
    client = null
  }, idleReclaimMs)
  const maybeNodeTimer = idleTimer as unknown as { unref?: () => void } | null
  maybeNodeTimer?.unref?.()
}

/** 取（必要时建立）本页面的几何 Worker 客户端。 */
export function geometryWorkerForPage(factory: () => WorkerLike = spawnGeometryWorker): GeometryWorkerClient {
  clearIdleTimer()
  if (client) return client
  client = createGeometryWorkerClient(factory())
  /**
   * 页面卸载时终止。只在真的建过 Worker 之后才挂钩子，且只挂一次 ——
   * 重复挂会让同一个卸载事件上跑好几遍 `dispose`（它是幂等的，但没必要）。
   */
  if (!unloadHooked && typeof globalThis.addEventListener === "function") {
    unloadHooked = true
    globalThis.addEventListener("pagehide", () => {
      clearIdleTimer()
      client?.dispose()
      client = null
    })
  }
  return client
}

/** 仅测试用：配置空闲自动回收时间（毫秒）。 */
export function setGeometryWorkerIdleTimeoutForTests(ms: number): void {
  idleReclaimMs = ms
}

/** 仅测试用：探测几何 Worker 单例当前是否仍存活。 */
export function isGeometryWorkerActiveForTests(): boolean {
  return client !== null
}

/** 仅测试用：丢掉单例，让下一条用例从干净状态开始（并终止已有的那个）。 */
export function resetGeometryWorkerForTests(): void {
  clearIdleTimer()
  inFlightCompiles = 0
  idleReclaimMs = DEFAULT_IDLE_RECLAIM_MS
  client?.dispose()
  client = null
  unloadHooked = false
  fallbackWarned = false
}

/** 把 Worker 绑成 `DraftStore` 要的那条 `CompileStrategy`，并在 Worker 起不来时如实降级。 */
export function createWorkerCompileStrategy(runId: string, factory?: () => WorkerLike): CompileStrategy {
  return async (input): Promise<StagedCompileResult> => {
    clearIdleTimer()
    inFlightCompiles += 1
    try {
      return await compileInWorker(
        geometryWorkerForPage(factory),
        { plan: input.plan, document: input.document },
        {
          runId,
          draftId: input.conversationId,
          draftVersion: input.draftVersion,
          ...(input.userMessage === undefined ? {} : { prompt: input.userMessage }),
          /**
           * N1 的 IR 开关必须在这里转发：这一条曾经漏掉：`CompileStrategy` 的入参有 `obligationIR`，而这里构
           * Worker 信封时只取了 `runId` / `conversationId` / `draftVersion` /
           * `userMessage` ——于是生产那条 Worker 路永远看不到这个开关，而 `diagramDraftStage.
           */
          ...(input.obligationIR === undefined ? {} : { obligationIR: input.obligationIR }),
          /**
 * N2 的见证搜索开关同样必须在这里转发：与上面那条是同一个坑 ——
           * `CompileStrategy` 的入参有它，而构 Worker 信封时若漏取，生产那条 Worker 路就
           * 永远看不到这个开关（就地兜底那条路反而看得到，于是"只有这台机器上救得回来"）。
           */
          ...(input.witnessSearch === undefined ? {} : { witnessSearch: input.witnessSearch })
        }
      )
    } catch (error) {
      /**
       * Worker 建不起来 / 通信炸了：就地算，并把原因**说出来**（不是静默）。
       *
       * 刻意不做成"这次也报失败" —— 编译本身能在当前线程上完成，没有理由让用户为此丢一次运行。
       *
       * 为什么走 `console.warn` 而不是塞进 `diagnostics`：那个字段的类型是 `PlanDiagnostic`，
       * 它只认编译管线自己的 `stage`（传输 / 字段审计 / 引用解析 / 参数补全 / 几何校验 / 动作编译）
       * 与 `error` 级严重度 —— 硬塞一条"环境没有 Worker"进去会把判别联合与下游的层名解析一起弄糊。
       * 这是一条**开发者可见**的降级记录，不是给用户看的编译诊断。
       *
       * **每个页面只报一次**：没有 `Worker` 的环境里这条必然失败到底（不是偶发），
       * 每次编译都打一遍会把控制台刷满、反而盖住别的 stderr 信号。第一次就是唯一可行动的那一次。
       */
      const reason = error instanceof Error ? error.message : String(error)
      if (!fallbackWarned) {
        fallbackWarned = true
        console.warn(`[geometry-worker] unavailable, compiled on the main thread instead: ${reason}`)
      }
      return compileInProcess(input)
    } finally {
      inFlightCompiles = Math.max(0, inFlightCompiles - 1)
      scheduleIdleReclaim()
    }
  }
}
