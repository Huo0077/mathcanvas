/**
 * 微积分数值与表达式格式化纯函数工具：统一处理数值精度、符号区间与坐标系标签展示。
 */
import type { ComplexNumber, ViewportBounds2D } from "@draw/geometry-kernel"

export function defaultBoundsFor1D(domain: [number, number], yRange: [number, number]): ViewportBounds2D {
  const xPad = Math.max(0.4, (domain[1] - domain[0]) * 0.12)
  return {
    xMin: domain[0] - xPad,
    xMax: domain[1] + xPad,
    yMin: yRange[0],
    yMax: yRange[1]
  }
}

export function fmtNum(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return "—"
  const clean = Math.abs(v) < 1e-7 ? 0 : v
  return Number(clean.toFixed(digits)).toString()
}

export function fmtEigenvalue(z: ComplexNumber): string {
  const re = fmtNum(z.re, 2)
  if (Math.abs(z.im) < 1e-4) return re
  const im = fmtNum(Math.abs(z.im), 2)
  return `${re} ${z.im >= 0 ? "+" : "−"} ${im}i`
}
