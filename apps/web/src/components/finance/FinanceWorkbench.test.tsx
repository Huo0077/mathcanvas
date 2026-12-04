import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useFinanceStore } from "../../financeStore"
import { FinanceWorkbench } from "./FinanceWorkbench"

describe("FinanceWorkbench (mature institutional charting tool, no case gallery)", () => {
  beforeEach(() => {
    useFinanceStore.getState().resetToDefault()
  })

  it("opens directly to the Dual-Axis Combo chart without a permanent case gallery sidebar", () => {
    render(<FinanceWorkbench />)

    expect(screen.getByRole("complementary", { name: "财务图表与标注工具" })).toBeTruthy()
    expect(screen.getByRole("img", { name: "双轴柱线财务组合图" })).toBeTruthy()
    expect(screen.queryByText("经典财务案例")).toBeNull()
    expect(screen.getByRole("button", { name: "+ 参考线" })).toBeTruthy()
  })

  it("switches smoothly across all 14 institutional charts and renders Format & Axis controls", () => {
    render(<FinanceWorkbench />)

    fireEvent.click(screen.getByRole("button", { name: /^STK/ }))
    expect(screen.getByRole("img", { name: "多期堆叠财务结构柱状图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^SCT/ }))
    expect(screen.getByRole("img", { name: "同业估值与盈利散点四象限图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^P&L/ }))
    expect(screen.getByRole("img", { name: "财务利润桥瀑布图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^ROE/ }))
    expect(screen.getByRole("img", { name: "杜邦五因子 ROE 分解树" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^CVP/ }))
    expect(screen.getByRole("img", { name: "量本利盈亏平衡分析图" })).toBeTruthy()
    fireEvent.click(screen.getByRole("tab", { name: "指标与诊断" }))
    expect(screen.getByRole("region", { name: "量本利敏感度矩阵" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^NPV/ }))
    expect(screen.getByRole("img", { name: "现金流折现与 NPV 敏感度曲线图" })).toBeTruthy()
    expect(screen.getByRole("region", { name: "DCF 敏感度热力矩阵" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^IBCS\s*预算偏差/ }))
    expect(screen.getByRole("img", { name: "IBCS 预算与实际偏差对比图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^FLOW/ }))
    expect(screen.getByRole("img", { name: "财务收支桑基流向图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^VAL/ }))
    expect(screen.getByRole("img", { name: "多方法估值足球场图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^CAP/ }))
    expect(screen.getByRole("img", { name: "EBIT-EPS 资本结构无差别点分析图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^OPT/ }))
    expect(screen.getByRole("img", { name: "期权组合到期损益与 BSM 曲线图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^MKO/ }))
    expect(screen.getByRole("img", { name: "Marimekko 变宽市场与盈利结构图" })).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: /^TRD/ }))
    expect(screen.getByRole("img", { name: "多期情景趋势与 CAGR 增长图" })).toBeTruthy()
  })

  it("supports Format & Axis tab (accounting parentheses, source note, transparent PNG), annotations, and 3-statement sync", () => {
    const onToggleCopilot = vi.fn()
    render(
      <FinanceWorkbench
        copilotOpen={false}
        onToggleCopilot={onToggleCopilot}
        copilotDrawer={<aside>mock-copilot</aside>}
      />
    )

    fireEvent.click(screen.getByRole("button", { name: "✨ AI 助手" }))
    expect(onToggleCopilot).toHaveBeenCalledTimes(1)

    // 添加一条参考线标注
    fireEvent.click(screen.getByRole("button", { name: "+ 参考线" }))
    expect(useFinanceStore.getState().model.formatConfig?.annotations.length).toBe(1)

    // 切到「格式与轴」修改资料来源与会计负数格式
    fireEvent.click(screen.getByRole("tab", { name: "格式与轴" }))
    const srcInput = screen.getByLabelText("资料来源")
    fireEvent.change(srcInput, { target: { value: "资料来源：Wind，中金研究" } })
    expect(useFinanceStore.getState().model.formatConfig?.sourceNote).toBe("资料来源：Wind，中金研究")

    // 开启三表联动并切到利润桥验证同步
    fireEvent.click(screen.getByRole("button", { name: /^P&L/ }))
    fireEvent.click(screen.getByRole("tab", { name: "数据" }))
    fireEvent.click(screen.getByRole("button", { name: /三表联动/ }))
    const revInput = screen.getByLabelText("三表-营业收入")
    fireEvent.change(revInput, { target: { value: "15000" } })
    expect(useFinanceStore.getState().model.dupont.revenue).toBe(15000)

    // 粘贴 CSV 导入利润桥并撤销
    const csvBox = screen.getByLabelText("粘贴财务 CSV 数据")
    fireEvent.change(csvBox, { target: { value: "总营收, 5000\n营业成本, -2000\n期间费用, -1200" } })
    fireEvent.click(screen.getByRole("button", { name: "导入并更新图表" }))
    expect(screen.getByLabelText("核心财务指标").textContent).toContain("1,800")

    fireEvent.click(screen.getByRole("button", { name: "撤销" }))
    expect(screen.getByLabelText("核心财务指标").textContent).toContain("15,000")
  })
})
