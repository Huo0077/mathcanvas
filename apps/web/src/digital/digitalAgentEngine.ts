/**
 * 数字电路 Agent 联动引擎（双通道架构）：
 * - 通道 A：本地确定性数电路由（0 延迟、100% 精确、离线可用）
 *   支持经典电路、显式布尔式/最小项、当前电路检查/真值表/竞争冒险诊断、门型等价转换、消除冒险、美标/国标切换、自动整理。
 * - 通道 B：大模型 + 确定性数电工具闭环（处理复杂中文应用题，如裁判表决、BCD 检测、自定义多输出设计）
 *   绝不让模型手画坐标或连线，只让模型输出真值表/布尔方程调用本地确定性内核综合与 8px 零叠线避障布线。
 */

import type { Workspace } from "@draw/dsl"
import {
  analyzeTruthTable,
  parseBooleanExpression,
  withHazardRedundancy,
  type LogicCell,
  type VarCount
} from "./booleanEngine"
import {
  analyzeCircuitGraph,
  autoTidyCircuitGraph,
  buildGraphFromAnalyses,
  CIRCUIT_TEMPLATES,
  synthesizeMultiOutputGraph,
  type CircuitGraph
} from "./circuitGraph"
import type { CircuitTopology, GateSymbolStandard } from "./circuitSynthesizer"
import { buildMultiTurnMessages, type AgentChatTurn } from "../agent/agentDomainRouter"
import type { ModelChatMessage, ModelClientStart, ModelRunRequest } from "../services/modelClient"
import type { ProviderResolution } from "../agent/modelPlanner"

export interface DigitalAgentContext {
  graph: CircuitGraph
  symbolStandard: GateSymbolStandard
}

export interface DigitalAgentOutcome {
  handled: boolean
  /** 写回画布的新电路（只读分析/问答时为 undefined） */
  nextGraph?: CircuitGraph
  nextStandard?: GateSymbolStandard
  templateId?: string
  /** 写入画布后的简短提示条文案 */
  noticeSummary?: string
  /** 展示在 AI 对话气泡中的结构化中文回执 */
  replyText: string
  /** 本轮实际执行的轨迹说明 */
  traceSteps: { phase: string; summary: string; toolId?: string }[]
}

// ---------------------------------------------------------------------------
// 1. 数电意图识别（严格边界，避免误抢几何/高数题）
// ---------------------------------------------------------------------------

const EXPLICIT_DIGITAL_KEYWORDS =
  /数字电路|数电|逻辑电路|逻辑门|卡诺图|真值表|全加器|半加器|译码器|编码器|表决器|数据选择器|多路选择器|竞争冒险|静态\s*[01]\s*冒险|全与非|全或非|与非门|或非门|异或门|同或门|与或非|最小项|最大项|布尔表达式|逻辑函数|化简逻辑|逻辑化简|\b(?:nand|nor|xor|xnor|k-?map|mux|sop|pos)\b|Σ\s*m\s*\(/i

const CONTEXTUAL_DIGITAL_COMMANDS =
  /全与非|全或非|与或非|或与非|国标|美标|消除冒险|消冒险|冗余项|整理布局|整理电路|检查电路|分析电路|当前电路|这个电路|真值表|卡诺图|画一个|设计一个|改成|转为|换成|实现|化简|表达式|为什么输出|输出不对/i

const STRONG_GEOMETRY_EXCLUSION =
  /椭圆|抛物线|双曲线|马鞍面|抛物面|双曲面|椭球面|三维曲面|正方体|长方体|四面体|三棱锥|四棱锥|圆柱|圆锥|球体|二面角|截面|切线|导数|积分|微分方程|泰勒|傅里叶|特征值|矩阵变换|正态分布|财务|财报|利润桥|瀑布图|杜邦|盈亏平衡|现金流|折现|估值足球场|期权|双轴组合|堆叠柱|预算偏差|桑基图|\b(?:roe|npv|irr|dcf|wacc|ebit|eps|ibcs|marimekko)\b/i

export function hasDigitalLogicIntent(prompt: string, activeWorkspace: Workspace): boolean {
  const text = prompt.trim()
  if (!text) return false
  if (EXPLICIT_DIGITAL_KEYWORDS.test(text)) return true
  if (activeWorkspace === "digital") {
    if (STRONG_GEOMETRY_EXCLUSION.test(text)) return false
    if (CONTEXTUAL_DIGITAL_COMMANDS.test(text)) return true
    // 在数字电路工作区直接贴一条布尔表达式
    if (parseBooleanExpression(text).ok) return true
  }
  return false
}

// ---------------------------------------------------------------------------
// 2. 辅助：从指令里识别门型与符号标准、生成当前电路精准诊断摘要
// ---------------------------------------------------------------------------

export function detectRequestedTopology(prompt: string): CircuitTopology | null {
  if (/全与非|纯与非|\bnand\b/i.test(prompt)) return "nand"
  if (/全或非|纯或非|\bnor\b/i.test(prompt)) return "nor"
  if (/或[-\s]*与[-\s]*非|或与式|\bpos\b/i.test(prompt)) return "or-and"
  if (/与[-\s]*或[-\s]*非|与或式|\bsop\b/i.test(prompt)) return "and-or"
  return null
}

export function detectRequestedStandard(prompt: string): GateSymbolStandard | null {
  if (/国标|\bgb\b|\biec\b|矩形框/i.test(prompt)) return "gb"
  if (/美标|\bansi\b|\bieee\b|特征符号/i.test(prompt)) return "ansi"
  return null
}

function topologyLabel(t: CircuitTopology): string {
  switch (t) {
    case "and-or":
      return "与-或-非（SOP）"
    case "nand":
      return "全与非门（NAND）"
    case "or-and":
      return "或-与-非（POS）"
    case "nor":
      return "全或非门（NOR）"
  }
}

export function summarizeCircuitForUser(
  graph: CircuitGraph,
  headline: string,
  extraNotes?: string[]
): string {
  const analysis = analyzeCircuitGraph(graph)
  const gateCount = graph.nodes.filter(
    (n) => n.kind !== "INPUT" && n.kind !== "OUTPUT" && n.kind !== "CONST0" && n.kind !== "CONST1"
  ).length

  const lines: string[] = [headline]
  lines.push(
    `- **端口**：输入 \`${analysis.inputLabels.join(", ") || "无"}\` → 输出 \`${analysis.outputAnalyses.map((o) => o.outputLabel).join(", ") || "无"}\`（共 ${gateCount} 个逻辑门）`
  )

  for (const out of analysis.outputAnalyses) {
    const minterm = out.kmapAnalysis ? `（${out.kmapAnalysis.mintermNotation}）` : ""
    lines.push(`- **${out.outputLabel} 最简与或式**：\`${out.outputLabel} = ${out.sopDisplay}\`${minterm}`)
    if (out.kmapAnalysis && out.kmapAnalysis.hazards.length > 0) {
      const terms = out.kmapAnalysis.hazards.map((h) => h.consensusTerm).join(" + ")
      lines.push(`  - ⚠ 检测到**静态 1 冒险**，补入共识冗余项 \`${terms}\` 可消除毛刺。`)
    } else if (out.kmapAnalysis) {
      lines.push("  - **静态 1 冒险检测**：无静态 1 冒险（相邻最小项覆盖完整，无逻辑毛刺）。")
    }
  }

  if (analysis.hasCycle) {
    lines.push("- ⚠ 检测到组合环路，请检查连线方向。")
  }
  if (extraNotes) {
    for (const note of extraNotes) lines.push(`- ${note}`)
  }
  lines.push("已同步更新到「数字电路」画布（支持 `Ctrl+Z` 一键撤销）。")
  return lines.join("\n")
}

export function buildCircuitSnapshotForModel(context: DigitalAgentContext): string {
  const analysis = analyzeCircuitGraph(context.graph)
  const payload = {
    symbolStandard: context.symbolStandard,
    nodeCount: context.graph.nodes.length,
    edgeCount: context.graph.edges.length,
    hasCycle: analysis.hasCycle,
    inputs: analysis.inputLabels,
    outputs: analysis.outputAnalyses.map((o) => ({
      name: o.outputLabel,
      sop: o.sopDisplay,
      pos: o.posDisplay,
      minterms: o.kmapAnalysis?.mintermNotation ?? null,
      truthColumn: o.column.slice(0, 32),
      static1Hazards: o.kmapAnalysis?.hazards ?? []
    }))
  }
  return JSON.stringify(payload)
}

/** 提取指令里显式出现的布尔方程（如 `Y = A'B + BC`、`m(0,2,5,7)` 或多行方程） */
function extractExplicitEquations(prompt: string): string | null {
  const trimmed = prompt.trim()
  // 1) 整句就是合法多行表达式或最小项
  if (synthesizeMultiOutputGraph(trimmed, "and-or").ok) {
    return trimmed
  }
  // 2) 提取反引号或引号内的表达式
  const backticks = [...trimmed.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean)
  if (backticks.length > 0) {
    const joined = backticks.join("\n")
    if (synthesizeMultiOutputGraph(joined, "and-or").ok) return joined
  }
  // 3) 提取行内 `Y = ...` 或 `Σm(...) + d(...)`
  const mintermMatch = /(?:[YFL]\s*=\s*)?(?:[Σ∑]\s*)?m\s*\([^)]*\)(?:\s*\+\s*(?:[Σ∑]\s*)?d\s*\([^)]*\))?/i.exec(trimmed)
  if (mintermMatch && parseBooleanExpression(mintermMatch[0]).ok) {
    return mintermMatch[0]
  }
  const eqMatches = [...trimmed.matchAll(/([A-Za-z][A-Za-z0-9_]*\s*=\s*([A-Da-d01'’′!~¬*·•+&|^⊕⊙()\s]+))/g)]
    .filter((m) => /[A-Da-d]/.test(m[2]))
    .map((m) => m[1].trim())
    .filter((seg) => synthesizeMultiOutputGraph(seg, "and-or").ok)
  if (eqMatches.length > 0) {
    return eqMatches.join("\n")
  }
  return null
}

/** 对当前画布执行门型等价转换（保留原有输入/输出名称与完整真值表） */
export function transformGraphTopology(
  graph: CircuitGraph,
  topology: CircuitTopology,
  eliminateHazards = false
): { ok: true; graph: CircuitGraph } | { ok: false; error: string } {
  const analysis = analyzeCircuitGraph(graph)
  const n = analysis.inputs.length
  if (n < 2 || n > 4 || analysis.outputAnalyses.length === 0) {
    return { ok: false, error: "当前电路需要包含 2–4 个输入端与至少 1 个输出端才能执行等价综合变换。" }
  }
  const entries = analysis.outputAnalyses.map((item) => {
    const base = analyzeTruthTable(item.column as LogicCell[], n as VarCount)
    const finalAnalysis = eliminateHazards ? withHazardRedundancy(base) : base
    return { outputName: item.outputLabel, analysis: finalAnalysis }
  })
  return buildGraphFromAnalyses(entries, n as VarCount, topology, analysis.inputLabels)
}

// ---------------------------------------------------------------------------
// 3. 通道 A：本地确定性数电 Agent（离线秒出）
// ---------------------------------------------------------------------------

export function tryLocalDigitalAgent(
  prompt: string,
  context: DigitalAgentContext
): DigitalAgentOutcome | null {
  const requestedTopo = detectRequestedTopology(prompt)
  const requestedStd = detectRequestedStandard(prompt)

  // 判断是否为针对当前画布的只读问答/求值提问（如「输入 A=1, B=0, C=1 时输出是多少？」）
  const looksLikeReadOnlyQuestion =
    /请问|是多少|为什么|什么意思|怎么理解|怎么算|输出.*多少|输出什么|哪几个输出|请结合.*说明/.test(prompt) &&
    !/画出来|画一个|设计一个|生成电路|转成|改成|换成|消除.*冒险/.test(prompt)

  // 判断是否为需要大模型理解的“文字应用题”（如裁判、报警、密码锁、抢答器、交通灯、闰年、电梯等）
  const looksLikeWordProblem =
    /裁判|表决条件|密码|报警|抢答|交通灯|红绿灯|电梯|水箱|水位|病房|病床|呼叫|奇偶校验位|设计一个.*当|如果.*输出|只要.*就|超过.*半数|多数通过|有效码|无效码|检测.*大于|检测.*偶数|检测.*奇数/i.test(
      prompt
    )

  // 1) 显式表达式 / 最小项综合（最高优先级，100% 精确；只读提问跳过）
  const explicitEq = looksLikeReadOnlyQuestion ? null : extractExplicitEquations(prompt)
  if (explicitEq) {
    const topo = requestedTopo ?? "and-or"
    const res = synthesizeMultiOutputGraph(explicitEq, topo)
    if (res.ok) {
      const headline = `已按「${topologyLabel(topo)}」综合表达式并生成电路：`
      return {
        handled: true,
        nextGraph: res.graph,
        nextStandard: requestedStd ?? undefined,
        noticeSummary: `已综合生成 ${topologyLabel(topo)} 电路`,
        replyText: summarizeCircuitForUser(res.graph, headline),
        traceSteps: [
          { phase: "digital", summary: `解析布尔表达式并执行 QM+Petrick 精确化简（${topologyLabel(topo)}）`, toolId: "digital_synthesize_equations" },
          { phase: "route", summary: "执行 8px 多网络避障正交布线（0 器件穿透、0 异网叠线）" }
        ]
      }
    }
  }

  // 2) 对当前电路的操作：消除竞争冒险
  if (/消除.*冒险|消冒险|加冗余项|消除毛刺/.test(prompt)) {
    const topo = requestedTopo ?? "and-or"
    const res = transformGraphTopology(context.graph, topo, true)
    if (res.ok) {
      return {
        handled: true,
        nextGraph: res.graph,
        nextStandard: requestedStd ?? undefined,
        noticeSummary: "已补入共识冗余项并消除静态 1 冒险",
        replyText: summarizeCircuitForUser(res.graph, "已为当前电路补入共识冗余项消除静态 1 冒险："),
        traceSteps: [
          { phase: "digital", summary: "检测相邻 1 最小项并自动补入共识冗余项重绘电路", toolId: "digital_transform_circuit" }
        ]
      }
    }
    return {
      handled: true,
      replyText: res.error,
      traceSteps: [{ phase: "digital", summary: "检查当前电路冒险状态" }]
    }
  }

  // 3) 检查 / 分析当前电路（只读诊断）
  if (/(?:分析|检查|看看|解释|诊断).*(?:当前|这个)?电路|有没有.*冒险|真值表是什么/.test(prompt) && !looksLikeWordProblem) {
    const analysis = analyzeCircuitGraph(context.graph)
    if (analysis.outputs.length === 0) {
      return {
        handled: true,
        replyText: "当前画布中还没有输出端（OUT），请先从左侧添加输入端与输出端并连线。",
        traceSteps: [{ phase: "digital", summary: "读取当前电路拓扑", toolId: "digital_inspect_circuit" }]
      }
    }
    const lines = ["**当前数字电路精确反推分析：**"]
    lines.push(`- 输入端口：\`${analysis.inputLabels.join(", ") || "无"}\`；输出端口：\`${analysis.outputAnalyses.map((o) => o.outputLabel).join(", ")}\``)
    for (const o of analysis.outputAnalyses) {
      lines.push(`- **${o.outputLabel}**：SOP = \`${o.sopDisplay}\` ｜ POS = \`${o.posDisplay}\`${o.kmapAnalysis ? ` ｜ ${o.kmapAnalysis.mintermNotation}` : ""}`)
      if (o.kmapAnalysis && o.kmapAnalysis.hazards.length > 0) {
        lines.push(`  - ⚠ 存在静态 1 冒险，添加冗余项 \`${o.kmapAnalysis.hazards.map((h) => h.consensusTerm).join(" + ")}\` 可消除（可直接对我说「消除当前电路的冒险」）。`)
      } else if (o.kmapAnalysis) {
        lines.push("  - ✓ 未检测到静态 1 冒险。")
      }
    }
    return {
      handled: true,
      replyText: lines.join("\n"),
      traceSteps: [{ phase: "digital", summary: "拓扑求值并反推真值表、卡诺图与竞争冒险", toolId: "digital_inspect_circuit" }]
    }
  }

  // 4) 经典内置多口电路（非复杂应用题时直接秒出）
  if (!looksLikeWordProblem) {
    const templateMatch: { id: string; re: RegExp }[] = [
      { id: "full-adder", re: /全加器/ },
      { id: "half-adder", re: /半加器/ },
      { id: "decoder-2to4", re: /2[-\s]*4\s*译码器|二四译码器|译码器/ },
      { id: "majority3", re: /三人(?:多数)?表决器|三输入(?:多数)?表决器?|多数表决器/ },
      { id: "mux2", re: /二选一|2[:：]1\s*(?:mux|选择器)|数据选择器|多路选择器/i }
    ]
    for (const item of templateMatch) {
      if (item.re.test(prompt)) {
        const tpl = CIRCUIT_TEMPLATES.find((t) => t.id === item.id)!
        let graph = tpl.build()
        if (requestedTopo && requestedTopo !== "and-or") {
          const converted = transformGraphTopology(graph, requestedTopo, false)
          if (converted.ok) graph = converted.graph
        }
        const topoText = requestedTopo ? `（${topologyLabel(requestedTopo)}）` : ""
        return {
          handled: true,
          nextGraph: graph,
          nextStandard: requestedStd ?? undefined,
          templateId: requestedTopo ? "" : tpl.id,
          noticeSummary: `已生成「${tpl.name}」${topoText}`,
          replyText: summarizeCircuitForUser(graph, `已生成 **${tpl.name}**${topoText}：`),
          traceSteps: [
            { phase: "digital", summary: `构建 ${tpl.name} 拓扑${topoText}`, toolId: "digital_synthesize_equations" }
          ]
        }
      }
    }
  }

  // 5) 对当前电路的纯变换：转门型 / 切符号 / 整理布局
  if (!looksLikeWordProblem) {
    if (/整理(?:一下)?(?:布局|电路)/.test(prompt)) {
      const tidied = autoTidyCircuitGraph(context.graph)
      return {
        handled: true,
        nextGraph: tidied,
        nextStandard: requestedStd ?? undefined,
        noticeSummary: "已按拓扑层级整理电路布局",
        replyText: "已按拓扑层级重新整理画布器件布局，并完成 8px 零叠线避障布线（支持 `Ctrl+Z` 撤销）。",
        traceSteps: [{ phase: "digital", summary: "执行拓扑分层自动整理", toolId: "digital_transform_circuit" }]
      }
    }
    const asksForNewCircuit = /设计(?:一个|出)?|画(?:一个|出)|构造(?:一个)?|新建|表决器|检测器|比较器|奇偶校验/.test(prompt)
    if (requestedTopo && !asksForNewCircuit && /改成|转为|换成|变成|转成|用.*实现|当前/.test(prompt)) {
      const converted = transformGraphTopology(context.graph, requestedTopo, false)
      if (converted.ok) {
        return {
          handled: true,
          nextGraph: converted.graph,
          nextStandard: requestedStd ?? undefined,
          noticeSummary: `已将当前电路转为 ${topologyLabel(requestedTopo)}`,
          replyText: summarizeCircuitForUser(converted.graph, `已保持真值表完全等价，将当前电路转换为 **${topologyLabel(requestedTopo)}**：`),
          traceSteps: [
            { phase: "digital", summary: `对当前电路执行 ${topologyLabel(requestedTopo)} 等价综合`, toolId: "digital_transform_circuit" }
          ]
        }
      }
    }
    if (requestedStd && !requestedTopo && /切|换|改|用/.test(prompt)) {
      const stdName = requestedStd === "gb" ? "国标（GB/IEC 60617）" : "美标（ANSI/IEEE）"
      return {
        handled: true,
        nextStandard: requestedStd,
        noticeSummary: `已切换门符号为${stdName}`,
        replyText: `已将当前画布逻辑门符号切换为 **${stdName}**。`,
        traceSteps: [{ phase: "digital", summary: `切换门符号标准为 ${stdName}`, toolId: "digital_transform_circuit" }]
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// 4. 通道 B：大模型 + 确定性数电工具闭环（攻克复杂中文应用题）
// ---------------------------------------------------------------------------

const DIGITAL_TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "digital_synthesize_truth_table",
      description:
        "根据输入变量名列表和各输出端口的最小项编号列表 minterms（强烈推荐，零下标错误，例如 [3,6,9,12,15]）或完整真值表列 cells（长度 2^n，元素为 0/1/'X'），由本地确定性内核完成 Quine-McCluskey 精确化简与无重叠门电路绘制。当题目给出十进制最小项、整除/计数/表决规则或含无关项 'X'（如 BCD 10~15）时必须优先调用本工具并传 minterms（及可选 dontCares），切勿人工手算卡诺图后塞进 digital_synthesize_equations！",
      parameters: {
        type: "object",
        properties: {
          inputNames: {
            type: "array",
            items: { type: "string" },
            description: "2 到 4 个输入变量名，按最高位到最低位顺序（如 ['A','B','C','D']）"
          },
          outputs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "输出端口名，如 'Y' 或 'Cout'" },
                minterms: {
                  type: "array",
                  items: { type: "integer" },
                  description: "推荐：输出为 1 的十进制最小项下标列表（如 [3, 6, 9, 12, 15]），内核自动生成精确 2^n 真值表"
                },
                dontCares: {
                  type: "array",
                  items: { type: "integer" },
                  description: "可选：无关项 X 的十进制下标列表（如 BCD 无效码 [10,11,12,13,14,15]）"
                },
                cells: {
                  type: "array",
                  items: { type: ["integer", "string"] },
                  description: "可选（若未传 minterms）：长度必须等于 2^inputNames.length，按 m0..m(2^n-1) 顺序填 0、1 或 'X'"
                }
              },
              required: ["name"]
            }
          },
          topology: {
            type: "string",
            enum: ["and-or", "nand", "or-and", "nor"],
            description: "综合门型：and-or(与或非)、nand(全与非)、or-and(或与非)、nor(全或非)"
          },
          standard: {
            type: "string",
            enum: ["ansi", "gb"],
            description: "门符号标准：ansi(美标) 或 gb(国标)"
          },
          eliminateHazards: {
            type: "boolean",
            description: "是否自动补入共识冗余项消除静态 1 冒险"
          },
          explanation: {
            type: "string",
            description: "给用户的简短中文设计说明"
          }
        },
        required: ["inputNames", "outputs"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "digital_synthesize_equations",
      description:
        "根据一条或多条布尔表达式（如 'Y = A(B + C)'、'S = A ^ B ^ C'、'Cout = AB + BC + AC'、'Z = A'B'C' + ABC'）由本地确定性内核精确求真值表、化简并生成多输出电路图。对于无无关项 'X' 的组合逻辑应用题（如举重裁判表决、多数表决、一致检测等），优先调用本工具，100% 避免手工列二进制真值表出错！",
      parameters: {
        type: "object",
        properties: {
          equations: {
            type: "array",
            items: { type: "string" },
            description: "表达式数组，每条形如 'Y = A(B + C)' 或 'Y = m(0,1,3)+d(2)'（变量用 A/B/C/D）"
          },
          topology: { type: "string", enum: ["and-or", "nand", "or-and", "nor"] },
          standard: { type: "string", enum: ["ansi", "gb"] },
          eliminateHazards: { type: "boolean", description: "是否自动补入共识冗余项消除静态 1 冒险" },
          explanation: { type: "string" }
        },
        required: ["equations"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "digital_transform_circuit",
      description: "对当前画布已有电路做等价变换：转换门型（全与非/全或非等）、消除静态 1 冒险、切换美标/国标或整理布局。",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["convert_topology", "eliminate_hazards", "tidy", "switch_standard"]
          },
          topology: { type: "string", enum: ["and-or", "nand", "or-and", "nor"] },
          standard: { type: "string", enum: ["ansi", "gb"] }
        },
        required: ["action"]
      }
    }
  }
] as const

function normalizeCellList(raw: unknown, expectedLen: number): LogicCell[] | null {
  if (!Array.isArray(raw) || raw.length !== expectedLen) return null
  const cells: LogicCell[] = []
  for (const item of raw) {
    if (item === 0 || item === "0") cells.push(0)
    else if (item === 1 || item === "1") cells.push(1)
    else if (item === "X" || item === "x" || item === "×" || item === "d" || item === "D") cells.push("X")
    else return null
  }
  return cells
}

export function executeDigitalToolCall(
  toolName: string,
  input: unknown,
  context: DigitalAgentContext,
  fallbackPrompt: string
): DigitalAgentOutcome | null {
  const args = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  const topoRaw = typeof args.topology === "string" ? args.topology : null
  const topology: CircuitTopology =
    topoRaw === "nand" || topoRaw === "nor" || topoRaw === "or-and" || topoRaw === "and-or"
      ? topoRaw
      : (detectRequestedTopology(fallbackPrompt) ?? "and-or")
  const stdRaw = typeof args.standard === "string" ? args.standard : null
  const promptRequestedStd = detectRequestedStandard(fallbackPrompt)
  // 除非用户明确要求切标准或是显式 switch_standard 工具，否则尊重当前画布符号标准，不随意跳变
  const standard: GateSymbolStandard | undefined =
    toolName === "digital_transform_circuit" && args.action === "switch_standard"
      ? (stdRaw === "gb" || stdRaw === "ansi" ? stdRaw : promptRequestedStd ?? undefined)
      : (promptRequestedStd ?? undefined)
  const explanation = typeof args.explanation === "string" ? args.explanation.trim() : ""

  if (toolName === "digital_synthesize_truth_table") {
    const inputNames = Array.isArray(args.inputNames)
      ? args.inputNames.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((s) => s.trim())
      : []
    const varCount = inputNames.length
    if (varCount < 2 || varCount > 4) return null
    const expectedLen = 1 << varCount
    const rawOutputs = Array.isArray(args.outputs) ? args.outputs : []
    const entries: { outputName: string; analysis: ReturnType<typeof analyzeTruthTable> }[] = []

    for (const out of rawOutputs) {
      if (typeof out !== "object" || out === null) continue
      const o = out as { name?: unknown; cells?: unknown; minterms?: unknown; dontCares?: unknown }
      const name = typeof o.name === "string" && o.name.trim() ? o.name.trim() : `Y${entries.length}`
      let cells = normalizeCellList(o.cells, expectedLen)
      if (!cells && Array.isArray(o.minterms)) {
        const builtCells: LogicCell[] = Array.from({ length: expectedLen }, () => 0)
        for (const m of o.minterms) {
          const idx = Number(m)
          if (Number.isInteger(idx) && idx >= 0 && idx < expectedLen) builtCells[idx] = 1
        }
        if (Array.isArray(o.dontCares)) {
          for (const d of o.dontCares) {
            const idx = Number(d)
            if (Number.isInteger(idx) && idx >= 0 && idx < expectedLen && builtCells[idx] !== 1) builtCells[idx] = "X"
          }
        }
        cells = builtCells
      }
      if (!cells) return null
      let analyzed = analyzeTruthTable(cells, varCount as VarCount)
      if (args.eliminateHazards === true) analyzed = withHazardRedundancy(analyzed)
      entries.push({ outputName: name, analysis: analyzed })
    }
    if (entries.length === 0) return null

    const built = buildGraphFromAnalyses(entries, varCount as VarCount, topology, inputNames)
    const headline = explanation || `已根据题干推导真值表，并按「${topologyLabel(topology)}」综合电路：`
    return {
      handled: true,
      nextGraph: built.graph,
      nextStandard: standard,
      noticeSummary: `AI 已生成 ${topologyLabel(topology)} 电路（${entries.length} 输出）`,
      replyText: summarizeCircuitForUser(built.graph, headline),
      traceSteps: [
        { phase: "digital", summary: `模型推导真值表并调用 QM+Petrick 精确综合（${topologyLabel(topology)}）`, toolId: toolName }
      ]
    }
  }

  if (toolName === "digital_synthesize_equations") {
    const eqs = Array.isArray(args.equations)
      ? args.equations.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : []
    if (eqs.length === 0) return null
    const res = synthesizeMultiOutputGraph(eqs.join("\n"), topology)
    if (!res.ok) return null
    let finalGraph = res.graph
    if (args.eliminateHazards === true) {
      const fixed = transformGraphTopology(res.graph, topology, true)
      if (fixed.ok) finalGraph = fixed.graph
    }
    const headline = explanation || `已按「${topologyLabel(topology)}」综合表达式并生成电路：`
    return {
      handled: true,
      nextGraph: finalGraph,
      nextStandard: standard,
      noticeSummary: `AI 已综合生成 ${topologyLabel(topology)} 电路`,
      replyText: summarizeCircuitForUser(finalGraph, headline),
      traceSteps: [
        { phase: "digital", summary: `模型生成布尔方程并执行本地精确综合（${topologyLabel(topology)}）`, toolId: toolName }
      ]
    }
  }

  if (toolName === "digital_transform_circuit") {
    const action = args.action
    if (action === "tidy") {
      return {
        handled: true,
        nextGraph: autoTidyCircuitGraph(context.graph),
        nextStandard: standard,
        noticeSummary: "AI 已自动整理电路布局",
        replyText: "已自动整理当前画布器件布局并重新避障布线（支持 `Ctrl+Z` 撤销）。",
        traceSteps: [{ phase: "digital", summary: "执行拓扑分层自动整理", toolId: toolName }]
      }
    }
    if (action === "switch_standard" && standard) {
      return {
        handled: true,
        nextStandard: standard,
        noticeSummary: `已切换为${standard === "gb" ? "国标" : "美标"}符号`,
        replyText: `已将电路门符号切换为 **${standard === "gb" ? "国标（GB/IEC 60617）" : "美标（ANSI/IEEE）"}**。`,
        traceSteps: [{ phase: "digital", summary: `切换门符号标准为 ${standard}`, toolId: toolName }]
      }
    }
    if (action === "eliminate_hazards" || action === "convert_topology") {
      const converted = transformGraphTopology(context.graph, topology, action === "eliminate_hazards")
      if (!converted.ok) return null
      return {
        handled: true,
        nextGraph: converted.graph,
        nextStandard: standard,
        noticeSummary: action === "eliminate_hazards" ? "已消除静态 1 冒险" : `已转为 ${topologyLabel(topology)}`,
        replyText: summarizeCircuitForUser(
          converted.graph,
          action === "eliminate_hazards"
            ? "已补入共识冗余项消除静态 1 冒险："
            : `已将当前电路等价转换为 **${topologyLabel(topology)}**：`
        ),
        traceSteps: [{ phase: "digital", summary: `执行当前电路变换（${String(action)}）`, toolId: toolName }]
      }
    }
  }

  return null
}

function extractJsonToolCallFromText(text: string): { tool: string; input: Record<string, unknown> } | null {
  const blocks: string[] = []
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)) {
    if (m[1]) blocks.push(m[1].trim())
  }
  const trimmed = text.trim()
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    blocks.push(trimmed)
  }
  for (const block of blocks) {
    try {
      const parsed = JSON.parse(block) as Record<string, unknown>
      const toolName = typeof parsed.tool === "string" ? parsed.tool : typeof parsed.name === "string" ? parsed.name : null
      const input = parsed.input ?? parsed.arguments
      if (toolName && input && typeof input === "object" && !Array.isArray(input)) {
        return { tool: toolName, input: input as Record<string, unknown> }
      }
    } catch {
      // ignore invalid JSON block
    }
  }
  return null
}

export async function runDigitalAgentTurn(
  prompt: string,
  context: DigitalAgentContext,
  deps: {
    runId: string
    history?: readonly AgentChatTurn[]
    resolveProvider: () => Promise<ProviderResolution>
    startModelRun: (req: ModelRunRequest) => Promise<ModelClientStart>
  }
): Promise<DigitalAgentOutcome> {
  // 1) 优先走本地确定性通道（0 延迟、离线精确）
  const local = tryLocalDigitalAgent(prompt, context)
  if (local) return local

  // 2) 复杂自然语言应用题或诊断提问 → 调用已配置的 Model Provider + 确定性数电工具
  const resolution = await deps.resolveProvider()
  if (!resolution.ok) {
    return {
      handled: true,
      replyText: [
        "当前未连接到在线大模型服务，暂无法直接理解自然语言应用题。",
        "- **离线立即可用**：你可以直接输入布尔表达式（如 `Y = A(B + C)`）、最小项（如 `m(0, 2, 5, 7) + d(1, 3)`），或说「画全加器 / 2-4 译码器 / 转全与非 / 切国标 / 检查当前电路」；",
        "- 若希望 AI 自动从中文应用题推导真值表并出图，请在左侧 **「设置 → 模型服务」** 配置并启用一个模型。"
      ].join("\n"),
      traceSteps: [{ phase: "digital", summary: "未配置模型服务，返回离线数电用法提示" }]
    }
  }

  const snapshot = buildCircuitSnapshotForModel(context)
  const useNativeTools = resolution.provider.capabilities.tools === "verified"
  const messages: ModelChatMessage[] = buildMultiTurnMessages(
    [
      "你是 MathCanvas 的数字电路教学与设计助手。",
      "当前画布精确状态快照（由本地确定性内核实时反推，100% 准确）：",
      snapshot,
      "规则：",
      useNativeTools
        ? "1. 当用户需要设计、生成、化简或修改电路时：若题目给出十进制最小项、整除/表决/计数条件或含无关项 'X'，必须优先调用 `digital_synthesize_truth_table` 并直接传入 `minterms`（如 `[3,6,9,12,15]`，由本地 Quine-McCluskey 内核精确化简，绝不手算出错）；若题目直接给出布尔方程（如 `Y = A(B + C)`），调用 `digital_synthesize_equations`；对当前电路做改门型/消冒险/整理则调用 `digital_transform_circuit`。"
        : '1. 当用户需要设计、生成、化简或修改电路时，请输出一个 ```json 代码块，格式为 `{"tool":"digital_synthesize_equations","input":{"equations":["Y = A(B + C)"],"topology":"and-or","explanation":"..."}}` 或含无关项时用 `digital_synthesize_truth_table`。',
      "2. 当用户只是询问原理、查错或提问当前电路时，直接基于上面的精确快照用简洁清晰的中文回答。"
    ].join("\n"),
    deps.history,
    prompt
  )

  const result = await deps.startModelRun({
    runId: deps.runId,
    profileId: resolution.provider.id,
    profileRevision: resolution.provider.revision,
    messages,
    ...(useNativeTools ? { tools: [...DIGITAL_TOOL_SCHEMAS], toolChoice: "auto" as const } : {}),
    stream: false
  })

  if (!result.ok) {
    return {
      handled: true,
      replyText: `模型服务暂时不可用（${result.message}）。你仍可直接输入布尔表达式或最小项（如 \`Y = A'B + BC\`、\`m(1,3,5,7)\`）离线秒出电路。`,
      traceSteps: [{ phase: "failed", summary: `模型调用失败：${result.message}` }]
    }
  }

  let textReply = ""
  for (const ev of result.events) {
    if (ev.kind === "tool_call") {
      const toolOutcome = executeDigitalToolCall(ev.toolId, ev.input, context, prompt)
      if (toolOutcome) return toolOutcome
    } else if (ev.kind === "delta") {
      textReply += ev.text
    }
  }

  // 若模型在纯文本里给出了 JSON 工具调用，或在不支持原生工具时于文本中给出了推导表达式，兜底解析一次
  if (textReply.trim()) {
    const jsonCall = extractJsonToolCallFromText(textReply)
    if (jsonCall) {
      const toolOutcome = executeDigitalToolCall(jsonCall.tool, jsonCall.input, context, prompt)
      if (toolOutcome) return toolOutcome
    }
    const fallbackEq = !useNativeTools ? extractExplicitEquations(textReply) : null
    const asksToDraw = /(?:画一个|画一下|画出|重画|设计一个|生成电路|重新生成|实现电路|转成|改成)/.test(prompt)
    if (asksToDraw && fallbackEq) {
      const topo = detectRequestedTopology(prompt) ?? "and-or"
      const built = synthesizeMultiOutputGraph(fallbackEq, topo)
      if (built.ok) {
        return {
          handled: true,
          nextGraph: built.graph,
          nextStandard: detectRequestedStandard(prompt) ?? undefined,
          noticeSummary: `AI 已综合生成 ${topologyLabel(topo)} 电路`,
          replyText: `${textReply.trim()}\n\n${summarizeCircuitForUser(built.graph, `已按「${topologyLabel(topo)}」自动写入画布：`)}`,
          traceSteps: [{ phase: "digital", summary: "提取模型推导表达式并执行本地确定性综合", toolId: "digital_synthesize_equations" }]
        }
      }
    }
    return {
      handled: true,
      replyText: textReply.trim(),
      traceSteps: [{ phase: "digital", summary: "基于当前电路精确快照完成问答" }]
    }
  }

  return {
    handled: true,
    replyText: "模型未返回有效结果，请尝试补充输入/输出变量定义或直接输入布尔表达式。",
    traceSteps: [{ phase: "failed", summary: "模型返回空响应" }]
  }
}
