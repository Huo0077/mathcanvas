import { describe, expect, it, vi } from "vitest"
import { createEmptyDocument } from "@draw/dsl"

import { createAgentRunner } from "../agent/agentRunner"
import { useAgentStore } from "../agentStore"
import { useFinanceStore } from "../financeStore"
import { useSceneStore } from "../store"
import { computeOptionStrategy } from "./financeAdvancedEngine"
import { computeBreakeven, computeDcf, computeDupont, computeWaterfall, FINANCE_PRESETS } from "./financeEngine"
import { hasFinanceIntent, runFinanceAgentTurn, tryLocalFinanceAgent } from "./financeAgentEngine"

describe("financeAgentEngine (v2 — 11 charts + unified multi-chart sync)", () => {
  const defaultModel = FINANCE_PRESETS[0].build()

  it("accurately separates all 11 finance intents from geometry, higher-math, and digital logic prompts", () => {
    expect(hasFinanceIntent("帮我画一个利润桥瀑布图", "conics")).toBe(true)
    expect(hasFinanceIntent("算一下现金流 NPV 和 IRR", "geometry3d")).toBe(true)
    expect(hasFinanceIntent("画一张估值足球场图", "conics")).toBe(true)
    expect(hasFinanceIntent("分析债权融资与股权融资的 EBIT-EPS 无差别点", "conics")).toBe(true)
    expect(hasFinanceIntent("构建一个牛市看涨价差期权策略并看希腊字母", "conics")).toBe(true)
    expect(hasFinanceIntent("画 Marimekko 市场结构图", "conics")).toBe(true)
    expect(hasFinanceIntent("切换麦肯锡配色", "finance")).toBe(true)

    // 绝不误抢几何、高数、数电题目
    expect(hasFinanceIntent("画一个正方体 ABCD-A1B1C1D1", "finance")).toBe(false)
    expect(hasFinanceIntent("画椭圆 x^2/4 + y^2/3 = 1", "finance")).toBe(false)
    expect(hasFinanceIntent("画一个 2-4 译码器电路", "finance")).toBe(false)
    expect(hasFinanceIntent("求 f(x) = x^3 - 3x 的导数和极值", "finance")).toBe(false)
  })

  it("solves explicit break-even, DCF, Option presets, and What-If prompts offline (Channel A)", () => {
    const beOut = tryLocalFinanceAgent(
      "固定成本 1200 万，单价 20 万，单位变动成本 12 万，当前销量 200，画盈亏平衡图",
      defaultModel
    )
    expect(beOut?.nextModel?.activeChart).toBe("breakeven")
    const beRes = computeBreakeven(beOut!.nextModel!.breakeven)
    expect(beRes.breakevenUnits).toBeCloseTo(150, 6)
    expect(beRes.currentProfit).toBeCloseTo(400, 6)

    const dcfOut = tryLocalFinanceAgent(
      "初始投资 500 万，未来 5 年现金流 120, 155, 185, 210, 230，折现率 10%，算 NPV 和 IRR",
      defaultModel
    )
    expect(dcfOut?.nextModel?.activeChart).toBe("dcf")
    expect(computeDcf(dcfOut!.nextModel!.dcf).irr).toBeGreaterThan(0.2)

    const optOut = tryLocalFinanceAgent("画一个买入跨式期权策略", defaultModel)
    expect(optOut?.nextModel?.activeChart).toBe("options")
    expect(computeOptionStrategy(optOut!.nextModel!.options).breakevens.length).toBe(2)

    const whatIf = tryLocalFinanceAgent("把折现率改成 14%", defaultModel)
    expect(whatIf?.nextModel?.dcf.discountRatePct).toBe(14)
  })

  it("switches all new charts/themes/aspects and enables 3-statement link offline", () => {
    const sw = tryLocalFinanceAgent("切到估值足球场图，用麦肯锡配色，16:9 宽屏", defaultModel)
    expect(sw?.nextModel?.activeChart).toBe("football")
    expect(sw?.nextModel?.theme).toBe("mckinsey")
    expect(sw?.nextModel?.aspectRatio).toBe("16:9")

    const linked = tryLocalFinanceAgent("开启三表联动", defaultModel)
    expect(linked?.nextModel?.unifiedLink).toBe(true)
    expect(linked?.linkedCharts).toEqual(["waterfall", "dupont", "sankey", "variance"])

    const diag = tryLocalFinanceAgent("分析当前财务指标", defaultModel)
    expect(diag?.nextModel).toBeUndefined()
    expect(diag?.replyText).toContain("杜邦 ROE")

    // 包含“画布”二字的只读追问绝不能被误判为本地切图指令
    const qaOnCanvas = tryLocalFinanceAgent(
      "请结合当前画布上的资本结构数据解释一下：为什么在预期 EBIT = 3500 万时应该优先选哪种融资方式？",
      defaultModel
    )
    expect(qaOnCanvas).toBeNull()
  })

  it("executes native finance_set_unified_report tool call to generate 4 synchronized charts in one turn (Channel B)", async () => {
    const startModelRun = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        {
          kind: "tool_call",
          requestId: "req-fin-multi",
          attemptId: "att-1",
          toolCallId: "tc-fin-multi",
          toolId: "finance_set_unified_report",
          input: {
            title: "星辰科技 FY2026 年度财报全景分析",
            unit: "¥亿",
            focusChart: "waterfall",
            revenue: 200,
            cogs: 90,
            rdExpense: 30,
            salesExpense: 25,
            adminExpense: 15,
            interestExpense: 5,
            taxExpense: 7,
            totalAssets: 260,
            equity: 140,
            budgetRevenue: 190,
            budgetCogs: 88,
            budgetOpex: 68
          }
        },
        { kind: "completed", requestId: "req-fin-multi", attemptId: "att-1", stopReason: "tool_use" }
      ]
    })

    const out = await runFinanceAgentTurn(
      "星辰科技全年营收 200 亿，成本 90 亿，研发 30 亿、销售 25 亿、管理 15 亿，利息 5 亿、所得税 7 亿，总资产 260 亿，权益 140 亿，帮我生成全套财报图表",
      defaultModel,
      {
        runId: "run-fin-multi",
        resolveProvider: async () => ({
          ok: true,
          provider: {
            id: "mock-ds",
            modelId: "deepseek-v4-flash",
            dialect: "deepseek",
            revision: 2,
            capabilities: { tools: "verified", json: "verified", vision: "unknown" }
          }
        }),
        startModelRun
      }
    )

    expect(startModelRun).toHaveBeenCalledTimes(1)
    expect(out.nextModel?.unifiedLink).toBe(true)
    expect(out.linkedCharts).toEqual(["waterfall", "dupont", "sankey", "variance"])
    expect(computeWaterfall(out.nextModel!.waterfall).finalValue).toBe(28)
    expect(computeDupont(out.nextModel!.dupont).roe).toBeCloseTo(28 / 140, 6)
  })

  it("integrates end-to-end through createAgentRunner: updates useFinanceStore, switches workspace, and writes receipt", async () => {
    const doc = createEmptyDocument("conics")
    useSceneStore.setState({
      document: doc,
      workspaceDocuments: { [doc.workspace]: doc },
      history: [],
      future: [],
      error: null
    })
    useFinanceStore.getState().resetToDefault()
    await useAgentStore.getState().clearAll()

    const prompt = "初始投资 500 万，未来 5 年现金流 120, 155, 185, 210, 230，折现率 10%，算 NPV 和 IRR"
    await useAgentStore.getState().sendPrompt(prompt)
    const userMessage = useAgentStore
      .getState()
      .activeConversation!.messages.filter((m) => m.role === "user")
      .at(-1)!

    const runner = createAgentRunner()
    const res = await runner.run(prompt, userMessage.id)
    expect(res.phase).toBe("completed")

    expect(useSceneStore.getState().document.workspace).toBe("finance")
    expect(useFinanceStore.getState().model.activeChart).toBe("dcf")
    expect(useFinanceStore.getState().agentNotice?.summary).toContain("NPV")

    const reply = useAgentStore.getState().activeConversation!.messages.at(-1)!
    expect(reply.pending).toBe(false)
    expect(reply.commit?.status).toBe("committed")
    expect(reply.text).toContain("IRR")
  })

  it("folds multiple parallel finance tool_calls sequentially onto the same model without dropping later calls", async () => {
    const startModelRun = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        {
          kind: "tool_call",
          requestId: "req-fin-dual",
          attemptId: "att-1",
          toolCallId: "tc-1",
          toolId: "finance_set_waterfall",
          input: {
            title: "利润桥",
            unit: "¥万",
            items: [
              { label: "营收", amount: 1200, kind: "start" },
              { label: "营业成本", amount: -660, kind: "delta" },
              { label: "费用", amount: -240, kind: "delta" },
              { label: "税息", amount: -90, kind: "delta" },
              { label: "净利润", amount: 0, kind: "total" }
            ]
          }
        },
        {
          kind: "tool_call",
          requestId: "req-fin-dual",
          attemptId: "att-1",
          toolCallId: "tc-2",
          toolId: "finance_set_dupont",
          input: {
            title: "杜邦分析",
            unit: "¥万",
            revenue: 1200,
            netIncome: 210,
            totalAssets: 1500,
            equity: 800
          }
        },
        { kind: "completed", requestId: "req-fin-dual", attemptId: "att-1", stopReason: "tool_use" }
      ]
    })

    const out = await runFinanceAgentTurn(
      "某公司本年营收 1200 万、总资产 1500 万、净资产 800 万、净利润 210 万，请生成利润桥和杜邦分析图",
      defaultModel,
      {
        runId: "run-fin-dual",
        resolveProvider: async () => ({
          ok: true,
          provider: {
            id: "mock-ds",
            modelId: "deepseek-v4-flash",
            dialect: "deepseek",
            revision: 2,
            capabilities: { tools: "verified", json: "verified", vision: "unknown" }
          }
        }),
        startModelRun
      }
    )

    expect(out.nextModel).toBeDefined()
    expect(out.linkedCharts).toEqual(["waterfall", "dupont"])
    expect(computeWaterfall(out.nextModel!.waterfall).finalValue).toBe(210)
    expect(out.nextModel!.dupont.netIncome).toBe(210)
    expect(computeDupont(out.nextModel!.dupont).roe).toBeCloseTo(210 / 800, 6)
  })
})
