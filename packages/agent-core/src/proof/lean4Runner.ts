/**
 * 真正去起 `lean.exe` 的那一层（N5b）。与判据层分开是这个任务能上 CI 的原因：`lean4Adapter.ts` 只认一个注入的
 * `Lean4Runner`，而这一层是它的 Node 实现。
 */

import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { Lean4RunRequest, Lean4RunResult, Lean4Runner } from "./lean4Adapter"

export interface CreateLean4RunnerOptions {
  /** 临时文件落在哪儿；缺省系统临时目录。测试可以注入。 */
  tempRoot?: string
}

/**
 * **生成一个真的会起进程的 runner**。
 *
 * 超时用 `AbortController`：到点就 abort ⇒ Node 杀掉子进程 ⇒ `close` 事件带着 `code = null`
 * 回来。**这一点很重要**：被墙钟杀掉的那次运行**不是**"Lean 说失败了"，
 * 判据层靠 `timedOut` 这两个字把它分流成 `timeout`，而不是拿半截输出当证据。
 */
export function createLean4Runner(options: CreateLean4RunnerOptions = {}): Lean4Runner {
  return async (request: Lean4RunRequest): Promise<Lean4RunResult> => {
    if (request.leanPath.trim().length === 0) {
      return {
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: 0,
        timedOut: false,
        unavailableReason: "没有可用的 Lean 可执行文件（`resolveLean4Toolchain` 返回 null）。"
      }
    }
    const root = await mkdtemp(path.join(options.tempRoot ?? tmpdir(), "draw-lean4-"))
    const fileName = `Goal_${Math.random().toString(36).slice(2, 10)}.lean`
    const filePath = path.join(root, fileName)
    await writeFile(filePath, request.source, "utf8")
    const started = Date.now()
    try {
      return await runOnce(request, filePath, started)
    } finally {
      // 无论成功失败都清掉：这个目录里只有我们生成的那一个文件。
      await rm(root, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

async function runOnce(request: Lean4RunRequest, filePath: string, started: number): Promise<Lean4RunResult> {
  const useLake = request.lakePath !== null && request.lakePath.trim().length > 0
  const command = useLake ? request.lakePath! : request.leanPath
  // `lake env lean <file>`：让 lake 把 mathlib 的搜索路径算好再交给 lean。
  const argv = useLake ? ["env", "lean", filePath] : [filePath]

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1, request.timeoutMs))
  if (request.signal !== undefined) {
    request.signal.addEventListener("abort", () => controller.abort(), { once: true })
  }

  return await new Promise<Lean4RunResult>((resolve) => {
    let stdout = ""
    let stderr = ""
    let settled = false
    const finish = (result: Lean4RunResult) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    let child
    try {
      child = spawn(command, argv, { cwd: request.projectDir, signal: controller.signal, windowsHide: true })
    } catch (error) {
      clearTimeout(timer)
      resolve({
        exitCode: null,
        stdout: "",
        stderr: "",
        durationMs: Date.now() - started,
        timedOut,
        unavailableReason: `无法启动 ${command}：${error instanceof Error ? error.message : String(error)}`
      })
      return
    }
    child.stdout?.on("data", (chunk: unknown) => {
      stdout += typeof chunk === "string" ? chunk : String(chunk)
    })
    child.stderr?.on("data", (chunk: unknown) => {
      stderr += typeof chunk === "string" ? chunk : String(chunk)
    })
    child.on("error", (error: Error) => {
      finish({
        exitCode: null,
        stdout,
        stderr: `${stderr}\n${error.message}`.trim(),
        durationMs: Date.now() - started,
        timedOut,
        ...(timedOut ? {} : { unavailableReason: `无法启动 ${command}：${error.message}` })
      })
    })
    child.on("close", (code: number | null) => {
      finish({
        exitCode: timedOut ? null : code,
        stdout,
        stderr,
        durationMs: Date.now() - started,
        timedOut
      })
    })
  })
}
