import { configDefaults, defineConfig } from "vitest/config"

import base from "./vitest.config"

/** 只跑 Lean 真集成的那一份配置：主配置 `vitest. */
export default defineConfig({
  test: {
    // 主配置的形状是对象（不是函数），运行时取它的 `test` 段即可。
    ...(base as { test?: Record<string, unknown> }).test,
    include: ["scripts/proof-spike/lean4EndToEnd.test.ts"],
    exclude: [...configDefaults.exclude]
  }
})
