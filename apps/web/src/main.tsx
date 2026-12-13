import "./styles/stix-fonts.css"
import {
  applyCanvasLabelPrefs,
  applyFontScale,
  applyReducedMotion,
  loadCanvasLabelPrefs,
  loadFontScale,
  loadReducedMotion
} from "./uiPreferences"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import { App } from "./App"
import { AppErrorBoundary } from "./components/AppErrorBoundary"
import { invokeDesktop, isDesktopShell } from "./services/desktopRuntime"
import "./styles/global.css"
// Agent 工作区样式表在 Block 4 随 Agent 组件下沉；其余非首屏工作区（settings / calculus / digital / finance）已随对应懒加载组件按需拆包。
import "./styles/agent.css"
import "./styles/workspace-layout.css"

applyReducedMotion(loadReducedMotion())
applyFontScale(loadFontScale())
applyCanvasLabelPrefs(loadCanvasLabelPrefs())

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary scope="app">
      {/* 纸纹滤镜由 `App` 自己渲染（它的 CSS 就在 App 的可视子树里，见 `components/PaperTexture.tsx`）。 */}
      <App />
    </AppErrorBoundary>
  </StrictMode>
)

/**
 * **受闸的评测跑**（Task 20）：只有带 `--exam-run <报告路径>` 启动的桌面壳才会走到这里。
 *
 * 放在渲染之后、"发出去不管"：它**不改界面**（评测跑不需要人看窗口），
 * 浏览器里 `exam_run_target` 那条 IPC 直接失败、这个调用立刻返回 ——
 * 所以普通开发与测试一点都感觉不到它存在。跑完由它把报告交给 Rust 并退出。
 */
async function probeAndRunExamFromShell(): Promise<void> {
  if (!isDesktopShell()) return
  try {
    const target = await invokeDesktop<string | null>("exam_run_target")
    if (target === null || target.trim() === "") return
    const { maybeRunExamFromShell } = await import("./agent/fixtures/examRunCli")
    await maybeRunExamFromShell()
  } catch {
    // 非评测启动或 IPC 不可用时静默跳过，零首屏加载代价。
  }
}

void probeAndRunExamFromShell()
