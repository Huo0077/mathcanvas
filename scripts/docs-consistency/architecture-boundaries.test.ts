import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const REPO_ROOT = process.cwd()

function collectProductionTsFiles(relRoot: string): string[] {
  const out = execFileSync("git", ["ls-files", "-z", relRoot], { cwd: REPO_ROOT })
  const prefix = `${relRoot.replace(/\\/g, "/")}/`
  return new TextDecoder()
    .decode(out)
    .split("\0")
    .filter(
      (file) =>
        file.length > 0 &&
        (file.endsWith(".ts") || file.endsWith(".tsx")) &&
        !file.endsWith(".test.ts") &&
        !file.endsWith(".test.tsx") &&
        !file.endsWith(".d.ts") &&
        existsSync(path.join(REPO_ROOT, file))
    )
    .map((file) => (file.startsWith(prefix) ? file.slice(prefix.length) : file))
}

function findStaticImportCycles(relRoot: string): string[] {
  const rootDir = path.join(REPO_ROOT, relRoot)
  const files = collectProductionTsFiles(relRoot)
  const fileSet = new Set(files)
  const graph = new Map<string, string[]>()

  for (const rel of files) {
    const abs = path.join(rootDir, rel)
    const content = readFileSync(abs, "utf8")
    const deps = new Set<string>()
    for (const match of content.matchAll(/^import\s+(?!type\s)[\s\S]*?from\s+"(\.[^"]+)"/gm)) {
      const spec = match[1]!
      const base = path.relative(rootDir, path.resolve(path.dirname(abs), spec)).replace(/\\/g, "/")
      for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
        if (fileSet.has(candidate)) {
          deps.add(candidate)
          break
        }
      }
    }
    graph.set(rel, [...deps])
  }

  const visited = new Set<string>()
  const stack = new Set<string>()
  const cycles: string[] = []

  const dfs = (node: string, trail: string[]) => {
    visited.add(node)
    stack.add(node)
    for (const next of graph.get(node) ?? []) {
      if (stack.has(next)) {
        const start = trail.indexOf(next)
        cycles.push(trail.slice(start).concat(next).join(" -> "))
      } else if (!visited.has(next)) {
        dfs(next, [...trail, next])
      }
    }
    stack.delete(node)
  }

  for (const file of files) {
    if (!visited.has(file)) dfs(file, [file])
  }
  return cycles
}

describe("架构边界守卫：无循环依赖、首屏隔离与巨型文件上限", () => {
  const packageRoots: readonly [string, string][] = [
    ["@draw/dsl", "packages/dsl/src"],
    ["@draw/geometry-kernel", "packages/geometry-kernel/src"],
    ["@draw/scene-graph", "packages/scene-graph/src"],
    ["@draw/agent-core", "packages/agent-core/src"],
    ["@draw/web", "apps/web/src"]
  ]

  for (const [label, relRoot] of packageRoots) {
    it(`${label} 内部不存在静态循环依赖`, () => {
      const absRoot = path.join(REPO_ROOT, relRoot)
      expect(existsSync(absRoot)).toBe(true)
      const cycles = findStaticImportCycles(relRoot)
      expect(cycles, `${label} 发现静态循环依赖：\n${cycles.join("\n")}`).toEqual([])
    })
  }

  it("App.tsx 不得静态导入重型懒加载工作区或 AI 会话/编排内核", () => {
    const appSource = readFileSync(path.join(REPO_ROOT, "apps/web/src/App.tsx"), "utf8")
    const staticImports = [...appSource.matchAll(/^import\s+(?!type\s)[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]!)
    const forbidden = [
      "ThreeSceneView",
      "CalculusWorkbench",
      "DigitalLogicWorkbench",
      "FinanceWorkbench",
      "CadWorkbenchContainer",
      "SettingsWorkspace",
      "AgentWorkspace",
      "CopilotDrawer",
      "agentRunner",
      "agentStore",
      "dsActionTools"
    ]
    const violations = staticImports.filter((spec) => forbidden.some((token) => spec.includes(token)))
    expect(violations, `App.tsx 静态引入了必须懒加载/桥接的重型模块：${violations.join(", ")}`).toEqual([])
  })

  it("全仓非测试生产源码不得出现超过 3000 行的巨型单文件", () => {
    const oversized: string[] = []
    for (const [, relRoot] of packageRoots) {
      const absRoot = path.join(REPO_ROOT, relRoot)
      for (const rel of collectProductionTsFiles(relRoot)) {
        const lineCount = readFileSync(path.join(absRoot, rel), "utf8").split(/\r?\n/).length
        if (lineCount > 3000) {
          oversized.push(`${relRoot}/${rel} (${lineCount} lines)`)
        }
      }
    }
    expect(oversized, `发现超过 3000 行的巨型文件：\n${oversized.join("\n")}`).toEqual([])
  })
})
