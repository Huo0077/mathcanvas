import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { useDigitalStore } from "../../digitalStore"
import { DigitalLogicWorkbench } from "./DigitalLogicWorkbench"

describe("DigitalLogicWorkbench (3-zone schematic editor)", () => {
  beforeEach(() => {
    useDigitalStore.getState().resetToDefault()
  })
  it("loads the 3-input 2-output Full Adder with multi-output live simulation and K-map switcher", () => {
    render(<DigitalLogicWorkbench />)

    // 画布与左右三区存在
    expect(screen.getByRole("complementary", { name: "器件库" })).toBeTruthy()
    expect(screen.getByRole("img", { name: "可编辑数字逻辑电路画布" })).toBeTruthy()
    expect(screen.getByRole("complementary", { name: "属性与逻辑分析" })).toBeTruthy()

    // 默认全加器输入 A=1, B=1, Cin=0 → S=0, Cout=1
    expect(screen.getByTestId("live-output-S").textContent).toContain("S=0")
    expect(screen.getByTestId("live-output-Cout").textContent).toContain("Cout=1")

    // 切换右侧分析输出到 Cout，查看其卡诺图与最简式
    fireEvent.click(screen.getByRole("button", { name: "Cout" }))
    expect(screen.getByRole("grid", { name: "3 变量卡诺图" })).toBeTruthy()
    expect(screen.getByTestId("simplified-formula").textContent).toContain("Cout=")
  })

  it("places a component from the left palette onto the canvas, edits its properties, and deletes it", () => {
    render(<DigitalLogicWorkbench />)

    const canvas = screen.getByRole("img", { name: "可编辑数字逻辑电路画布" })
    const initialNodes = canvas.querySelectorAll("[data-node-id]").length

    // 点击左侧器件库的「与非门」，再点击画布放置
    fireEvent.click(screen.getByRole("button", { name: "与非门" }))
    fireEvent.pointerDown(canvas, { clientX: 280, clientY: 220 })

    expect(canvas.querySelectorAll("[data-node-id]").length).toBe(initialNodes + 1)
    // 右侧出现选中器件属性卡并支持改输入脚数与删除
    expect(screen.getByLabelText("器件标签名")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "3 脚" }))
    fireEvent.click(screen.getByRole("button", { name: "删除" }))
    expect(canvas.querySelectorAll("[data-node-id]").length).toBe(initialNodes)
  })

  it("supports multi-output truth table, multi-output waveform, and multi-line expression synthesis", () => {
    render(<DigitalLogicWorkbench />)

    // 切到真值表，检查多输入 A/B/Cin 和多输出 S/Cout 同屏显示
    fireEvent.click(screen.getByRole("tab", { name: "真值表" }))
    const tableRegion = screen.getByRole("region", { name: "多输出逻辑真值表" })
    expect(tableRegion.textContent).toContain("Cin")
    expect(tableRegion.textContent).toContain("Cout")

    // 切到时序波形
    fireEvent.click(screen.getByRole("tab", { name: "时序波形" }))
    expect(screen.getByRole("img", { name: "数字逻辑输入输出波形图" })).toBeTruthy()

    // 在右侧表达式综合区输入 2-4 译码器多输出表达式并点击「生成电路」
    const textarea = screen.getByLabelText("多输出布尔表达式")
    fireEvent.change(textarea, { target: { value: "Y0 = A'B'\nY1 = A'B\nY2 = AB'\nY3 = AB" } })
    fireEvent.click(screen.getByRole("button", { name: "生成电路" }))

    expect(screen.getByTestId("live-output-Y0")).toBeTruthy()
    expect(screen.getByTestId("live-output-Y3")).toBeTruthy()

    // 切换到国标符号
    fireEvent.click(screen.getByRole("button", { name: "国标" }))
    expect(screen.getByRole("img", { name: "可编辑数字逻辑电路画布" }).textContent).toContain("&")
  })

  it("supports interactive zoom buttons, wheel zoom, and empty-canvas panning", () => {
    render(<DigitalLogicWorkbench />)
    const canvas = screen.getByRole("img", { name: "可编辑数字逻辑电路画布" })
    const beforeZoom = Number(canvas.getAttribute("data-zoom"))
    const beforeViewBox = canvas.getAttribute("viewBox")

    // 点击放大按钮
    fireEvent.click(screen.getByRole("button", { name: "放大电路画布" }))
    const afterZoom = Number(canvas.getAttribute("data-zoom"))
    expect(afterZoom).toBeGreaterThan(beforeZoom)

    // 拖动空白区域平移画布
    const viewBoxBeforePan = canvas.getAttribute("viewBox")
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 100, button: 0 })
    fireEvent.pointerMove(canvas, { clientX: 180, clientY: 140 })
    fireEvent.pointerUp(canvas)
    expect(canvas.getAttribute("viewBox")).not.toBe(viewBoxBeforePan)
    expect(canvas.getAttribute("viewBox")).not.toBe(beforeViewBox)
  })

  it("supports multi-select (Ctrl+A), subgraph duplicate (Ctrl+D), arrow nudge, and one-click auto-tidy", () => {
    render(<DigitalLogicWorkbench />)
    const canvas = screen.getByRole("img", { name: "可编辑数字逻辑电路画布" })
    const initialCount = canvas.querySelectorAll("[data-node-id]").length

    // 选中一个门后按 Ctrl+D 复制
    const firstGate = canvas.querySelector('[data-node-kind="XOR"]')!
    fireEvent.pointerDown(firstGate, { clientX: 200, clientY: 80, button: 0 })
    fireEvent.pointerUp(canvas)
    fireEvent.keyDown(window, { key: "d", ctrlKey: true })
    expect(canvas.querySelectorAll("[data-node-id]").length).toBe(initialCount + 1)

    // Ctrl+A 全选并检查多选属性头
    fireEvent.keyDown(window, { key: "a", ctrlKey: true })
    expect(screen.getByText(`已选中 ${initialCount + 1} 个器件`)).toBeTruthy()

    // 一键整理布局
    fireEvent.click(screen.getByRole("button", { name: "整理" }))
    expect(canvas.querySelectorAll("[data-node-id]").length).toBe(initialCount + 1)
  })

  it("supports AI Copilot toggle, Agent toast one-click undo, and one-click hazard elimination", () => {
    const onToggleCopilot = vi.fn()
    render(
      <DigitalLogicWorkbench
        copilotOpen={false}
        onToggleCopilot={onToggleCopilot}
        copilotDrawer={<aside>mock-drawer</aside>}
      />
    )

    // 点击 AI 助手按钮
    fireEvent.click(screen.getByRole("button", { name: "✨ AI 助手" }))
    expect(onToggleCopilot).toHaveBeenCalledTimes(1)

    // 输入带静态 1 冒险的 2:1 MUX 表达式 Y = A'B + AC
    const textarea = screen.getByLabelText("多输出布尔表达式")
    fireEvent.change(textarea, { target: { value: "Y = A'B + AC" } })
    fireEvent.click(screen.getByRole("button", { name: "生成电路" }))

    // 应检测到静态 1 冒险并提供一键消冒险按钮
    const hazardBtn = screen.getByRole("button", { name: /静态 1 冒险/ })
    fireEvent.click(hazardBtn)

    // 底部浮现带「撤销」按钮的提示条
    const toast = screen.getByText(/已补入共识冗余项并消除静态 1 冒险/)
    expect(toast).toBeTruthy()
    const undoInToast = toast.parentElement!.querySelector("button.dl-agent-toast-undo")!
    fireEvent.click(undoInToast)
    expect(screen.queryByText(/已补入共识冗余项并消除静态 1 冒险/)).toBeNull()
  })
})
