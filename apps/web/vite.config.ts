import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { buildFingerprint } from "../../scripts/build-fingerprint.mjs"

/**
 * 把编辑器 / 工具的原子写临时文件排除在文件监视之外（2026-10-05）。 现场（实测两次，栈逐字相同） 本仓的编辑工具写文件时，会先在同目录建
 * `.<文件名>.<pid>.<uuid>.tmpdir/<文件名>.tmp`， 写完再改名过去。
 */
const ATOMIC_WRITE_ARTIFACTS = [/\.tmpdir[\\/]/, /\.tmp$/]

export default defineConfig(({ command }) => ({
  plugins: [react()],
  define: { "import.meta.env.VITE_MATHCANVAS_BUILD": JSON.stringify(command === "build" ? buildFingerprint() : "") },
  server: { watch: { ignored: ATOMIC_WRITE_ARTIFACTS } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/")
          if (normalized.includes("/node_modules/three/")) return "vendor-three"
          if (
            normalized.includes("/node_modules/react/") ||
            normalized.includes("/node_modules/react-dom/") ||
            normalized.includes("/node_modules/scheduler/") ||
            normalized.includes("/node_modules/zustand/")
          ) {
            return "vendor-react"
          }
          return undefined
        }
      }
    }
  }
}))
