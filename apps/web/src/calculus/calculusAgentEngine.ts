/**
 * 高等数学双通道 Agent 引擎（覆盖全 11 大微积分/ODE/PDE/线代/概率模块）：
 * - 通道 A：本地确定性高数路由与精确数值内核（0 延迟、离线精确）
 *   支持 11 模块直接解析与实时画布参数微调（如改泰勒阶数、移切点、查当前画布诊断）。
 * - 通道 B：大模型 + 确定性高数工具闭环 + 多轮对话记忆 + 实时画布快照
 *   彻底解决旧版高数题目在线模式下被误踢回高中平面几何的架构缺陷。
 */

import { solveHigherMathRouteToPlan } from "@draw/agent-core"
import {
  routeHigherMathPrompt,
  type DistributionKind,
  type HigherMathRouteAction,
  type Matrix2x2
} from "@draw/geometry-kernel"
import { buildMultiTurnMessages, type AgentChatTurn } from "../agent/agentDomainRouter"
import type { ProviderResolution } from "../agent/modelPlanner"
import type { CalculusLiveSnapshot } from "../calculusStore"
import type { ModelChatMessage, ModelClientStart, ModelRunRequest } from "../services/modelClient"

export interface CalculusAgentOutcome {
  handled: boolean
  nextRoute?: HigherMathRouteAction
  noticeSummary?: string
  replyText: string
  traceSteps: { phase: string; summary: string; toolId?: string }[]
}

function summarizeRouteDeterministically(route: HigherMathRouteAction, headline: string): string {
  const solved = solveHigherMathRouteToPlan(route)
  const answer =
    solved && "answer" in solved.plan && typeof solved.plan.answer === "string" && solved.plan.answer.trim()
      ? solved.plan.answer.trim()
      : `- **已同步模块**：${route.summary}`
  return `${headline}\n${answer}\n\n已同步更新到「高等数学」画布，可直接拖拽切点/调阶数或继续追问。`
}

// ---------------------------------------------------------------------------
// 1. 通道 A：本地确定性高数路由（0 延迟、离线精确）
// ---------------------------------------------------------------------------

export function tryLocalCalculusAgent(
  prompt: string,
  snapshot: CalculusLiveSnapshot | null
): CalculusAgentOutcome | null {
  const text = prompt.trim()
  const looksLikeReadOnlyQuestion =
    /请问|为什么|解释|含义|原理|区别|误差.*怎么|是什么|分析当前|诊断当前/.test(text) &&
    !/(?:画(?!布)|绘制|生成|改成|改为|调到|调至|设为|展开成|求.*极值|求.*积分|求.*导|做.*展开)/.test(text)

  // 1) 当前画布微调：改泰勒阶数（如 “改成 7 阶” / “把泰勒展开改成 9 阶”）
  const orderMatch = /(?:改成|改为|调到|调至|设为|展开到|做)\s*(\d{1,2})\s*阶/.exec(text)
  if (orderMatch && !looksLikeReadOnlyQuestion && (snapshot?.activeModule === "series" || /泰勒|麦克劳林|傅里叶/.test(text))) {
    const order = Math.min(12, Math.max(1, Number(orderMatch[1])))
    const exprMatch = /(?:把|将)\s*([a-zA-Z0-9_^/*+\-().\s]+?)\s*(?:在|做|展开)/.exec(text)
    const expression = exprMatch?.[1]?.trim() || snapshot?.taylorExpr || "sin(x)"
    const centerMatch = /x\s*=?\s*([+-]?\d+(?:\.\d+)?)/.exec(text)
    const center = centerMatch ? Number(centerMatch[1]) : (snapshot?.taylorCenter ?? 0)
    const route: HigherMathRouteAction = {
      module: "series",
      subMode: /傅里叶/.test(text) ? "fourier" : "taylor",
      expression,
      center,
      order,
      summary: `${expression} 在 x₀=${center} 的 ${order} 阶展开`
    }
    return {
      handled: true,
      nextRoute: route,
      noticeSummary: `已更新为 ${order} 阶展开`,
      replyText: summarizeRouteDeterministically(route, `**已完成 ${order} 阶展开计算并同步高数画布：**`),
      traceSteps: [{ phase: "calculus", summary: `确定性内核重算 ${order} 阶泰勒/级数展开`, toolId: "calculus_set_series" }]
    }
  }

  // 2) 当前画布微调：移动切点 x0（如 “把切点移到 x = 2”）
  const tanMatch = /切点(?:移到|挪到|改成|改为|设为)\s*x?\s*=?\s*([+-]?\d+(?:\.\d+)?)/.exec(text)
  if (tanMatch && snapshot && !looksLikeReadOnlyQuestion) {
    const x0 = Number(tanMatch[1])
    if (Number.isFinite(x0)) {
      const route: HigherMathRouteAction = {
        module: "extrema1d",
        expression: snapshot.expression1d,
        domain: snapshot.domain1d,
        x0,
        summary: `${snapshot.expression1d} 在 x₀=${x0} 处切线`
      }
      return {
        handled: true,
        nextRoute: route,
        noticeSummary: `切点已移至 x₀ = ${x0}`,
        replyText: summarizeRouteDeterministically(route, `**已将切点移至 \`x₀ = ${x0}\`：**`),
        traceSteps: [{ phase: "calculus", summary: `计算 ${snapshot.expression1d} 在 x₀=${x0} 处一阶导与切线`, toolId: "calculus_set_1d" }]
      }
    }
  }

  // 3) 只读诊断当前高数画布（离线也可回答）
  if (/^(?:分析|检查|诊断)当前(?:画布|函数|高数)?$/.test(text) && snapshot) {
    return {
      handled: true,
      replyText: `**当前「高等数学」画布快照：**\n- 当前模块：\`${snapshot.activeModule}\`\n- ${snapshot.summaryText}`,
      traceSteps: [{ phase: "calculus", summary: "读取当前高等数学工作台实时快照", toolId: "calculus_inspect" }]
    }
  }

  // 4) 离线正则精确路由（覆盖全部 11 模块显式题目；含解释/定性分析/问答需求时交由通道 B 结合工具深度回答）
  if (!looksLikeReadOnlyQuestion && !/解释|为什么|区别|意义|定性分析/.test(text)) {
    const routed = routeHigherMathPrompt(text)
    if (routed) {
      return {
        handled: true,
        nextRoute: routed,
        noticeSummary: `已同步高数画布：${routed.summary}`,
        replyText: summarizeRouteDeterministically(routed, "**已完成高等数学确定性求解与可视化：**"),
        traceSteps: [{ phase: "calculus", summary: `本地高数内核解析并同步至 ${routed.module} 模块`, toolId: `calculus_${routed.module}` }]
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// 2. 通道 B：大模型 + 确定性高数工具闭环 + 多轮记忆 + 实时画布快照
// ---------------------------------------------------------------------------

const CALCULUS_TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "calculus_set_1d",
      description: "在一元微积分工作台绘制函数 f(x)，并精确求解极值、拐点、切线、定积分或零点。",
      parameters: {
        type: "object",
        properties: {
          expression: { type: "string", description: "JS 兼容数学表达式，如 x^3 - 3*x、sin(x)/x、exp(-x^2)" },
          domainMin: { type: "number" },
          domainMax: { type: "number" },
          x0: { type: "number", description: "可选：切线探针横坐标" },
          computeIntegral: { type: "boolean" },
          computeRoots: { type: "boolean" },
          explanation: { type: "string" }
        },
        required: ["expression"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "calculus_set_ode_or_phase",
      description: "绘制一阶微分方程 dy/dx = f(x,y) 斜率场与特解，或二维自治系统相平面。",
      parameters: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["ode1d", "phase2d"] },
          rhs: { type: "string", description: "ode1d 时 dy/dx 的右端表达式，如 y - x" },
          x0: { type: "number" },
          y0: { type: "number" },
          pExpr: { type: "string", description: "phase2d 时 dx/dt" },
          qExpr: { type: "string", description: "phase2d 时 dy/dt" },
          explanation: { type: "string" }
        },
        required: ["mode"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "calculus_set_series",
      description: "绘制泰勒/麦克劳林展开或傅里叶级数逼近。",
      parameters: {
        type: "object",
        properties: {
          subMode: { type: "string", enum: ["taylor", "fourier"] },
          expression: { type: "string" },
          center: { type: "number" },
          order: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["subMode"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "calculus_set_multivariable",
      description: "绘制 3D 二元曲面与切平面，或拉格朗日条件极值，或二重积分区域。",
      parameters: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["surface3d", "lagrange", "doubleIntegral"] },
          expression: { type: "string" },
          objective: { type: "string" },
          constraint: { type: "string" },
          tangentX: { type: "number" },
          tangentY: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["mode"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "calculus_set_linalg_or_prob",
      description: "绘制 2x2 线性变换（特征值/奇异值 SVD）或常见概率分布（正态/卡方/二项/泊松/指数）。",
      parameters: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["linalg", "probability"] },
          matrix: { type: "array", items: { type: "array", items: { type: "number" } } },
          distKind: { type: "string", enum: ["normal", "chi_square", "student_t", "binomial", "poisson", "exponential"] },
          param1: { type: "number" },
          param2: { type: "number" },
          intervalMin: { type: "number" },
          intervalMax: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["mode"]
      }
    }
  }
] as const

export function executeCalculusToolCall(
  toolName: string,
  input: unknown,
  snapshot: CalculusLiveSnapshot | null
): CalculusAgentOutcome | null {
  const args = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  const explanation = typeof args.explanation === "string" ? args.explanation.trim() : ""

  if (toolName === "calculus_set_1d" && typeof args.expression === "string" && args.expression.trim()) {
    const expression = args.expression.trim()
    const dMin = Number.isFinite(Number(args.domainMin)) ? Number(args.domainMin) : -4
    const dMax = Number.isFinite(Number(args.domainMax)) ? Number(args.domainMax) : 4
    const route: HigherMathRouteAction = {
      module: "extrema1d",
      expression,
      domain: dMin < dMax ? [dMin, dMax] : [-4, 4],
      ...(Number.isFinite(Number(args.x0)) ? { x0: Number(args.x0) } : {}),
      computeIntegral: Boolean(args.computeIntegral),
      computeRoots: Boolean(args.computeRoots),
      summary: `f(x) = ${expression}`
    }
    return {
      handled: true,
      nextRoute: route,
      noticeSummary: `AI 已绘制一元函数 ${expression}`,
      replyText: summarizeRouteDeterministically(route, explanation || "**已完成一元微积分精确计算与绘图：**"),
      traceSteps: [{ phase: "calculus", summary: `求解 f(x) = ${expression} 并同步高数画布`, toolId: toolName }]
    }
  }

  if (toolName === "calculus_set_ode_or_phase") {
    if (args.mode === "phase2d" && typeof args.pExpr === "string" && typeof args.qExpr === "string") {
      const route: HigherMathRouteAction = {
        module: "phase2d",
        pExpr: args.pExpr.trim(),
        qExpr: args.qExpr.trim(),
        summary: `相平面 dx/dt=${args.pExpr}, dy/dt=${args.qExpr}`
      }
      return {
        handled: true,
        nextRoute: route,
        noticeSummary: "AI 已绘制二维相平面系统",
        replyText: summarizeRouteDeterministically(route, explanation || "**已绘制二维自治系统相平面：**"),
        traceSteps: [{ phase: "calculus", summary: "同步二维相平面系统", toolId: toolName }]
      }
    }
    if (typeof args.rhs === "string" && args.rhs.trim()) {
      const route: HigherMathRouteAction = {
        module: "ode1d",
        rhs: args.rhs.trim(),
        ...(Number.isFinite(Number(args.x0)) ? { x0: Number(args.x0) } : {}),
        ...(Number.isFinite(Number(args.y0)) ? { y0: Number(args.y0) } : {}),
        summary: `dy/dx = ${args.rhs.trim()}`
      }
      return {
        handled: true,
        nextRoute: route,
        noticeSummary: `AI 已绘制斜率场 dy/dx = ${args.rhs.trim()}`,
        replyText: summarizeRouteDeterministically(route, explanation || "**已绘制一阶微分方程斜率场与特解曲线：**"),
        traceSteps: [{ phase: "calculus", summary: `同步 ODE 斜率场 dy/dx = ${args.rhs.trim()}`, toolId: toolName }]
      }
    }
  }

  if (toolName === "calculus_set_series") {
    const subMode = args.subMode === "fourier" ? "fourier" : "taylor"
    const expression = typeof args.expression === "string" && args.expression.trim() ? args.expression.trim() : (snapshot?.taylorExpr ?? "sin(x)")
    const center = Number.isFinite(Number(args.center)) ? Number(args.center) : 0
    const order = Number.isFinite(Number(args.order)) ? Math.min(12, Math.max(1, Math.round(Number(args.order)))) : 5
    const route: HigherMathRouteAction = {
      module: "series",
      subMode,
      expression,
      center,
      order,
      summary: subMode === "taylor" ? `${expression} 在 x₀=${center} 的 ${order} 阶泰勒展开` : `${order} 次谐波傅里叶级数`
    }
    return {
      handled: true,
      nextRoute: route,
      noticeSummary: `AI 已生成 ${order} 阶${subMode === "taylor" ? "泰勒展开" : "傅里叶级数"}`,
      replyText: summarizeRouteDeterministically(route, explanation || "**已完成级数展开并同步画布：**"),
      traceSteps: [{ phase: "calculus", summary: `精确展开 ${route.summary}`, toolId: toolName }]
    }
  }

  if (toolName === "calculus_set_multivariable") {
    if (args.mode === "lagrange" && typeof args.objective === "string" && typeof args.constraint === "string") {
      const route: HigherMathRouteAction = {
        module: "lagrange",
        objective: args.objective.trim(),
        constraint: args.constraint.trim(),
        summary: `拉格朗日：${args.objective} s.t. ${args.constraint}=0`
      }
      return {
        handled: true,
        nextRoute: route,
        noticeSummary: "AI 已求解拉格朗日条件极值",
        replyText: summarizeRouteDeterministically(route, explanation || "**已完成拉格朗日乘数法求解：**"),
        traceSteps: [{ phase: "calculus", summary: "求解条件极值驻点并同步等高线图", toolId: toolName }]
      }
    }
    if (args.mode === "surface3d" && typeof args.expression === "string") {
      const route: HigherMathRouteAction = {
        module: "surface3d",
        expression: args.expression.trim(),
        ...(Number.isFinite(Number(args.tangentX)) && Number.isFinite(Number(args.tangentY))
          ? { tangentPoint: [Number(args.tangentX), Number(args.tangentY)] as [number, number] }
          : {}),
        summary: `3D 曲面 z = ${args.expression.trim()}`
      }
      return {
        handled: true,
        nextRoute: route,
        noticeSummary: `AI 已绘制曲面 z = ${args.expression.trim()}`,
        replyText: summarizeRouteDeterministically(route, explanation || "**已绘制二元函数 3D 曲面：**"),
        traceSteps: [{ phase: "calculus", summary: "同步 3D 曲面与切平面", toolId: toolName }]
      }
    }
  }

  if (toolName === "calculus_set_linalg_or_prob") {
    if (args.mode === "linalg" && Array.isArray(args.matrix) && args.matrix.length === 2) {
      const r0 = args.matrix[0] as unknown[]
      const r1 = args.matrix[1] as unknown[]
      if (Array.isArray(r0) && Array.isArray(r1) && r0.length === 2 && r1.length === 2) {
        const mat: Matrix2x2 = [
          [Number(r0[0]), Number(r0[1])],
          [Number(r1[0]), Number(r1[1])]
        ]
        if (mat.flat().every(Number.isFinite)) {
          const route: HigherMathRouteAction = { module: "linalg", matrix: mat, summary: "2×2 线性变换与特征分解" }
          return {
            handled: true,
            nextRoute: route,
            noticeSummary: "AI 已计算矩阵特征值与奇异值",
            replyText: summarizeRouteDeterministically(route, explanation || "**已完成矩阵变换与 SVD 精确分解：**"),
            traceSteps: [{ phase: "calculus", summary: "计算特征值、特征向量与奇异值", toolId: toolName }]
          }
        }
      }
    }
    if (args.mode === "probability" && typeof args.distKind === "string") {
      const normalizedKind: DistributionKind =
        args.distKind === "chi2" || args.distKind === "chi_square"
          ? "chi_square"
          : args.distKind === "t" || args.distKind === "student_t"
            ? "student_t"
            : args.distKind === "binomial" || args.distKind === "poisson" || args.distKind === "exponential"
              ? args.distKind
              : "normal"
      const route: HigherMathRouteAction = {
        module: "probability",
        subMode: "dist",
        kind: normalizedKind,
        param1: Number.isFinite(Number(args.param1)) ? Number(args.param1) : 0,
        param2: Number.isFinite(Number(args.param2)) ? Number(args.param2) : 1,
        ...(Number.isFinite(Number(args.intervalMin)) && Number.isFinite(Number(args.intervalMax))
          ? { interval: [Number(args.intervalMin), Number(args.intervalMax)] as [number, number] }
          : {}),
        summary: `概率分布 ${args.distKind}`
      }
      return {
        handled: true,
        nextRoute: route,
        noticeSummary: `AI 已绘制 ${args.distKind} 概率分布`,
        replyText: summarizeRouteDeterministically(route, explanation || "**已完成概率分布密度与区间概率计算：**"),
        traceSteps: [{ phase: "calculus", summary: "计算概率密度与累积分布", toolId: toolName }]
      }
    }
  }

  return null
}

function extractJsonCall(text: string): { tool: string; input: Record<string, unknown> } | null {
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)) {
    try {
      const parsed = JSON.parse(m[1].trim()) as Record<string, unknown>
      const tool = typeof parsed.tool === "string" ? parsed.tool : typeof parsed.name === "string" ? parsed.name : null
      const input = parsed.input ?? parsed.arguments
      if (tool && input && typeof input === "object" && !Array.isArray(input)) {
        return { tool, input: input as Record<string, unknown> }
      }
    } catch {
      // ignore
    }
  }
  return null
}

export async function runCalculusAgentTurn(
  prompt: string,
  snapshot: CalculusLiveSnapshot | null,
  deps: {
    runId: string
    history?: readonly AgentChatTurn[]
    resolveProvider: () => Promise<ProviderResolution>
    startModelRun: (req: ModelRunRequest) => Promise<ModelClientStart>
  }
): Promise<CalculusAgentOutcome> {
  // 1) 优先走本地确定性高数内核（0 延迟离线精确）
  const local = tryLocalCalculusAgent(prompt, snapshot)
  if (local) return local

  // 2) 复杂应用题、多轮追问或画布解读 → 大模型 + 确定性高数工具闭环
  const resolution = await deps.resolveProvider()
  if (!resolution.ok) {
    return {
      handled: true,
      replyText: [
        "当前未连接到在线大模型服务，暂无法直接解读自然语言高数问答。",
        "- **离线立即可用**：你可以直接输入标准题干（如「求 f(x) = x^3 - 3*x 在 [-2, 2] 的极值」、「泰勒展开 sin(x) 7 阶」、「dy/dx = y - x」、「矩阵 [[2, 1], [1, 2]] 的特征值」、「正态分布 N(0, 1) 在 [-1, 1] 的概率」）；",
        "- 若希望 AI 讲解原理或进行多轮解题辅导，请在左侧 **「设置 → 模型服务」** 启用一个模型。"
      ].join("\n"),
      traceSteps: [{ phase: "calculus", summary: "未配置模型服务，返回离线高数用法指引" }]
    }
  }

  const useNativeTools = resolution.provider.capabilities.tools === "verified"
  const messages: ModelChatMessage[] = buildMultiTurnMessages(
    [
      "你是 MathCanvas 的大学高等数学（微积分、微分方程、线代、概率统计）教学与可视化助手。",
      "当前「高等数学」工作台实时精确快照：",
      snapshot ? JSON.stringify(snapshot) : "（工作台尚未上报具体表达式，默认为一元微积分模块）",
      "规则：",
      useNativeTools
        ? "1. 当用户要求绘制新函数、斜率场、泰勒/傅里叶展开、曲面、拉格朗日条件极值、矩阵或概率分布，或修改阶数/切点/区间时，请调用对应的确定性工具（calculus_set_1d / calculus_set_ode_or_phase / calculus_set_series / calculus_set_multivariable / calculus_set_linalg_or_prob）。"
        : '1. 当需要更新高数画布时，请输出一个 ```json 代码块，格式为 `{"tool":"calculus_set_1d","input":{"expression":"x^3 - 3*x"}}`。',
      "2. 当用户只是追问概念、误差分析或基于当前画布快照提问时，直接用专业清晰的中文回答，不要调用修改工具。"
    ].join("\n"),
    deps.history,
    prompt
  )

  const result = await deps.startModelRun({
    runId: deps.runId,
    profileId: resolution.provider.id,
    profileRevision: resolution.provider.revision,
    messages,
    ...(useNativeTools ? { tools: [...CALCULUS_TOOL_SCHEMAS], toolChoice: "auto" as const } : {}),
    stream: false
  })

  if (!result.ok) {
    return {
      handled: true,
      replyText: `模型服务暂时不可用（${result.message}）。你仍可直接输入函数式、微分方程或矩阵离线秒算绘图。`,
      traceSteps: [{ phase: "failed", summary: `模型调用失败：${result.message}` }]
    }
  }

  let textReply = ""
  for (const ev of result.events) {
    if (ev.kind === "tool_call") {
      const outcome = executeCalculusToolCall(ev.toolId, ev.input, snapshot)
      if (outcome) {
        if (textReply.trim()) {
          return { ...outcome, replyText: `${textReply.trim()}\n\n${outcome.replyText}` }
        }
        return outcome
      }
    } else if (ev.kind === "delta") {
      textReply += ev.text
    }
  }

  const parsed = extractJsonCall(textReply)
  if (parsed) {
    const outcome = executeCalculusToolCall(parsed.tool, parsed.input, snapshot)
    if (outcome) return outcome
  }

  return {
    handled: true,
    replyText: textReply.trim() || "已读取当前高等数学画布快照，请问你想继续探索哪道题或修改哪个参数？",
    traceSteps: [{ phase: "calculus", summary: "基于高等数学实时快照完成问答解读" }]
  }
}
