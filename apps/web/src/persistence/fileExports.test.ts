import { createEmptyDocument, type GeometryDocument } from "@draw/dsl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createFileExports } from "./fileExports"
import type { ProjectedDrawing } from "../projectionVisuals"

/**
 * jsdom 的 `Blob` 还没有 `text()`（浏览器都有），用 `FileReader` 读 —— 与 `App.test.tsx`
 * 补 `File.prototype.text` 是同一手法，只是这里不改原型、直接读。
 */
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })
}

/**
 * **文件下载与导出**的用例。
 *
 * 这一族入口此前是 `App.tsx` 里的闭包，**一条测试都没有** —— 所以它们被拆出来的时候
 * 只能靠"没人改动过它们的逻辑"来相信行为没变。现在它们是一个有明确依赖边界的模块，
 * 可以直接喂一份文档进去、看它交给浏览器的是什么。
 *
 * 三条真正值得钉住的性质：
 *
 * 1. **下载文件名**：文档名里的空白要折成 `-`，扩展名由调用方给 —— 这是用户唯一看得见的产物。
 *    `App.tsx` 那一层用的是"按下按钮那一刻"的文档，所以文件名也必须是那一刻的
 *    （夹具里改一次文档名再导出一次，就是为了钉住这条）。
 * 2. **工作区前置条件**：DXF / PDF 只对 `cad` 工作区有意义，其它工作区**什么都不该发生**
 *    （不下载、也不去动态 import 那 429 kB 的导出器）。
 * 3. **失败要说出来**：`setFileError` 必须收到可读的一句话，而不是静默无事发生。
 */
describe("file exports", () => {
  let downloads: string[]
  let blobs: Blob[]
  let errors: (string | null)[]
  let originalCreateElement: typeof globalThis.document.createElement
  let originalCreateObjectURL: typeof URL.createObjectURL
  let originalRevokeObjectURL: typeof URL.revokeObjectURL

  const document3d = (name = "我的 图纸"): GeometryDocument => {
    const document = createEmptyDocument("geometry3d")
    document.metadata.name = name
    return document
  }

  const harness = (getDocument: () => GeometryDocument) => createFileExports({
    getDocument,
    getExportableDrawings: () => [] as ProjectedDrawing[],
    setFileError: (message) => { errors.push(message) }
  })

  beforeEach(() => {
    downloads = []
    blobs = []
    errors = []
    originalCreateElement = globalThis.document.createElement.bind(globalThis.document)
    originalCreateObjectURL = URL.createObjectURL
    originalRevokeObjectURL = URL.revokeObjectURL

    // 真实的 `<a>` 元素，只是把 click 换掉：这样被测代码拿到的东西与生产一致，
    // 而"下载了什么"被记在一张表里。
    vi.spyOn(globalThis.document, "createElement").mockImplementation(((tag: string) => {
      const element = originalCreateElement(tag)
      if (tag === "a") {
        Object.defineProperty(element, "click", { value: () => { downloads.push((element as HTMLAnchorElement).download) }, configurable: true })
      }
      return element
    }) as typeof globalThis.document.createElement)
    URL.createObjectURL = ((blob: Blob) => { blobs.push(blob); return "blob:test" }) as typeof URL.createObjectURL
    URL.revokeObjectURL = (() => undefined) as typeof URL.revokeObjectURL
  })

  afterEach(() => {
    vi.restoreAllMocks()
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
  })

  it("saves .mgeo with the document name and reports no error", () => {
    const exports = harness(() => document3d("我的 图纸"))
    exports.save()

    expect(downloads).toEqual(["我的-图纸.mgeo"])
    expect(blobs).toHaveLength(1)
    expect(errors).toEqual([null])
  })

  /**
   * 文件名取**调用那一刻**的文档，而不是建工厂那一刻的那份。
   *
   * 这正是把依赖从"值"改成"取值函数"的理由（见 `fileExports.ts` 的头注释）：
   * `App.tsx` 的命令面板会在 React 之外调用这些入口。
   */
  it("reads the document at call time, not at creation time", () => {
    let current = document3d("初版")
    const exports = harness(() => current)
    exports.save()
    current = document3d("改过名")
    exports.save()

    expect(downloads).toEqual(["初版.mgeo", "改过名.mgeo"])
  })

  it("exports CSV of the planar document", async () => {
    const exports = harness(() => document3d("平面"))
    await exports.exportCsvFile()
    expect(downloads).toEqual(["平面.csv"])
    expect(errors).toEqual([null])
  })

  it("exports SVG of a non-CAD workspace without touching the engineering exporters", async () => {
    const exports = harness(() => document3d("平面"))
    await exports.exportSvgFile("svg")
    expect(downloads).toEqual(["平面.svg"])
    expect(errors).toEqual([null])
  })

  /**
   * DXF / PDF 只对 `cad` 工作区有意义。
   *
   * 判据是"什么都不发生"：**不下载、不报错、也不把 `pdf-lib` 拉进来**。
   * 最后那一条尤其要紧 —— 静态 import 那个导出器会让入口包胖 429 kB。
   */
  it("does nothing for DXF and PDF outside the CAD workspace", async () => {
    const exports = harness(() => document3d("平面"))
    await exports.exportSvgFile("dxf")
    await exports.exportSvgFile("pdf")

    expect(downloads).toEqual([])
    expect(blobs).toEqual([])
    expect(errors).toEqual([])
  })

  /**
   * 报错要落在 `setFileError` 上，而且是**可读的一句话**。
   *
   * 夹具故意给一份带环引用（自己指向自己）的文档：`encodeMgeo` 序列化时会抛，
   * 于是走的正是"保存失败"那条路径。这里只要求它说出点什么，不要求那句话的措辞 ——
   * 文案会变，而"失败必须被说出来"这条性质不该跟着变。
   */
  it("surfaces a save failure instead of failing silently", () => {
    const broken = document3d("坏文档")
    ;(broken.metadata as { self?: unknown }).self = broken.metadata
    const exports = harness(() => broken)

    expect(() => exports.save()).not.toThrow()
    expect(errors).toHaveLength(1)
    expect(typeof errors[0]).toBe("string")
    expect((errors[0] as string).length).toBeGreaterThan(0)
  })

  /**
   * **HTML 导出**（spec §4 的硬性要求）。
   *
   * 立体几何必须**明确拒绝**：照现有分支走，3D 文档会落进平面导出器的 `else`，
   * 得到一份"导出成功、HTML 里只有一个坐标网格"的文件。判据是"什么都没发生 + 说清为什么"，
   * 不是"文件是空的"。
   */
  it("refuses HTML export in the 3D workspace and downloads nothing", async () => {
    const exports = harness(() => document3d("我的 图纸"))
    await exports.exportHtmlFile()

    expect(downloads).toEqual([])
    expect(blobs).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("立体几何")
  })

  it("writes a self-contained HTML snapshot for a planar document", async () => {
    const document = createEmptyDocument("conics")
    document.metadata.name = "我的 平面图"
    const exports = harness(() => document)

    await exports.exportHtmlFile()

    expect(downloads).toEqual(["我的-平面图.html"])
    expect(errors).toEqual([null])
    const html = await readBlob(blobs[0]!)
    expect(html).toContain("<svg")
    expect(html).toContain("格式版本 1")
    // 浏览器里没有桌面桥：版本戳必须如实写 unknown。
    expect(html).toContain("应用版本 unknown")
  })

  /**
   * **这条用例显式给 30 s 预算**（2026-10-12 实测后加的）。
   *
   * 它本身是纯内存计算（把工程视图拼成 SVG 字符串），单独跑约 0.1 s；但 `npm test` 的全量里
   * 同时跑着 `scripts/proof-spike/lean4EndToEnd.test.ts` —— 那条 gated 的真实 Lean 集成每次
   * `lake env lean` 都要做大量 elaboration，会把 CPU 吃满，于是这条在实测里**被挤到 vitest
   * 默认的 5 s 上限**（`Error: Test timed out in 5000ms`；单独跑 9/9 全绿）。
   *
   * 30 s 不是"放宽判据"：断言一条没动，而这个规模的真退化（正常是几十毫秒的量级）照样会被抓住。
   * **根因是"那条 16 分钟的机器相关集成跑在默认单测里"** —— 修它要动"默认全量跑什么"这个发布
   * 门禁语义，登记为待裁决，不在本用例里偷偷处理。
   */
  it("uses the engineering SVG and reports drawing diagnostics for the CAD workspace", async () => {
    const document = createEmptyDocument("cad")
    document.metadata.name = "工程图"
    // 夹具要给全 `svgDrawing` 会去 map 的四个数组，否则会崩在 `undefined.map`。
    const drawings = [{ view: "front", primitives: [], projectionLines: [], annotations: [], diagnostics: ["轮廓按采样折线写出"] }] as unknown as ProjectedDrawing[]
    const exports = createFileExports({
      getDocument: () => document,
      getExportableDrawings: () => drawings,
      setFileError: (message) => { errors.push(message) }
    })

    await exports.exportHtmlFile()

    expect(downloads).toEqual(["工程图.html"])
    const html = await readBlob(blobs[0]!)
    // 走的是工程那条路（视图属性来自 `exportEngineeringSvg`），且诊断进了损失清单。
    expect(html).toContain('data-drawing-view="front"')
    expect(html).toContain("front: 轮廓按采样折线写出")
  }, 30_000)

  it("exports via Tauri export_document_file IPC on Android instead of silent <a download>", async () => {
    const invoked: Array<{ command: string; args?: Record<string, unknown> }> = []
    const savedNotices: string[] = []
    ;(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: async (command: string, args?: Record<string, unknown>) => {
        invoked.push({ command, args })
        return { fileName: "安卓图纸.mgeo", directory: "exports", byteSize: 64 }
      }
    }
    try {
      const exports = createFileExports({
        getDocument: () => document3d("安卓 图纸"),
        getExportableDrawings: () => [] as ProjectedDrawing[],
        setFileError: (message) => { errors.push(message) },
        platform: "android",
        onSaved: (message) => { savedNotices.push(message) }
      })
      exports.save()
      await vi.waitFor(() => expect(invoked).toHaveLength(1))
      expect(downloads).toEqual([])
      expect(invoked[0]).toMatchObject({
        command: "export_document_file",
        args: { fileName: "安卓-图纸.mgeo" }
      })
      expect(typeof invoked[0]!.args?.base64Bytes).toBe("string")
      expect(savedNotices[0]).toContain("安卓图纸.mgeo")
      expect(errors.every((entry) => entry === null)).toBe(true)
    } finally {
      delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    }
  })

  it("delivers Android exports to public Downloads/MathCanvas and native Share Sheet when MathCanvasAndroid bridge is present", async () => {
    const savedNotices: string[] = []
    const bridgeCalls: Array<{ fileName: string; mimeType: string; share: boolean }> = []
    ;(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: async () => ({ fileName: "几何图.svg", directory: "exports", byteSize: 128 })
    }
    ;(globalThis as { MathCanvasAndroid?: unknown }).MathCanvasAndroid = {
      deliverExport: (fileName: string, mimeType: string, share: boolean) => {
        bridgeCalls.push({ fileName, mimeType, share })
        return JSON.stringify({ ok: true, fileName, savedToDownloads: true, shared: true })
      }
    }
    try {
      const exports = createFileExports({
        getDocument: () => document3d("几何图"),
        getExportableDrawings: () => [] as ProjectedDrawing[],
        setFileError: (message) => { errors.push(message) },
        platform: "android",
        onSaved: (message) => { savedNotices.push(message) }
      })
      await exports.exportSvgFile("svg")
      await vi.waitFor(() => expect(bridgeCalls).toHaveLength(1))
      expect(bridgeCalls[0]).toEqual({ fileName: "几何图.svg", mimeType: "image/svg+xml", share: true })
      expect(savedNotices[0]).toContain("下载/MathCanvas/几何图.svg")
      expect(savedNotices[0]).toContain("系统分享")
      expect(errors.every((entry) => entry === null)).toBe(true)
    } finally {
      delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
      delete (globalThis as { MathCanvasAndroid?: unknown }).MathCanvasAndroid
    }
  })
})
