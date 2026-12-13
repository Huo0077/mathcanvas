import {
  defaultComboInput,
  defaultPeerScatterInput
} from "../../../finance/financeInstitutionalEngine"
import {
  parseCsvTable,
  type FinanceModelState,
  type WaterfallItem
} from "../../../finance/financeEngine"

/**
 * 解析粘贴或拖入的 CSV / TSV 文本并按当前图表类型写入财务模型状态。
 * 返回 null 表示成功，否则返回可读错误提示。
 */
export function applyFinanceCsvImport(
  rawText: string,
  model: FinanceModelState,
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
): string | null {
  const parsed = parseCsvTable(rawText)
  if (parsed.length === 0) {
    return "未识别到有效 CSV/TSV 行，请按「科目, 数值」或「科目, 预算, 实际」格式粘贴。"
  }

  if (model.activeChart === "combo" && parsed.every((r) => r.values.length >= 2)) {
    updateModel((prev) => ({
      ...prev,
      combo: {
        ...(prev.combo ?? defaultComboInput()),
        points: parsed.map((r, idx) => ({
          id: `csv-c-${idx}`,
          label: r.label,
          barValue: r.values[0],
          lineValue: r.values[1],
          scenario: /E|预测|FC/i.test(r.label) ? "FC" : idx === parsed.length - 1 ? "AC" : "PY"
        }))
      }
    }))
    return null
  }

  if (model.activeChart === "scatter" && parsed.every((r) => r.values.length >= 2)) {
    updateModel((prev) => ({
      ...prev,
      scatter: {
        ...(prev.scatter ?? defaultPeerScatterInput()),
        points: parsed.map((r, idx) => ({
          id: `csv-sc-${idx}`,
          label: r.label,
          x: r.values[0],
          y: r.values[1],
          isTarget: idx === 0
        }))
      }
    }))
    return null
  }

  if (model.activeChart === "variance" && parsed.every((r) => r.values.length >= 2)) {
    updateModel((prev) => ({
      ...prev,
      variance: parsed.map((r, idx) => ({
        id: `csv-v-${idx}`,
        label: r.label,
        budget: r.values[0],
        actual: r.values[1]
      }))
    }))
    return null
  }

  if (model.activeChart === "football" && parsed.every((r) => r.values.length >= 2)) {
    updateModel((prev) => ({
      ...prev,
      football: {
        ...prev.football,
        rows: parsed.map((r, idx) => {
          const min = r.values[0]
          const max = r.values[r.values.length - 1]
          const med = r.values.length >= 3 ? r.values[Math.floor(r.values.length / 2)] : (min + max) / 2
          return {
            id: `csv-fb-${idx}`,
            label: r.label,
            min,
            midLow: min + (med - min) * 0.5,
            median: med,
            midHigh: med + (max - med) * 0.5,
            max
          }
        })
      }
    }))
    return null
  }

  if (model.activeChart === "trend" && model.trend.mode === "cagr") {
    updateModel((prev) => ({
      ...prev,
      trend: {
        ...prev.trend,
        points: parsed.map((r, idx) => ({
          id: `csv-tr-${idx}`,
          label: r.label,
          value: r.values[0],
          scenario: idx === parsed.length - 1 ? "FC" : idx >= parsed.length - 2 ? "AC" : "PY"
        }))
      }
    }))
    return null
  }

  if (model.activeChart === "dcf") {
    const first = parsed[0].values[0]
    const initial = Math.abs(first)
    const rest = parsed.slice(1).map((r) => r.values[0])
    if (rest.length > 0) {
      updateModel((prev) => ({
        ...prev,
        dcf: { ...prev.dcf, initialInvestment: initial, cashFlows: rest }
      }))
      return null
    }
  }

  const items: WaterfallItem[] = parsed.map((r, idx) => {
    const isSub = /毛利|小计|subtotal/i.test(r.label) && Math.abs(r.values[0]) < 1e-9
    const isTot = idx === parsed.length - 1 && /净利|合计|总计|total/i.test(r.label)
    return {
      id: `csv-w-${idx}`,
      label: r.label,
      amount: r.values[0],
      kind: idx === 0 ? "start" : isTot ? "total" : isSub ? "subtotal" : "delta"
    }
  })
  if (items[items.length - 1]?.kind !== "total") {
    items.push({ id: "csv-w-end", label: "期末合计", amount: 0, kind: "total" })
  }
  updateModel((prev) => ({ ...prev, activeChart: "waterfall", waterfall: items }))
  return null
}
