import type { FinanceAspectRatio } from "../../finance/financeEngine"

export function getChartDimensions(aspectRatio: FinanceAspectRatio = "standard"): { W: number; H: number } {
  if (aspectRatio === "16:9") return { W: 960, H: 540 }
  if (aspectRatio === "a4") return { W: 820, H: 580 }
  return { W: 880, H: 470 }
}

export function niceTicks(min: number, max: number, count = 5): number[] {
  const range = max - min
  if (range <= 1e-9) return [min]
  const rawStep = range / Math.max(1, count - 1)
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)))
  const norm = rawStep / mag
  const step = (norm <= 1.5 ? 1 : norm <= 3 ? 2 : norm <= 7 ? 5 : 10) * mag
  const start = Math.floor(min / step) * step
  const ticks: number[] = []
  for (let v = start; v <= max + step * 0.5; v += step) {
    ticks.push(Number(v.toFixed(6)))
  }
  return ticks
}

export function truncateLabel(text: string, maxChars = 9): string {
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text
}

export function getHeaderHeight(showActionTitle: boolean, actionTitle?: string): number {
  return showActionTitle && actionTitle && actionTitle.trim().length > 0 ? 86 : 60
}
