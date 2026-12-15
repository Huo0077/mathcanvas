import { describe, expect, it } from "vitest"

import type { Workspace } from "@draw/dsl"
import frozen36 from "../../../../test-fixtures/reliability/drawing-contracts-36.json"
import { extractConversationHistory, routeAgentDomain, WORKSPACE_COPILOT_META } from "./agentDomainRouter"

describe("agentDomainRouter (unified 4-domain arbitration & multi-turn memory)", () => {
  it("prevents cross-domain hijack: Finance prompt from Digital workspace routes to finance", () => {
    expect(routeAgentDomain("画一个利润桥瀑布图", "digital")).toBe("finance")
    expect(routeAgentDomain("画双轴组合图展示营收和毛利率", "digital")).toBe("finance")
    expect(routeAgentDomain("画一个全加器逻辑电路", "finance")).toBe("digital")
    expect(routeAgentDomain("画一个正方体 ABCD-A1B1C1D1", "finance")).toBe("geometry")
    expect(routeAgentDomain("画椭圆 x^2/9 + y^2/4 = 1", "calculus")).toBe("geometry")
    expect(routeAgentDomain("求 f(x) = x^3 - 3x 的极值与拐点", "conics")).toBe("calculus")
  })

  it("keeps ambiguous multi-turn follow-ups sticky to the active workspace", () => {
    expect(routeAgentDomain("把刚才的成本改成 180 再算一遍", "finance")).toBe("finance")
    expect(routeAgentDomain("在刚才那个表决器基础上再加一个输入 D", "digital")).toBe("digital")
    expect(routeAgentDomain("把刚才展开的阶数改成 7 阶", "calculus")).toBe("calculus")
    expect(routeAgentDomain("把这条线加粗标红", "conics")).toBe("geometry")
  })

  it("does not let Finance '最大收益/最大亏损' trigger Calculus", () => {
    expect(routeAgentDomain("这个策略的最大收益和最大亏损是多少？", "finance")).toBe("finance")
  })

  it("extracts bounded multi-turn conversation history cleanly", () => {
    const msgs = [
      { id: "m1", role: "user", text: "第一轮提问" },
      { id: "m2", role: "assistant", text: "第一轮回答" },
      { id: "m3", role: "user", text: "第二轮提问" },
      { id: "m4", role: "assistant", text: "", pending: true }
    ]
    const history = extractConversationHistory(msgs, "m3", 6)
    expect(history).toEqual([
      { role: "user", content: "第一轮提问" },
      { role: "assistant", content: "第一轮回答" }
    ])
  })

  it("provides workspace-specific Copilot metadata for all 6 workspaces", () => {
    for (const ws of ["conics", "geometry3d", "cad", "calculus", "digital", "finance"] as const) {
      expect(WORKSPACE_COPILOT_META[ws].label.length).toBeGreaterThan(0)
      expect(WORKSPACE_COPILOT_META[ws].quickPrompts.length).toBeGreaterThanOrEqual(3)
    }
  })

  it("never hijacks any of the 36 frozen high-school geometry/conics cases (including GK-P08 hyperbola asymptote & JT-P08 PB slope)", () => {
    const cases = (frozen36 as { cases: Array<{ id: string; prompt: string; workspace: Workspace }> }).cases
    expect(cases.length).toBe(36)
    for (const c of cases) {
      expect(
        routeAgentDomain(c.prompt, c.workspace),
        `case ${c.id} must stay in geometry`
      ).toBe("geometry")
    }
    // Valuation terms with explicit context still route to finance; bare segment names PB/PE stay in geometry
    expect(routeAgentDomain("画一个同业 P/E vs ROE 估值散点图", "conics")).toBe("finance")
    expect(routeAgentDomain("点 P 到点 B 连线 PB 且 PE 垂直于底面", "geometry3d")).toBe("geometry")
    expect(routeAgentDomain("y = x", "conics")).toBe("geometry")
  })

  it("routes 3D explicit & named surfaces (saddle, hyperbolic/elliptic paraboloid, monkey saddle, Mexican hat) from any workspace to calculus", () => {
    for (const ws of ["conics", "geometry3d", "digital", "finance"] as const) {
      expect(routeAgentDomain("画一个马鞍面", ws)).toBe("calculus")
      expect(routeAgentDomain("画双曲抛物面 z = x² - y²", ws)).toBe("calculus")
      expect(routeAgentDomain("画一个椭圆抛物面 z = x^2 + y^2", ws)).toBe("calculus")
      expect(routeAgentDomain("画猴鞍面 z = x^3 - 3*x*y^2", ws)).toBe("calculus")
      expect(routeAgentDomain("画曲面 z = sin(x) * cos(y)", ws)).toBe("calculus")
    }
  })
})
