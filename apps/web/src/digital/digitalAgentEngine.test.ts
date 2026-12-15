import { describe, expect, it, vi } from "vitest"
import { createEmptyDocument } from "@draw/dsl"

import { createAgentRunner } from "../agent/agentRunner"
import { useAgentStore } from "../agentStore"
import { useDigitalStore } from "../digitalStore"
import { useSceneStore } from "../store"
import { analyzeTruthTable, withHazardRedundancy } from "./booleanEngine"
import { analyzeCircuitGraph, CIRCUIT_TEMPLATES, synthesizeMultiOutputGraph } from "./circuitGraph"
import {
  hasDigitalLogicIntent,
  runDigitalAgentTurn,
  tryLocalDigitalAgent
} from "./digitalAgentEngine"

describe("digitalAgentEngine", () => {
  const defaultGraph = CIRCUIT_TEMPLATES[0].build()

  it("accurately distinguishes digital logic prompts from geometry/calculus prompts", () => {
    expect(hasDigitalLogicIntent("画一个全加器电路", "conics")).toBe(true)
    expect(hasDigitalLogicIntent("把 Y = A'B + BC 转成全与非门", "geometry3d")).toBe(true)
    expect(hasDigitalLogicIntent("检查当前电路有没有冒险", "digital")).toBe(true)
    expect(hasDigitalLogicIntent("Y = AB + C", "digital")).toBe(true)

    // 绝不误抢几何与高数题目
    expect(hasDigitalLogicIntent("画一个正方体 ABCD-A1B1C1D1", "conics")).toBe(false)
    expect(hasDigitalLogicIntent("画椭圆 x^2/4 + y^2/3 = 1 并标出焦点", "digital")).toBe(false)
    expect(hasDigitalLogicIntent("求 f(x) = x^3 - 3x 的导数和极值", "digital")).toBe(false)
  })

  it("synthesizes explicit equations with NAND topology and GB standard offline (Channel A)", () => {
    const out = tryLocalDigitalAgent("帮我画 Y = A'B + BC，用全与非门实现并切国标", {
      graph: defaultGraph,
      symbolStandard: "ansi"
    })
    expect(out).not.toBeNull()
    expect(out?.nextGraph).toBeDefined()
    expect(out?.nextStandard).toBe("gb")
    expect(out?.replyText).toContain("全与非门")

    const analyzed = analyzeCircuitGraph(out!.nextGraph!)
    expect(analyzed.outputAnalyses[0].column).toEqual([0, 0, 1, 1, 0, 0, 0, 1])
    const gateKinds = new Set(
      out!.nextGraph!.nodes
        .filter((n) => n.kind !== "INPUT" && n.kind !== "OUTPUT")
        .map((n) => n.kind)
    )
    expect(gateKinds.has("NAND")).toBe(true)
  })

  it("builds classic templates and converts/inspects/tidies current circuit offline", () => {
    const decoder = tryLocalDigitalAgent("画一个 2-4 译码器", {
      graph: defaultGraph,
      symbolStandard: "ansi"
    })
    expect(decoder?.nextGraph).toBeDefined()
    expect(analyzeCircuitGraph(decoder!.nextGraph!).outputs).toHaveLength(4)

    const inspected = tryLocalDigitalAgent("检查当前电路有没有竞争冒险", {
      graph: defaultGraph,
      symbolStandard: "ansi"
    })
    expect(inspected?.nextGraph).toBeUndefined()
    expect(inspected?.replyText).toContain("Cout")

    // 只读追问里包含 A=1, B=0, C=1 绝不能被误判为常量方程综合
    const qaFollowup = tryLocalDigitalAgent("请问当前画布上这个电路在输入 A=1, B=0, C=1 时，各个输出端分别是多少？", {
      graph: defaultGraph,
      symbolStandard: "ansi"
    })
    expect(qaFollowup).toBeNull()

    const tidied = tryLocalDigitalAgent("帮我整理一下电路布局", {
      graph: defaultGraph,
      symbolStandard: "ansi"
    })
    expect(tidied?.nextGraph).toBeDefined()

    const converted = tryLocalDigitalAgent("把当前电路改成全与非实现", {
      graph: defaultGraph,
      symbolStandard: "ansi"
    })
    expect(converted?.nextGraph).toBeDefined()
    // 保持与原全加器真值表完全等价
    const origAnalysis = analyzeCircuitGraph(defaultGraph)
    const convAnalysis = analyzeCircuitGraph(converted!.nextGraph!)
    expect(convAnalysis.outputAnalyses.map((o) => o.column)).toEqual(
      origAnalysis.outputAnalyses.map((o) => o.column)
    )
  })

  it("detects and eliminates static-1 hazards by inserting consensus redundant terms", () => {
    // 经典 2:1 MUX 形式 A'B + AC 在 B=1, C=1, A 翻转时存在静态 1 冒险，冗余项为 BC
    const muxRes = synthesizeMultiOutputGraph("Y = A'B + AC", "and-or")
    expect(muxRes.ok).toBe(true)
    if (!muxRes.ok) return

    const before = analyzeCircuitGraph(muxRes.graph)
    expect(before.outputAnalyses[0].kmapAnalysis?.hazards.length).toBeGreaterThan(0)
    expect(before.outputAnalyses[0].kmapAnalysis?.hazards[0].consensusTerm).toBe("BC")

    const redundant = withHazardRedundancy(
      analyzeTruthTable(before.outputAnalyses[0].column, 3)
    )
    expect(redundant.sopGroups.length).toBe(3)
    expect(redundant.hazards).toHaveLength(0)

    const fixed = tryLocalDigitalAgent("消除当前电路的静态 1 冒险", {
      graph: muxRes.graph,
      symbolStandard: "ansi"
    })
    expect(fixed?.nextGraph).toBeDefined()
    // 消除冒险后的电路真值表保持完全等价，且包含 3 个与门（A'B、AC、BC）
    const fixedAnalysis = analyzeCircuitGraph(fixed!.nextGraph!)
    expect(fixedAnalysis.outputAnalyses[0].column).toEqual(before.outputAnalyses[0].column)
    const andGates = fixed!.nextGraph!.nodes.filter((n) => n.kind === "AND")
    expect(andGates.length).toBe(3)
  })

  it("solves natural-language word problems via Model Provider native tool_call (Channel B)", async () => {
    const startModelRun = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        {
          kind: "tool_call",
          requestId: "req-1",
          attemptId: "att-1",
          toolCallId: "tc-1",
          toolId: "digital_synthesize_truth_table",
          input: {
            inputNames: ["A", "B", "C"],
            outputs: [{ name: "Y", cells: [0, 0, 0, 0, 0, 1, 1, 1] }],
            topology: "nand",
            standard: "gb",
            explanation: "主裁 A 同意且至少一名副裁 B 或 C 同意时通过（Y = A(B + C)）。"
          }
        },
        { kind: "completed", requestId: "req-1", attemptId: "att-1", stopReason: "tool_use" }
      ]
    })

    const out = await runDigitalAgentTurn(
      "设计一个举重裁判表决电路：主裁 A 与两位副裁 B、C，主裁同意且至少一名副裁同意才通过，用全与非门和国标画出来",
      { graph: defaultGraph, symbolStandard: "ansi" },
      {
        runId: "run-digital-1",
        resolveProvider: async () => ({
          ok: true,
          provider: {
            id: "mock-provider",
            modelId: "mock-model",
            dialect: "openai",
            revision: 1,
            capabilities: { tools: "verified", json: "verified", vision: "unknown" }
          }
        }),
        startModelRun
      }
    )

    expect(startModelRun).toHaveBeenCalledTimes(1)
    expect(out.nextGraph).toBeDefined()
    expect(out.nextStandard).toBe("gb")
    expect(analyzeCircuitGraph(out.nextGraph!).outputAnalyses[0].column).toEqual([0, 0, 0, 0, 0, 1, 1, 1])
    expect(out.replyText).toContain("主裁 A 同意")
  })

  it("supports JSON-block tool fallback for text-only providers and graceful offline hints", async () => {
    // 1) 非 verified-tools provider 返回 ```json 工具块
    const jsonFallbackRun = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        {
          kind: "delta",
          requestId: "req-2",
          attemptId: "att-1",
          text: '```json\n{"tool":"digital_synthesize_truth_table","input":{"inputNames":["A","B"],"outputs":[{"name":"Y","cells":[0,1,1,0]}],"topology":"and-or"}}\n```'
        },
        { kind: "completed", requestId: "req-2", attemptId: "att-1", stopReason: "stop" }
      ]
    })

    const out = await runDigitalAgentTurn(
      "设计一个双控楼梯灯控制电路，两个开关状态不同时灯亮",
      { graph: defaultGraph, symbolStandard: "ansi" },
      {
        runId: "run-digital-2",
        resolveProvider: async () => ({
          ok: true,
          provider: {
            id: "text-provider",
            modelId: "text-model",
            dialect: "openai",
            revision: 1,
            capabilities: { tools: "unknown", json: "declared", vision: "unknown" }
          }
        }),
        startModelRun: jsonFallbackRun
      }
    )
    expect(out.nextGraph).toBeDefined()
    expect(analyzeCircuitGraph(out.nextGraph!).outputAnalyses[0].column).toEqual([0, 1, 1, 0])

    // 2) 离线无 provider 时返回友好离线用法指引
    const offline = await runDigitalAgentTurn(
      "设计一个四路病房呼叫报警优先级电路",
      { graph: defaultGraph, symbolStandard: "ansi" },
      {
        runId: "run-digital-3",
        resolveProvider: async () => ({
          ok: false,
          code: "no_active_profile",
          detail: "未配置模型"
        }),
        startModelRun: vi.fn()
      }
    )
    expect(offline.nextGraph).toBeUndefined()
    expect(offline.replyText).toContain("离线立即可用")
  })

  it("integrates end-to-end through createAgentRunner: updates useDigitalStore, switches workspace, and writes receipt", async () => {
    const doc = createEmptyDocument("conics")
    useSceneStore.setState({
      document: doc,
      workspaceDocuments: { [doc.workspace]: doc },
      history: [],
      future: [],
      error: null
    })
    useDigitalStore.getState().resetToDefault()
    await useAgentStore.getState().clearAll()

    const prompt = "画一个 2-4 译码器，用国标符号"
    await useAgentStore.getState().sendPrompt(prompt)
    const userMessage = useAgentStore
      .getState()
      .activeConversation!.messages.filter((m) => m.role === "user")
      .at(-1)!

    const runner = createAgentRunner()
    const res = await runner.run(prompt, userMessage.id)
    expect(res.phase).toBe("completed")

    // 自动切换到数字电路工作区，更新共享 Store，并附带可撤销的 Agent 提示
    expect(useSceneStore.getState().document.workspace).toBe("digital")
    expect(useDigitalStore.getState().symbolStandard).toBe("gb")
    expect(analyzeCircuitGraph(useDigitalStore.getState().graph).outputs).toHaveLength(4)
    expect(useDigitalStore.getState().agentNotice?.summary).toContain("2-4 译码器")

    // 对话记录中写入清晰中文回执且已完成（非 pending）
    const reply = useAgentStore.getState().activeConversation!.messages.at(-1)!
    expect(reply.pending).toBe(false)
    expect(reply.commit?.status).toBe("committed")
    expect(reply.text).toContain("2-4 译码器")
  })

  it("builds 3-person majority voter in NAND without mistaking existing Full Adder and reports hazard-free status", () => {
    const out = tryLocalDigitalAgent(
      "用数字电路设计一个三人多数表决器（A、B、C 至少两人赞成时输出 Y=1），请用全与非门实现并解释最简与或式及是否存在静态竞争冒险",
      { graph: defaultGraph, symbolStandard: "ansi" }
    )
    expect(out?.nextGraph).toBeDefined()
    const analyzed = analyzeCircuitGraph(out!.nextGraph!)
    expect(analyzed.inputLabels).toEqual(["A", "B", "C"])
    expect(analyzed.outputAnalyses[0]?.column).toEqual([0, 0, 0, 1, 0, 1, 1, 1])
    expect(out?.replyText).toContain("无静态 1 冒险")
  })

  it("synthesizes 4-input circuit directly from minterms array via digital_synthesize_truth_table", async () => {
    const startModelRun = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        {
          kind: "tool_call",
          requestId: "req-minterms",
          attemptId: "att-1",
          toolCallId: "tc-minterms",
          toolId: "digital_synthesize_truth_table",
          input: {
            inputNames: ["A", "B", "C", "D"],
            outputs: [{ name: "Y", minterms: [3, 6, 9, 12, 15] }],
            topology: "and-or"
          }
        },
        { kind: "completed", requestId: "req-minterms", attemptId: "att-1", stopReason: "tool_use" }
      ]
    })

    const out = await runDigitalAgentTurn(
      "设计一个四输入电路，十进制非零且能被 3 整除时输出 Y=1",
      { graph: defaultGraph, symbolStandard: "ansi" },
      {
        runId: "run-digital-minterms",
        resolveProvider: async () => ({
          ok: true,
          provider: {
            id: "mock-provider",
            modelId: "mock-model",
            dialect: "deepseek",
            revision: 1,
            capabilities: { tools: "verified", json: "verified", vision: "unknown" }
          }
        }),
        startModelRun
      }
    )
    expect(out.nextGraph).toBeDefined()
    const analyzed = analyzeCircuitGraph(out.nextGraph!)
    expect(analyzed.outputAnalyses[0]?.column).toEqual([0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
  })
})
