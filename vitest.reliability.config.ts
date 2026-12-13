import { configDefaults, defineConfig } from "vitest/config"

/** `eval:reliability` 专用配置：只有显式入口才跑这个文件。 */
export default defineConfig({
  test: {
    environment: "node",
    maxWorkers: 1,
    fileParallelism: false,
    include: ["apps/web/src/agent/fixtures/reliabilityEval.eval.test.ts"],
    exclude: [...configDefaults.exclude]
  }
})
