import { configDefaults, defineConfig } from "vitest/config"

/**
 * 54 条明确球体 / 棱柱离线验收专用配置：只有显式入口 `npm run eval:explicit-solid -- --offline`
 * 才跑它；常规 `npm test` 排除。
 */
export default defineConfig({
  test: {
    environment: "node",
    maxWorkers: 1,
    fileParallelism: false,
    include: ["apps/web/src/agent/fixtures/explicitSolidAcceptance.eval.test.ts"],
    exclude: [...configDefaults.exclude]
  }
})
