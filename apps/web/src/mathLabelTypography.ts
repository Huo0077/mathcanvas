import { loadCanvasLabelPrefs, type CanvasLabelFont, type CanvasLabelPrefs } from "./uiPreferences"

export type MathLabelRunKind = "upright" | "italic" | "sub"

export interface MathLabelRun {
  text: string
  kind: MathLabelRunKind
}

/** 独立 SVG 导出用的数学衬线字体栈（无 CSS 变量，优先真多字重衬线字体，避开 Cambria Math 假粗体）。 */
export const EXPORT_MATH_FONT_FAMILY = "'STIX Two Text', Cambria, Georgia, 'Songti SC', 'SimSun', serif"

const CANVAS_FONT_STACKS: Record<CanvasLabelFont, string> = {
  "math-serif": '"STIX Two Text Variable", "STIX Two Text", Cambria, Georgia, "Songti SC", "SimSun", serif',
  sans: 'Inter, "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, "JetBrains Mono", Consolas, monospace'
}

const CANVAS_DEFAULT_WEIGHT: Record<CanvasLabelFont, number> = {
  "math-serif": 500,
  sans: 600,
  mono: 500
}

const ASCII_LETTER = /^[A-Za-z]$/
const GREEK_LOWER = /^[\u03b1-\u03c9]$/
const DIGIT = /^[0-9]$/

function isMathVarChar(ch: string): boolean {
  return ASCII_LETTER.test(ch) || GREEK_LOWER.test(ch)
}

function isAsciiLetter(ch: string | undefined): boolean {
  return ch !== undefined && ASCII_LETTER.test(ch)
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && DIGIT.test(ch)
}

function pushRun(runs: MathLabelRun[], text: string, kind: MathLabelRunKind): void {
  if (!text) return
  const last = runs[runs.length - 1]
  if (last && last.kind === kind) {
    last.text += text
    return
  }
  runs.push({ text, kind })
}

/**
 * 将数学标签拆分为符合教科书/LaTeX 排版习惯的片段序列：
 * - 单字母拉丁/小写希腊变量（如 `A`, `P`, `l`, `f`, `x`, `α`）在 `mathItalic=true` 时走真斜体；
 * - 紧随变量的编号下标（如 `P1`, `l1`, `A1'`, `F2`, `P_1`, `A_{12}`）走正体小号下标；
 * - 中文（如 `交点 P`）、多字母英文词（如 `sin`, `cos`, `root`, `circle-1`）、运算符与标点一律保持正体，
 *   避免整段斜体把汉字、数字或函数名拉斜发虚。
 */
export function parseMathLabelRuns(label: string, mathItalic = true): MathLabelRun[] {
  if (!label) return []
  const runs: MathLabelRun[] = []
  let i = 0
  while (i < label.length) {
    const ch = label[i]

    // 多字母英文词（如 sin / cos / root / circle-1）：整体保持正体，不被误拆成斜体单字母
    if (ASCII_LETTER.test(ch) && isAsciiLetter(label[i + 1])) {
      let end = i + 1
      while (end < label.length && isAsciiLetter(label[end])) end += 1
      pushRun(runs, label.slice(i, end), "upright")
      i = end
      continue
    }

    // 单个拉丁或小写希腊数学变量（前面不紧贴数字或字母，避免把 "48u" 里的单位误判成斜体变量）
    const prev = i > 0 ? label[i - 1] : undefined
    if (isMathVarChar(ch) && !isAsciiLetter(prev) && !(ASCII_LETTER.test(ch) && isDigit(prev))) {
      pushRun(runs, ch, mathItalic ? "italic" : "upright")
      i += 1

      // 显式下标：P_1 或 A_{12}
      if (label[i] === "_" && i + 1 < label.length) {
        if (label[i + 1] === "{") {
          const close = label.indexOf("}", i + 2)
          if (close > i + 2) {
            pushRun(runs, label.slice(i + 2, close), "sub")
            i = close + 1
            continue
          }
        } else {
          let subEnd = i + 1
          while (subEnd < label.length && /[A-Za-z0-9]/.test(label[subEnd])) subEnd += 1
          if (subEnd > i + 1) {
            pushRun(runs, label.slice(i + 1, subEnd), "sub")
            i = subEnd
            continue
          }
        }
      }

      // 隐式数字下标：P1 / l1 / F2 / A1'（后面若紧跟小数点则视作普通数字而非下标）
      if (isDigit(label[i])) {
        let digitEnd = i
        while (digitEnd < label.length && isDigit(label[digitEnd])) digitEnd += 1
        if (label[digitEnd] !== ".") {
          pushRun(runs, label.slice(i, digitEnd), "sub")
          i = digitEnd
          continue
        }
      }
      continue
    }

    pushRun(runs, ch, "upright")
    i += 1
  }
  return runs
}

/**
 * 将数学标签渲染到 DOM 容器（用于 3D 点标签覆盖层与设置页实时预览）。
 * 对常规标签（不含 `_` 语法）保持 `element.textContent === text`，不破坏依赖 `textContent` 的测试与辅助功能。
 */
export function renderDomMathLabel(element: HTMLElement, text: string, mathItalic: boolean): void {
  const runs = parseMathLabelRuns(text, mathItalic)
  if (runs.length === 0) {
    element.textContent = ""
    return
  }
  if (runs.length === 1 && runs[0].kind === "upright") {
    element.textContent = runs[0].text
    return
  }
  const doc = element.ownerDocument
  const fragment = doc.createDocumentFragment()
  for (const run of runs) {
    if (run.kind === "italic") {
      const node = doc.createElement("span")
      node.className = "math-label-italic"
      node.textContent = run.text
      fragment.appendChild(node)
    } else if (run.kind === "sub") {
      const node = doc.createElement("span")
      node.className = "math-label-sub"
      node.textContent = run.text
      fragment.appendChild(node)
    } else {
      fragment.appendChild(doc.createTextNode(run.text))
    }
  }
  element.replaceChildren(fragment)
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
}

/**
 * 为独立 SVG 导出构造数学标签内部 XML：
 * - 单段纯斜体（如 `A`）直接把 `font-style="italic"` 写在 `<text>` 上，输出干净的 `>A</text>`；
 * - 混合段（如 `P1`、`A1'`）生成 `<tspan>` 并在下标后显式复位 `dy`，避免后续字符（如撇号 `'`）继续下沉。
 */
export function svgMathLabelMarkup(text: string, mathItalic = true): { textItalic: boolean; innerXml: string } {
  const runs = parseMathLabelRuns(text, mathItalic)
  if (runs.length === 0) return { textItalic: false, innerXml: "" }
  if (runs.length === 1 && runs[0].kind === "upright") {
    return { textItalic: false, innerXml: escapeXml(runs[0].text) }
  }
  if (runs.length === 1 && runs[0].kind === "italic") {
    return { textItalic: true, innerXml: escapeXml(runs[0].text) }
  }
  let inSub = false
  const parts = runs.map((run) => {
    const escaped = escapeXml(run.text)
    if (run.kind === "sub") {
      const dyAttr = inSub ? "" : ' dy="2.5"'
      inSub = true
      return `<tspan${dyAttr} font-size="0.72em" font-style="normal">${escaped}</tspan>`
    }
    const resetDy = inSub ? ' dy="-2.5"' : ""
    inSub = false
    if (run.kind === "italic") {
      return `<tspan${resetDy} font-style="italic">${escaped}</tspan>`
    }
    if (resetDy) {
      return `<tspan${resetDy}>${escaped}</tspan>`
    }
    return escaped
  })
  return { textItalic: false, innerXml: parts.join("") }
}

/**
 * 为 Canvas 2D（高等数学画布等）生成清晰的 `ctx.font` 字符串：
 * 始终使用自托管 `STIX Two Text Variable`（或用户选中的无衬线/等宽字体），
 * 避免 Windows 对无 Bold 字重的 Cambria Math 合成发虚假粗体。
 */
export function canvas2dMathFont(
  sizePx: number,
  options?: { italic?: boolean; weight?: number; prefs?: CanvasLabelPrefs }
): string {
  const prefs = options?.prefs ?? loadCanvasLabelPrefs()
  const family = CANVAS_FONT_STACKS[prefs.font]
  const weight = options?.weight ?? CANVAS_DEFAULT_WEIGHT[prefs.font]
  const style = options?.italic && prefs.mathItalic ? "italic " : ""
  return `${style}${weight} ${sizePx}px ${family}`
}
