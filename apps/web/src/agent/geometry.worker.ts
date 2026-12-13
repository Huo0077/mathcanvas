import { WORKER_SCHEMA_VERSION, parseWorkerRequest } from "./workerContracts"
import { handleGeometryRequest } from "./workerRuntime"

/**
 * 几何 worker：这个文件刻意只做接线：解析入站消息（`parseWorkerRequest` 会丢弃未知 kind 并给出诊断，
 * 而不是抛异常）、交给纯函数处理、把结果发回去。
 */
function requestIdOf(input: unknown): string {
  const value = (input as { requestId?: unknown } | null)?.requestId
  return typeof value === "string" && value.length > 0 ? value : ""
}

self.onmessage = (event: MessageEvent<unknown>) => {
  const parsed = parseWorkerRequest(event.data)
  if (!parsed.ok) {
    self.postMessage({ kind: "geometry.error", schemaVersion: WORKER_SCHEMA_VERSION, requestId: requestIdOf(event.data), code: parsed.diagnostic.code, detail: parsed.diagnostic.detail })
    return
  }
  self.postMessage(handleGeometryRequest(parsed.message))
}
