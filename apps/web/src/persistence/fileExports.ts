import { encodeMgeo, type GeometryDocument } from "@draw/dsl"

import { invokeDesktop, isDesktopShell, readDesktopRuntime } from "../services/desktopRuntime"
import type { ProjectedDrawing } from "../projectionVisuals"

/** 矢量导出器认的三种格式。**不含 `html`** —— HTML 走自己的函数（见 `exportHtmlFile`），
 *  否则 `exportSvgFile("html")` 会在类型上合法、实际却导出一份 SVG。 */
export type VectorExportFormat = "svg" | "dxf" | "pdf"
/** 导出菜单上出现过的全部格式（供命令层与文档引用）。 */
export type ExportFormat = VectorExportFormat | "html"

/**
 * **文件下载 / 导出**（从 `App.tsx` 拆出）。
 *
 * 这里是"点一下菜单、把当前文档写成某种格式"这一族动作：`.mgeo` 保存、SVG / DXF / PDF / CSV / PNG 导出。
 * 它们此前是 `App.tsx` 里的七个闭包（约 70 行），夹在属性计算与文档恢复之间 ——
 * 而它们与"文档怎么被恢复、选中了什么"没有任何关系，只是**读文档、写文件**。
 *
 * ## 依赖是**取值函数**，不是值
 *
 * 工厂收的是 `getDocument` / `getExportableDrawings` 这样的 accessor，而不是当次渲染的文档。
 * 由调用方每次现取（`() => document`），所以：
 *
 * - 命令面板在 React 之外调用这些函数时不会读到**旧闭包里的旧文档**；
 * - 导出的是"按下去那一刻"的文档，而不是"上一次渲染时"的文档。
 *
 * 这条纪律在这个项目里有前科：`agentRunner` 的确认面板曾经提交**另一个会话**的草稿，
 * 根因就是模块级单槽存了快照而不是每次现取。
 *
 * ## 重依赖不许出现在同步调用链上
 *
 * `engineeringExporters` 静态依赖 `pdf-lib`（实测 429 kB / gzip 178 kB），而 PDF 导出只发生在
 * 用户点「导出」那一刻 —— 所以下面三处都是动态 `import()`。同步 import 会把它拉进入口 chunk
 *（那正是构建警告 "Some chunks are larger than 500 kB" 的成因）。**改这个文件时不要把
 * `engineeringExporters` 提到顶层**：那样入口会立刻胖回去 430 kB。
 */

export interface FileExportDependencies {
  getDocument(): GeometryDocument
  /** 工程制图要导出的图纸（隐藏的视图已经在 `selectExportableDrawings` 里滤掉）。 */
  getExportableDrawings(): ProjectedDrawing[]
  /** `null` = 没有错误（界面据此清掉上一轮的报错）。 */
  setFileError(message: string | null): void
  /** 运行平台（来自原生自述，`android` 端走 Web Share / 原生安全导出通道而非静默失效的 `<a download>`）。 */
  platform?: string
  /** 非错误提示（例如 Android 端导出成功后的落盘确认）。 */
  onSaved?: (message: string) => void
}

interface NativeAndroidExportBridge {
  deliverExport?(fileName: string, mimeType: string, share: boolean): string
}

interface NativeAndroidExportResult {
  ok?: boolean
  fileName?: string
  savedToDownloads?: boolean
  shared?: boolean
  error?: string
}

function readNativeAndroidBridge(): NativeAndroidExportBridge | null {
  const candidate = (globalThis as { MathCanvasAndroid?: NativeAndroidExportBridge }).MathCanvasAndroid
  return candidate && typeof candidate.deliverExport === "function" ? candidate : null
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error("无法读取导出内容"))
    reader.onload = () => {
      const result = String(reader.result ?? "")
      const comma = result.indexOf(",")
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.readAsDataURL(blob)
  })
}

export interface FileExports {
  save(): void
  exportSvgFile(format?: VectorExportFormat): Promise<void>
  exportCsvFile(): Promise<void>
  exportPngFile(): Promise<void>
  exportHtmlFile(): Promise<void>
}

/** PNG 导出的画布尺寸。写成常量而不是两处字面量：`width` / `height` 必须与下面的绘制一致。 */
const PNG_WIDTH = 1600
const PNG_HEIGHT = 760

export function createFileExports(dependencies: FileExportDependencies): FileExports {
  const { getDocument, getExportableDrawings, setFileError, platform, onSaved } = dependencies

  const reportFileError = (error: unknown, fallback: string) => setFileError(error instanceof Error ? error.message : fallback)

  const saveOnAndroid = async (blob: Blob, fileName: string) => {
    try {
      const mimeType = blob.type || "application/octet-stream"
      if (isDesktopShell()) {
        const base64Bytes = await blobToBase64(blob)
        const saved = await invokeDesktop<{ fileName?: string; byteSize?: number }>("export_document_file", {
          fileName,
          base64Bytes
        })
        const savedName = saved.fileName ?? fileName
        const nativeBridge = readNativeAndroidBridge()
        if (nativeBridge?.deliverExport) {
          try {
            const raw = nativeBridge.deliverExport(savedName, mimeType, true)
            const delivered = JSON.parse(raw) as NativeAndroidExportResult
            if (delivered.ok) {
              setFileError(null)
              if (delivered.savedToDownloads && delivered.shared) {
                onSaved?.(`已保存到 下载/MathCanvas/${savedName} 并唤起系统分享`)
              } else if (delivered.savedToDownloads) {
                onSaved?.(`已保存到 下载/MathCanvas/${savedName}`)
              } else if (delivered.shared) {
                onSaved?.(`已唤起系统分享：${savedName}`)
              } else {
                onSaved?.(`已导出 ${savedName}（应用 exports 目录）`)
              }
              return
            }
          } catch {
            // 原生分享/公共下载转发失败时仍保留已落盘的应用内 exports 副本。
          }
        }
        setFileError(null)
        onSaved?.(`已导出 ${savedName}（应用 exports 目录）`)
        return
      }
      if (typeof File !== "undefined" && typeof navigator !== "undefined" && typeof navigator.canShare === "function" && typeof navigator.share === "function") {
        const shareFile = new File([blob], fileName, { type: mimeType })
        if (navigator.canShare({ files: [shareFile] })) {
          try {
            await navigator.share({ files: [shareFile], title: fileName })
            setFileError(null)
            onSaved?.(`已唤起系统分享：${fileName}`)
            return
          } catch (shareError) {
            if (shareError instanceof Error && shareError.name === "AbortError") return
          }
        }
      }
      setFileError("当前移动端 WebView 不支持直接下载，请使用 MathCanvas Android 客户端导出。")
    } catch (error) {
      reportFileError(error, `无法保存 ${fileName}`)
    }
  }

  /** 把一段字节交给浏览器下载。文件名取文档名（空白折成 `-`），扩展名由调用方给。 */
  const downloadBlob = (blob: Blob, extension: string) => {
    const fileName = `${getDocument().metadata.name.replace(/\s+/g, "-")}.${extension}`
    if (platform === "android") {
      void saveOnAndroid(blob, fileName)
      return
    }
    const url = URL.createObjectURL(blob)
    const anchor = globalThis.document.createElement("a")
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const download = (content: string, type: string, extension: string) => downloadBlob(new Blob([content], { type }), extension)

  const save = () => {
    try { download(encodeMgeo(getDocument()), "application/json", "mgeo"); setFileError(null) } catch (error) { reportFileError(error, "无法保存 .mgeo 文件") }
  }

  /**
   * SVG / DXF / PDF 三个出口合成一个函数：它们在菜单里是三条命令，但**前置条件与失败文案
   * 是同一套**（都要看工作区、都要清/报错误）。分成三个函数会让"CAD 工作区才允许"这条判据抄三遍。
   */
  const exportSvgFile = async (format: VectorExportFormat = "svg") => {
    try {
      if (format === "pdf") {
        if (getDocument().workspace !== "cad") return
        const { exportEngineeringPdf } = await import("./engineeringExporters")
        const content = await exportEngineeringPdf(getExportableDrawings())
        downloadBlob(new Blob([content.buffer as ArrayBuffer], { type: "application/pdf" }), "pdf")
        setFileError(null)
        return
      }
      if (format === "dxf") {
        if (getDocument().workspace !== "cad") return
        const { exportEngineeringDxf } = await import("./engineeringExporters")
        download(exportEngineeringDxf(getExportableDrawings()), "application/dxf", "dxf")
        setFileError(null)
        return
      }
      const content = getDocument().workspace === "cad"
        ? (await import("./engineeringExporters")).exportEngineeringSvg(getExportableDrawings())
        : (await import("./exporters")).exportSvg(getDocument())
      download(content, "image/svg+xml", "svg")
      setFileError(null)
    } catch (error) { reportFileError(error, "无法导出 SVG 文件") }
  }

  const exportCsvFile = async () => {
    try {
      const { exportCsv } = await import("./exporters")
      download(exportCsv(getDocument()), "text/csv;charset=utf-8", "csv")
      setFileError(null)
    } catch (error) { reportFileError(error, "无法导出 CSV 文件") }
  }

  /** 将 SVG 栅格化到离屏 canvas 导出 PNG；按不支持 canvas / 渲染失败 / 编码失败分别上报错误。 */
  const exportPngFile = async () => {
    try {
      const { exportSvg } = await import("./exporters")
      const svgUrl = URL.createObjectURL(new Blob([exportSvg(getDocument())], { type: "image/svg+xml" }))
      const image = new Image()
      image.onload = () => {
        const canvas = globalThis.document.createElement("canvas")
        canvas.width = PNG_WIDTH
        canvas.height = PNG_HEIGHT
        const context = canvas.getContext("2d")
        if (!context) { URL.revokeObjectURL(svgUrl); setFileError("当前浏览器不支持 PNG 导出"); return }
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        canvas.toBlob((blob) => { URL.revokeObjectURL(svgUrl); if (!blob) setFileError("无法生成 PNG 文件"); else { downloadBlob(blob, "png"); setFileError(null) } }, "image/png")
      }
      image.onerror = () => { URL.revokeObjectURL(svgUrl); setFileError("无法渲染 PNG 导出内容") }
      image.src = svgUrl
    } catch (error) { reportFileError(error, "无法导出 PNG 文件") }
  }

  /**
   * **HTML 快照**（自包含 + 可再导入存档）。
   *
   * 路由在这里而不在产出器里：按工作区选 `exportSvg` 还是 `exportEngineeringSvg`、
   * 以及"立体几何明确拒绝"，都是**前置条件**，与 DXF / PDF 那条"只在 CAD 工作区有意义"同一族。
   *
   * 立体几何必须拒绝而不是照平面导出器走：`exportSvg` **刻意不投影 3D 图元**
   * （`exporters.test.ts` 有断言），照走会得到"导出成功、HTML 里只有一个坐标网格"——
   * 正是本仓库最讨厌的静默半死。
   */
  const exportHtmlFile = async () => {
    try {
      const document = getDocument()
      if (document.workspace === "geometry3d") {
        setFileError("立体几何画面的 HTML 导出不在本批范围：3D 画布是 WebGL，没有矢量产出器，导出的会是一张空图。请在平面几何或工程制图里导出。")
        return
      }
      const isCad = document.workspace === "cad"
      const drawings = isCad ? getExportableDrawings() : []
      const svg = isCad
        ? (await import("./engineeringExporters")).exportEngineeringSvg(drawings)
        : (await import("./exporters")).exportSvg(document)
      // 桌面外壳给真版本；浏览器里 `info` 是 null，如实写 unknown（不编号、也不省略）。
      const runtime = await readDesktopRuntime()
      const appVersion = runtime.ok && runtime.info ? runtime.info.appVersion : "unknown"
      const { collectHtmlOmissions, exportHtmlSnapshot } = await import("./htmlExporter")
      const html = exportHtmlSnapshot({
        document,
        svg,
        omissions: collectHtmlOmissions(document),
        approximationNotes: drawings.flatMap((drawing) => drawing.diagnostics.map((note) => `${drawing.view}: ${note}`)),
        appVersion,
        exportedAt: new Date()
      })
      download(html, "text/html;charset=utf-8", "html")
      setFileError(null)
    } catch (error) { reportFileError(error, "无法导出 HTML 文件") }
  }

  return { save, exportSvgFile, exportCsvFile, exportPngFile, exportHtmlFile }
}
