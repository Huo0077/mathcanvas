import type { ModelChannel } from "./outputParser"

/** 模型网关与通道选择：计划原文：`ModelGateway. */

export type CapabilityEvidence = "verified" | "declared" | "failed" | "unknown"

export interface ProviderCapabilities {
  /** 原生工具调用（function calling）。 */
  tools: CapabilityEvidence
  /** 严格 JSON 输出（response_format / 结构化输出）。 */
  json: CapabilityEvidence
  /** 视觉输入（图像题需要）。 */
  vision: CapabilityEvidence
}

export interface ProviderProfile {
  id: string
  /** 显示的协议/方言名，只用于展示与诊断，**不参与通道选择**。 */
  dialect: string
  /** 模型 id。 */
  modelId: string
  capabilities: ProviderCapabilities
}

export type ChannelSelection =
  | { ok: true; channel: ModelChannel }
  | { ok: false; reason: "CAPABILITY_UNAVAILABLE"; detail: string; missing: (keyof ProviderCapabilities)[] }

/**
 * 选通道。顺序固定：原生工具 → 严格 JSON → 文本信封。
 *
 * `declared` **不算**已验证：声明与实测是两件事，而发错通道的代价是静默失败。
 * 只有 `verified` 才允许发工具 schema。
 */
export function selectChannel(profile: ProviderProfile, needsTools: boolean): ChannelSelection {
  if (needsTools) {
    return profile.capabilities.tools === "verified"
      ? { ok: true, channel: "native_tools" }
      : { ok: false, reason: "CAPABILITY_UNAVAILABLE", detail: `provider ${profile.id} has no verified native tool support (tools=${profile.capabilities.tools})`, missing: ["tools"] }
  }

  if (profile.capabilities.json === "verified") return { ok: true, channel: "strict_json" }

  // 文本信封不需要额外能力：任何会返回文本的模型都能用，只是要过解析器。
  // 这里刻意**不检查** `json`：文本通道的解析器自己会剥一层围栏并做 schema 校验。
  return { ok: true, channel: "fenced_text" }
}

/** 视觉输入是否可用：与通道选择分开是因为它决定的是"这次运行能不能带图"，而不是"输出走哪条路"，而且。 */
export function canSendImages(profile: ProviderProfile): boolean {
  return profile.capabilities.vision === "verified"
}

export interface ModelRequest {
  profile: ProviderProfile
  /** 已经组装好的上下文（由 `buildContext` 产出）。 */
  context: unknown
  /** 这次是否必须走工具通道（例如已经确认要提交动作）。 */
  needsTools: boolean
  /** 是否要带图像（只有 `canSendImages` 为真才允许为 true）。 */
  withImages?: boolean
}

export type ModelRequestPlan =
  | { ok: true; channel: ModelChannel; sendToolSchema: boolean; sendImages: boolean }
  | { ok: false; reason: "CAPABILITY_UNAVAILABLE"; detail: string; missing: (keyof ProviderCapabilities)[] }

/**
 * 把一次调用**计划**成"走哪条通道、发不发工具 schema、带不带图"。
 *
 * 这个计划是纯函数、可测、且在真正调用 provider 之前完成 —— 所以"不该发的 schema 发出去了"
 * 或"没验证视觉却带了图"这类错误**在发出请求之前**就被拦住。
 */
export function planModelRequest(request: ModelRequest): ModelRequestPlan {
  const wantImages = request.withImages === true
  if (wantImages && !canSendImages(request.profile)) {
    return { ok: false, reason: "CAPABILITY_UNAVAILABLE", detail: `provider ${request.profile.id} has no verified vision support (vision=${request.profile.capabilities.vision})`, missing: ["vision"] }
  }
  const selection = selectChannel(request.profile, request.needsTools)
  if (!selection.ok) return selection
  return { ok: true, channel: selection.channel, sendToolSchema: selection.channel === "native_tools", sendImages: wantImages }
}
