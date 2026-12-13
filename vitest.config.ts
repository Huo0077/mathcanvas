import { configDefaults, defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        url: "http://localhost/"
      }
    },
    setupFiles: ["./test-setup.ts"],
    globals: true,
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "apps/**/*.test.tsx", "scripts/**/*.test.ts"],
    /** Lean 的真实端到端单独跑：`scripts/proof-spike/lean4EndToEnd. */
    // Live model evaluation has a separate, explicit entry point even when a key is present.
    exclude: [...configDefaults.exclude, "scripts/proof-spike/lean4EndToEnd.test.ts", "apps/web/src/agent/fixtures/examSolid30.eval.test.ts", "apps/web/src/agent/fixtures/reliabilityEval.eval.test.ts", "apps/web/src/agent/fixtures/explicitSolidAcceptance.eval.test.ts"]
  }
})
