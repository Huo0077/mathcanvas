import { describe, expect, it } from "vitest"

import {
  canvas2dMathFont,
  EXPORT_MATH_FONT_FAMILY,
  parseMathLabelRuns,
  renderDomMathLabel,
  svgMathLabelMarkup
} from "./mathLabelTypography"

describe("mathLabelTypography", () => {
  it("formats single Latin and Greek variables in italic and trailing digits as upright subscripts", () => {
    expect(parseMathLabelRuns("A")).toEqual([{ text: "A", kind: "italic" }])
    expect(parseMathLabelRuns("P1")).toEqual([
      { text: "P", kind: "italic" },
      { text: "1", kind: "sub" }
    ])
    expect(parseMathLabelRuns("A1'")).toEqual([
      { text: "A", kind: "italic" },
      { text: "1", kind: "sub" },
      { text: "'", kind: "upright" }
    ])
    expect(parseMathLabelRuns("θ2")).toEqual([
      { text: "θ", kind: "italic" },
      { text: "2", kind: "sub" }
    ])
  })

  it("supports explicit LaTeX-style underscore subscripts", () => {
    expect(parseMathLabelRuns("P_1")).toEqual([
      { text: "P", kind: "italic" },
      { text: "1", kind: "sub" }
    ])
    expect(parseMathLabelRuns("A_{12}")).toEqual([
      { text: "A", kind: "italic" },
      { text: "12", kind: "sub" }
    ])
  })

  it("keeps Chinese text, multi-letter function names, and fallback IDs upright", () => {
    expect(parseMathLabelRuns("交点 P")).toEqual([
      { text: "交点 ", kind: "upright" },
      { text: "P", kind: "italic" }
    ])
    expect(parseMathLabelRuns("y = sin(x)")).toEqual([
      { text: "y", kind: "italic" },
      { text: " = sin(", kind: "upright" },
      { text: "x", kind: "italic" },
      { text: ")", kind: "upright" }
    ])
    expect(parseMathLabelRuns("circle-1")).toEqual([{ text: "circle-1", kind: "upright" }])
    expect(parseMathLabelRuns("root")).toEqual([{ text: "root", kind: "upright" }])
  })

  it("respects mathItalic=false while still subscripting indices", () => {
    expect(parseMathLabelRuns("A", false)).toEqual([{ text: "A", kind: "upright" }])
    expect(parseMathLabelRuns("P1", false)).toEqual([
      { text: "P", kind: "upright" },
      { text: "1", kind: "sub" }
    ])
  })

  it("renders DOM math labels while preserving exact textContent", () => {
    const el = document.createElement("span")
    renderDomMathLabel(el, "A1'", true)
    expect(el.textContent).toBe("A1'")
    expect(el.querySelector(".math-label-italic")?.textContent).toBe("A")
    expect(el.querySelector(".math-label-sub")?.textContent).toBe("1")
  })

  it("emits compact SVG markup and resets dy after subscripts", () => {
    expect(svgMathLabelMarkup("A", true)).toEqual({ textItalic: true, innerXml: "A" })
    expect(svgMathLabelMarkup("P1", true)).toEqual({
      textItalic: false,
      innerXml: '<tspan font-style="italic">P</tspan><tspan dy="2.5" font-size="0.72em" font-style="normal">1</tspan>'
    })
    expect(svgMathLabelMarkup("A1'", true).innerXml).toContain('dy="-2.5"')
    expect(EXPORT_MATH_FONT_FAMILY).toContain("STIX Two Text")
    expect(EXPORT_MATH_FONT_FAMILY).not.toContain("Cambria Math")
  })

  it("builds Canvas 2D font strings without Cambria Math", () => {
    const font = canvas2dMathFont(13, {
      italic: true,
      prefs: { font: "math-serif", size: "md", mathItalic: true, halo: true }
    })
    expect(font).toContain("STIX Two Text Variable")
    expect(font).toContain("italic 500 13px")
    expect(font).not.toContain("Cambria Math")

    const sans = canvas2dMathFont(12, {
      italic: true,
      prefs: { font: "sans", size: "md", mathItalic: false, halo: true }
    })
    expect(sans.startsWith("600 12px")).toBe(true)
  })
})
