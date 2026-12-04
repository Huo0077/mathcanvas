export type UiFontScale = "normal" | "comfortable"
export type CanvasLabelFont = "math-serif" | "sans" | "mono"
export type CanvasLabelSize = "sm" | "md" | "lg"

export interface CanvasLabelPrefs {
  /** 标签字体族：默认内置高清晰数学衬线（STIX Two Text Variable），可选无衬线或等宽。 */
  font: CanvasLabelFont
  /** 标签字号档位：sm(13.5px) / md(15px) / lg(17px)。 */
  size: CanvasLabelSize
  /** 数学变量斜体：按教材规范自动将拉丁/希腊单字母变量斜体，下标与汉字保持正体。 */
  mathItalic: boolean
  /** 柔和白底描边（halo）：防止衬线细笔画与网格线或几何线重叠发糊。 */
  halo: boolean
}

export const CANVAS_LABEL_PREFS_EVENT = "mathcanvas:label-prefs-change"

const DEFAULT_CANVAS_LABEL_PREFS: CanvasLabelPrefs = {
  font: "math-serif",
  size: "md",
  mathItalic: true,
  halo: true
}

function safeReadString(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeReadBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key)
    if (raw === "true") return true
    if (raw === "false") return false
    return fallback
  } catch {
    return fallback
  }
}

function safeWriteString(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 存储受限时保留当前会话生效
  }
}

export function loadReducedMotion(): boolean {
  return safeReadBool("mathcanvas.ui.reducedMotion", false)
}

export function applyReducedMotion(enabled: boolean) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.reducedMotion = String(enabled)
  }
}

export function saveReducedMotion(enabled: boolean) {
  applyReducedMotion(enabled)
  safeWriteString("mathcanvas.ui.reducedMotion", String(enabled))
}

export function loadFontScale(): UiFontScale {
  try {
    return localStorage.getItem("mathcanvas.ui.fontScale") === "comfortable" ? "comfortable" : "normal"
  } catch {
    return "normal"
  }
}

export function applyFontScale(scale: UiFontScale) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.fontScale = scale
  }
}

export function saveFontScale(scale: UiFontScale) {
  applyFontScale(scale)
  safeWriteString("mathcanvas.ui.fontScale", scale)
}

export function loadAgentAutoClear(): boolean {
  return safeReadBool("mathcanvas.agent.autoClearOld", true)
}

export function saveAgentAutoClear(enabled: boolean) {
  safeWriteString("mathcanvas.agent.autoClearOld", String(enabled))
}

export function loadAutoOpenProperties(): boolean {
  return safeReadBool("mathcanvas.ui.autoOpenProperties", true)
}

export function saveAutoOpenProperties(enabled: boolean) {
  safeWriteString("mathcanvas.ui.autoOpenProperties", String(enabled))
}

export function loadCanvasLabelPrefs(): CanvasLabelPrefs {
  const fontRaw = safeReadString("mathcanvas.canvas.labelFont")
  const sizeRaw = safeReadString("mathcanvas.canvas.labelSize")
  const font: CanvasLabelFont = fontRaw === "sans" || fontRaw === "mono" || fontRaw === "math-serif"
    ? fontRaw
    : DEFAULT_CANVAS_LABEL_PREFS.font
  const size: CanvasLabelSize = sizeRaw === "sm" || sizeRaw === "md" || sizeRaw === "lg"
    ? sizeRaw
    : DEFAULT_CANVAS_LABEL_PREFS.size
  return {
    font,
    size,
    mathItalic: safeReadBool("mathcanvas.canvas.labelMathItalic", DEFAULT_CANVAS_LABEL_PREFS.mathItalic),
    halo: safeReadBool("mathcanvas.canvas.labelHalo", DEFAULT_CANVAS_LABEL_PREFS.halo)
  }
}

export function applyCanvasLabelPrefs(prefs: CanvasLabelPrefs) {
  if (typeof document !== "undefined") {
    const root = document.documentElement
    root.dataset.labelFont = prefs.font
    root.dataset.labelSize = prefs.size
    root.dataset.labelMathItalic = String(prefs.mathItalic)
    root.dataset.labelHalo = String(prefs.halo)
  }
  if (typeof globalThis !== "undefined" && typeof globalThis.dispatchEvent === "function" && typeof CustomEvent !== "undefined") {
    globalThis.dispatchEvent(new CustomEvent<CanvasLabelPrefs>(CANVAS_LABEL_PREFS_EVENT, { detail: prefs }))
  }
}

export function saveCanvasLabelPrefs(prefs: CanvasLabelPrefs) {
  safeWriteString("mathcanvas.canvas.labelFont", prefs.font)
  safeWriteString("mathcanvas.canvas.labelSize", prefs.size)
  safeWriteString("mathcanvas.canvas.labelMathItalic", String(prefs.mathItalic))
  safeWriteString("mathcanvas.canvas.labelHalo", String(prefs.halo))
  applyCanvasLabelPrefs(prefs)
}
