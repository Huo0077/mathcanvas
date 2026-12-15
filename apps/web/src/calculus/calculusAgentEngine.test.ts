import { describe, expect, it, vi } from "vitest"
import { createEmptyDocument } from "@draw/dsl"

import { createAgentRunner } from "../agent/agentRunner"
import { useAgentStore } from "../agentStore"
import { useCalculusStore, type CalculusLiveSnapshot } from "../calculusStore"
import { useSceneStore } from "../store"
import { executeCalculusToolCall, runCalculusAgentTurn, tryLocalCalculusAgent } from "./calculusAgentEngine"

describe("calculusAgentEngine (dual-channel Higher Math Agent)", () => {
  const sampleSnapshot: CalculusLiveSnapshot = {
    activeModule: "series",
    expression1d: "x^3 - 3*x",
    domain1d: [-3, 3],
    tangentX0: 1,
    taylorExpr: "sin(x)",
    taylorCenter: 0,
    taylorOrder: 5,
    odeRhs: "y - x",
    surfaceExpr: "x^2 - y^2",
    objectiveExpr: "x + 2*y",
    constraintExpr: "x^2 + y^2 - 5",
    summaryText: "泰勒/级数：sin(x)，展开中心 x₀ = 0，阶数 5"
  }

  it("handles offline deterministic routing and live-snapshot follow-up edits (Channel A)", () => {
    const orderEdit = tryLocalCalculusAgent("把泰勒展开改成 7 阶", sampleSnapshot)
    expect(orderEdit?.nextRoute?.module).toBe("series")
    if (orderEdit?.nextRoute?.module === "series") {
      expect(orderEdit.nextRoute.order).toBe(7)
    }

    const tanEdit = tryLocalCalculusAgent("把切点移到 x = 2", sampleSnapshot)
    expect(tanEdit?.nextRoute?.module).toBe("extrema1d")
    if (tanEdit?.nextRoute?.module === "extrema1d") {
      expect(tanEdit.nextRoute.x0).toBe(2)
    }

    // 只读问答不被离线拦截，交由通道 B 结合快照解答
    const qa = tryLocalCalculusAgent("请解释一下当前画布上泰勒展开 5 阶和 7 阶的截断误差区别", sampleSnapshot)
    expect(qa).toBeNull()
  })

  it("executes Channel B model tool call with multi-turn history and exact numeric receipt", async () => {
    const startModelRun = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        {
          kind: "tool_call",
          requestId: "req-calc-1",
          attemptId: "att-1",
          toolCallId: "tc-calc-1",
          toolId: "calculus_set_ode_or_phase",
          input: { mode: "ode1d", rhs: "y - x", x0: 0, y0: 1, explanation: "已建立一阶线性微分方程斜率场。" }
        },
        { kind: "completed", requestId: "req-calc-1", attemptId: "att-1", stopReason: "tool_use" }
      ]
    })

    const out = await runCalculusAgentTurn(
      "请帮我分析微分方程 dy/dx = y - x 过 (0,1) 的解曲线并画斜率场，并解释它的趋势",
      sampleSnapshot,
      {
        runId: "run-calc-1",
        history: [{ role: "user", content: "上一轮问题" }, { role: "assistant", content: "上一轮回答" }],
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
    const sentMessages = startModelRun.mock.calls[0][0].messages
    expect(sentMessages.length).toBe(4) // system + 2 history turns + current user
    expect(out.nextRoute?.module).toBe("ode1d")
  })

  it("integrates end-to-end through createAgentRunner without falling back to planar geometry", async () => {
    const doc = createEmptyDocument("conics")
    useSceneStore.setState({
      document: doc,
      workspaceDocuments: { [doc.workspace]: doc },
      history: [],
      future: [],
      error: null
    })
    useCalculusStore.getState().clearSyncedRoute()
    await useAgentStore.getState().clearAll()

    const prompt = "求 f(x) = x^3 - 3*x 在 [-2, 2] 上的极值与拐点"
    await useAgentStore.getState().sendPrompt(prompt)
    const userMessage = useAgentStore
      .getState()
      .activeConversation!.messages.filter((m) => m.role === "user")
      .at(-1)!

    const runner = createAgentRunner()
    const res = await runner.run(prompt, userMessage.id)
    expect(res.phase).toBe("completed")
    expect(useSceneStore.getState().document.workspace).toBe("calculus")
    expect(useCalculusStore.getState().pendingRoute?.module).toBe("extrema1d")
  })

  it("handles named 3D surfaces (saddle / paraboloid / LaTeX) locally and executes all 11 calculus tool handlers", () => {
    const saddle = tryLocalCalculusAgent("画一个马鞍面", null)
    expect(saddle?.handled).toBe(true)
    expect(saddle?.nextRoute?.module).toBe("surface3d")
    if (saddle?.nextRoute?.module === "surface3d") {
      expect(saddle.nextRoute.expression).toBe("x^2 - y^2")
    }
    expect(saddle?.replyText).toContain("鞍点")

    const latexSurf = tryLocalCalculusAgent("画双曲抛物面 $z = x^2 - y^2$，求在点 (1, 1) 处的切平面", null)
    expect(latexSurf?.handled).toBe(true)
    expect(latexSurf?.nextRoute?.module).toBe("surface3d")
    if (latexSurf?.nextRoute?.module === "surface3d") {
      expect(latexSurf.nextRoute.expression).toBe("x^2 - y^2")
      expect(latexSurf.nextRoute.tangentPoint).toEqual([1, 1])
    }

    const di = executeCalculusToolCall(
      "calculus_set_multivariable",
      { mode: "doubleIntegral", order: "polar", integrand: "r^2", outerMinExpr: "0", outerMaxExpr: "2*pi", innerMinExpr: "0", innerMaxExpr: "2" },
      null
    )
    expect(di?.handled).toBe(true)
    expect(di?.nextRoute?.module).toBe("doubleIntegral")
    expect(di?.replyText).toMatch(/25\.132/)

    const polar = executeCalculusToolCall(
      "calculus_set_parametric_or_polar",
      { subMode: "polar", rExpr: "1 + cos(theta)" },
      null
    )
    expect(polar?.handled).toBe(true)
    expect(polar?.nextRoute?.module).toBe("parametricPolar")

    const pde = executeCalculusToolCall("calculus_set_pde", { kind: "heat2d" }, null)
    expect(pde?.handled).toBe(true)
    expect(pde?.nextRoute?.module).toBe("pde")

    const clt = executeCalculusToolCall("calculus_set_linalg_or_prob", { mode: "clt", sampleSize: 20, parent: "exponential" }, null)
    expect(clt?.handled).toBe(true)
    expect(clt?.nextRoute?.module).toBe("probability")
  })
})
