import { useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react"

import {
  computeDupontComparison,
  computeEbitEps,
  computeFootballField,
  computeMarimekko,
  computeOptionStrategy,
  computeTrend,
  generateDeterministicInsights,
  OPTION_STRATEGY_PRESETS,
  type TrendScenario,
  type UnifiedStatementInput
} from "../../finance/financeAdvancedEngine"
import {
  defaultComboInput,
  defaultFormatConfig,
  defaultPeerScatterInput,
  defaultStackedInput,
  type FinanceFormatConfig
} from "../../finance/financeInstitutionalEngine"
import {
  computeBreakeven,
  computeDcf,
  computeDupont,
  computeVariance,
  formatMoney,
  formatMultiple,
  formatPct,
  formatSignedPct,
  parseCsvTable,
  type FinanceModelState,
  type WaterfallItem
} from "../../finance/financeEngine"

type InspectorTabId = "data" | "format" | "analysis"

export interface FinanceRightInspectorProps {
  idPrefix: string
  model: FinanceModelState
  highlightedId: string | null
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
  updateUnifiedStatement: (patch: Partial<UnifiedStatementInput>) => void
  updateFormatConfig: (patch: Partial<FinanceFormatConfig>) => void
  removeAnnotation: (id: string) => void
  loadSampleForActiveChart: () => void
  clearActiveChartData: () => void
  toggleActionTitle: () => void
  setActionTitle: (title: string) => void
}

const UNIFIED_CHARTS = new Set(["waterfall", "dupont", "sankey", "variance"])

export function FinanceRightInspector({
  idPrefix,
  model,
  highlightedId,
  updateModel,
  updateUnifiedStatement,
  updateFormatConfig,
  removeAnnotation,
  loadSampleForActiveChart,
  clearActiveChartData,
  toggleActionTitle,
  setActionTitle
}: FinanceRightInspectorProps) {
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("data")
  const [csvDraft, setCsvDraft] = useState<string>("")
  const [csvError, setCsvError] = useState<string | null>(null)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const tabRefs = useRef<Partial<Record<InspectorTabId, HTMLButtonElement | null>>>({})
  const seqRef = useRef(400)
  const fc = model.formatConfig ?? defaultFormatConfig()
  const combo = model.combo ?? defaultComboInput()
  const stacked = model.stacked ?? defaultStackedInput()
  const scatter = model.scatter ?? defaultPeerScatterInput()

  const dp = computeDupont(model.dupont)
  const dpCmp = model.dupontCompare && model.dupontPrior ? computeDupontComparison(model.dupont, model.dupontPrior) : null
  const be = computeBreakeven(model.breakeven)
  const dcf = computeDcf(model.dcf)
  const va = computeVariance(model.variance)
  const fb = computeFootballField(model.football)
  const ee = computeEbitEps(model.ebitEps)
  const op = computeOptionStrategy(model.options)
  const mk = computeMarimekko(model.marimekko)
  const tr = computeTrend(model.trend)
  const autoInsights = generateDeterministicInsights(model)

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const order: InspectorTabId[] = ["data", "format", "analysis"]
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault()
      const idx = order.indexOf(inspectorTab)
      const next = order[(idx + (event.key === "ArrowRight" ? 1 : -1) + order.length) % order.length]
      setInspectorTab(next)
      tabRefs.current[next]?.focus()
    }
  }

  const applyCsvText = (rawText: string) => {
    const parsed = parseCsvTable(rawText)
    if (parsed.length === 0) {
      setCsvError("未识别到有效 CSV/TSV 行，请按「科目, 数值」或「科目, 预算, 实际」格式粘贴。")
      return
    }
    setCsvError(null)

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
      setCsvDraft("")
      return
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
      setCsvDraft("")
      return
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
      setCsvDraft("")
      return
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
      setCsvDraft("")
      return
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
      setCsvDraft("")
      return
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
        setCsvDraft("")
        return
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
    setCsvDraft("")
  }

  const handleFileDrop = async (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault()
    setIsDraggingFile(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    if (/\.xlsx?$/i.test(file.name)) {
      setCsvError("提示：建议在 Excel 中全选表格 Ctrl+C 后直接 Ctrl+V 粘贴到下方文本框，或另存为 CSV 拖入。")
      return
    }
    try {
      const text = await file.text()
      setCsvDraft(text)
      applyCsvText(text)
    } catch {
      setCsvError("读取文件失败，请直接复制粘贴表格文本。")
    }
  }

  const showUnifiedPanel = Boolean(model.unifiedLink && model.unifiedStatement && UNIFIED_CHARTS.has(model.activeChart))

  return (
    <aside className="fin-inspector" aria-label="数据与财务指标检查器">
      <section className="fin-card fin-card-main">
        <div className="fin-pane-head">
          <div className="fin-tablist" role="tablist" aria-label="检查器视图" onKeyDown={handleTabKeyDown}>
            <button
              ref={(el) => { tabRefs.current.data = el }}
              id={`${idPrefix}-tab-data`}
              type="button"
              role="tab"
              tabIndex={inspectorTab === "data" ? 0 : -1}
              aria-selected={inspectorTab === "data"}
              onClick={() => setInspectorTab("data")}
            >
              数据
            </button>
            <button
              ref={(el) => { tabRefs.current.format = el }}
              id={`${idPrefix}-tab-format`}
              type="button"
              role="tab"
              tabIndex={inspectorTab === "format" ? 0 : -1}
              aria-selected={inspectorTab === "format"}
              onClick={() => setInspectorTab("format")}
            >
              格式与轴
            </button>
            <button
              ref={(el) => { tabRefs.current.analysis = el }}
              id={`${idPrefix}-tab-analysis`}
              type="button"
              role="tab"
              tabIndex={inspectorTab === "analysis" ? 0 : -1}
              aria-selected={inspectorTab === "analysis"}
              onClick={() => setInspectorTab("analysis")}
            >
              指标与诊断
            </button>
          </div>
          <div className="fin-micro-actions">
            <button type="button" className="fin-micro-btn" onClick={loadSampleForActiveChart} title="填入规范示例数据">
              填示例
            </button>
            <button type="button" className="fin-micro-btn" onClick={clearActiveChartData} title="重置为空白数据模板">
              清空
            </button>
          </div>
        </div>

        {/* 面板 A：实时数据编辑 */}
        <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-data`} hidden={inspectorTab !== "data"} className="fin-panel-body">
          {/* 麦肯锡 Action Title 快速覆盖 */}
          {(model.showActionTitle ?? true) && (
            <div className="fin-action-title-box">
              <input
                type="text"
                className="fin-action-input"
                aria-label="结论标题（留空则自动根据精确指标生成）"
                placeholder={`自动结论：${autoInsights.actionTitle}`}
                value={model.actionTitle ?? ""}
                onChange={(e) => setActionTitle(e.target.value)}
              />
            </div>
          )}

          {/* 统一三表联动模式（同时同步瀑布 / 杜邦 / 桑基 / 偏差 4 图） */}
          {showUnifiedPanel && model.unifiedStatement && (
            <div className="fin-unified-card">
              <div className="fin-unified-head">
                <strong>三表统一主表（实时联动 4 图）</strong>
                <span>改一处同步刷新</span>
              </div>
              <div className="fin-form-grid">
                {(
                  [
                    ["revenue", "营业收入"],
                    ["cogs", "营业成本"],
                    ["rdExpense", "研发费用"],
                    ["salesExpense", "销售费用"],
                    ["adminExpense", "管理费用"],
                    ["interestExpense", "利息支出"],
                    ["taxExpense", "所得税费"],
                    ["totalAssets", "总资产"],
                    ["equity", "股东权益"],
                    ["budgetRevenue", "预算营收"]
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="fin-param-row">
                    <span>{label} ({model.unit})</span>
                    <input
                      type="number"
                      className="fin-num-input"
                      aria-label={`三表-${label}`}
                      value={model.unifiedStatement![key]}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        if (!Number.isFinite(v) || v < 0) return
                        updateUnifiedStatement({ [key]: v })
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* 0a. 双轴柱线组合图编辑器 */}
          {model.activeChart === "combo" && (
            <div className="fin-editor-block">
              <div className="fin-form-grid">
                <label className="fin-param-row">
                  <span>左轴柱名称</span>
                  <input
                    type="text"
                    className="fin-cell-input"
                    aria-label="左轴柱名称"
                    value={combo.barLabel}
                    onChange={(e) => updateModel((prev) => ({ ...prev, combo: { ...(prev.combo ?? defaultComboInput()), barLabel: e.target.value } }))}
                  />
                </label>
                <label className="fin-param-row">
                  <span>右轴线名称</span>
                  <input
                    type="text"
                    className="fin-cell-input"
                    aria-label="右轴线名称"
                    value={combo.lineLabel}
                    onChange={(e) => updateModel((prev) => ({ ...prev, combo: { ...(prev.combo ?? defaultComboInput()), lineLabel: e.target.value } }))}
                  />
                </label>
                <label className="fin-switch-row">
                  <span>左右双轴零点强制水平对齐</span>
                  <input
                    type="checkbox"
                    checked={combo.alignZero}
                    onChange={(e) => updateModel((prev) => ({ ...prev, combo: { ...(prev.combo ?? defaultComboInput()), alignZero: e.target.checked } }))}
                  />
                </label>
              </div>
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="双轴组合数据表">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">期间</th>
                      <th scope="col">情景</th>
                      <th scope="col">柱({model.unit})</th>
                      <th scope="col">线({combo.lineUnit || "值"})</th>
                      <th scope="col" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {combo.points.map((pt) => (
                      <tr key={pt.id} data-highlighted={highlightedId === pt.id ? "true" : "false"}>
                        <th scope="row">
                          <input
                            type="text"
                            className="fin-cell-input fin-cell-num-sm"
                            aria-label={`${pt.label} 期间`}
                            value={pt.label}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                combo: {
                                  ...(prev.combo ?? defaultComboInput()),
                                  points: (prev.combo ?? defaultComboInput()).points.map((p) => (p.id === pt.id ? { ...p, label: e.target.value } : p))
                                }
                              }))
                            }
                          />
                        </th>
                        <td>
                          <select
                            className="fin-cell-select"
                            aria-label={`${pt.label} 情景`}
                            value={pt.scenario}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                combo: {
                                  ...(prev.combo ?? defaultComboInput()),
                                  points: (prev.combo ?? defaultComboInput()).points.map((p) =>
                                    p.id === pt.id ? { ...p, scenario: e.target.value as TrendScenario } : p
                                  )
                                }
                              }))
                            }
                          >
                            <option value="PY">PY</option>
                            <option value="AC">AC</option>
                            <option value="PL">PL</option>
                            <option value="FC">FC</option>
                          </select>
                        </td>
                        <td>
                          <input
                            type="number"
                            step={0.5}
                            className="fin-cell-num fin-cell-num-sm"
                            aria-label={`${pt.label} 柱值`}
                            value={pt.barValue}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v)) return
                              updateModel((prev) => ({
                                ...prev,
                                combo: {
                                  ...(prev.combo ?? defaultComboInput()),
                                  points: (prev.combo ?? defaultComboInput()).points.map((p) => (p.id === pt.id ? { ...p, barValue: v } : p))
                                }
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step={0.5}
                            className="fin-cell-num fin-cell-num-sm"
                            aria-label={`${pt.label} 线值`}
                            value={pt.lineValue}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v)) return
                              updateModel((prev) => ({
                                ...prev,
                                combo: {
                                  ...(prev.combo ?? defaultComboInput()),
                                  points: (prev.combo ?? defaultComboInput()).points.map((p) => (p.id === pt.id ? { ...p, lineValue: v } : p))
                                }
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="fin-row-del"
                            aria-label={`删除 ${pt.label}`}
                            disabled={combo.points.length <= 2}
                            onClick={() =>
                              updateModel((prev) => ({
                                ...prev,
                                combo: {
                                  ...(prev.combo ?? defaultComboInput()),
                                  points: (prev.combo ?? defaultComboInput()).points.filter((p) => p.id !== pt.id)
                                }
                              }))
                            }
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="fin-add-btn"
                onClick={() =>
                  updateModel((prev) => {
                    const cur = prev.combo ?? defaultComboInput()
                    const last = cur.points.at(-1)
                    return {
                      ...prev,
                      combo: {
                        ...cur,
                        points: [
                          ...cur.points,
                          {
                            id: `c-${seqRef.current++}`,
                            label: `202${cur.points.length + 2}E`,
                            barValue: Number(((last?.barValue ?? 100) * 1.15).toFixed(1)),
                            lineValue: Number(((last?.lineValue ?? 50) + 1).toFixed(1)),
                            scenario: "FC"
                          }
                        ]
                      }
                    }
                  })
                }
              >
                + 添加期间
              </button>
            </div>
          )}

          {/* 0b. 堆叠 / 100% 堆叠柱状图编辑器 */}
          {model.activeChart === "stacked" && (
            <div className="fin-editor-block">
              <div className="fin-seg" role="group" aria-label="堆叠模式">
                <button
                  type="button"
                  aria-pressed={stacked.mode === "absolute"}
                  onClick={() => updateModel((prev) => ({ ...prev, stacked: { ...(prev.stacked ?? defaultStackedInput()), mode: "absolute" } }))}
                >
                  绝对值堆叠
                </button>
                <button
                  type="button"
                  aria-pressed={stacked.mode === "percent"}
                  onClick={() => updateModel((prev) => ({ ...prev, stacked: { ...(prev.stacked ?? defaultStackedInput()), mode: "percent" } }))}
                >
                  100% 占比堆叠
                </button>
              </div>
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="多期堆叠数据表">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">期间</th>
                      {stacked.seriesNames.map((sn, i) => <th key={i} scope="col">{sn.slice(0, 4)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {stacked.rows.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">{row.label}</th>
                        {stacked.seriesNames.map((_, si) => (
                          <td key={si}>
                            <input
                              type="number"
                              step={0.5}
                              className="fin-cell-num fin-cell-num-sm"
                              aria-label={`${row.label}-${stacked.seriesNames[si]}`}
                              value={row.values[si] ?? 0}
                              onChange={(e) => {
                                const v = Number(e.target.value)
                                if (!Number.isFinite(v) || v < 0) return
                                updateModel((prev) => {
                                  const cur = prev.stacked ?? defaultStackedInput()
                                  return {
                                    ...prev,
                                    stacked: {
                                      ...cur,
                                      rows: cur.rows.map((r) => {
                                        if (r.id !== row.id) return r
                                        const vals = r.values.slice()
                                        vals[si] = v
                                        return { ...r, values: vals }
                                      })
                                    }
                                  }
                                })
                              }}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 0c. 同业估值散点编辑器 */}
          {model.activeChart === "scatter" && (
            <div className="fin-editor-block">
              <label className="fin-switch-row">
                <span>叠加 OLS 线性回归趋势线 (R²)</span>
                <input
                  type="checkbox"
                  checked={scatter.showRegression}
                  onChange={(e) => updateModel((prev) => ({ ...prev, scatter: { ...(prev.scatter ?? defaultPeerScatterInput()), showRegression: e.target.checked } }))}
                />
              </label>
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="同业对标散点表">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">公司</th>
                      <th scope="col">X({scatter.xUnit})</th>
                      <th scope="col">Y({scatter.yUnit})</th>
                      <th scope="col">目标</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scatter.points.map((pt) => (
                      <tr key={pt.id} data-highlighted={highlightedId === pt.id ? "true" : "false"}>
                        <th scope="row">
                          <input
                            type="text"
                            className="fin-cell-input fin-cell-num-sm"
                            aria-label={`${pt.label} 公司名`}
                            value={pt.label}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                scatter: {
                                  ...(prev.scatter ?? defaultPeerScatterInput()),
                                  points: (prev.scatter ?? defaultPeerScatterInput()).points.map((p) => (p.id === pt.id ? { ...p, label: e.target.value } : p))
                                }
                              }))
                            }
                          />
                        </th>
                        <td>
                          <input
                            type="number"
                            step={0.5}
                            className="fin-cell-num fin-cell-num-sm"
                            aria-label={`${pt.label} X`}
                            value={pt.x}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v)) return
                              updateModel((prev) => ({
                                ...prev,
                                scatter: {
                                  ...(prev.scatter ?? defaultPeerScatterInput()),
                                  points: (prev.scatter ?? defaultPeerScatterInput()).points.map((p) => (p.id === pt.id ? { ...p, x: v } : p))
                                }
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step={0.1}
                            className="fin-cell-num fin-cell-num-sm"
                            aria-label={`${pt.label} Y`}
                            value={pt.y}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v)) return
                              updateModel((prev) => ({
                                ...prev,
                                scatter: {
                                  ...(prev.scatter ?? defaultPeerScatterInput()),
                                  points: (prev.scatter ?? defaultPeerScatterInput()).points.map((p) => (p.id === pt.id ? { ...p, y: v } : p))
                                }
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`标记 ${pt.label} 为目标`}
                            checked={Boolean(pt.isTarget)}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                scatter: {
                                  ...(prev.scatter ?? defaultPeerScatterInput()),
                                  points: (prev.scatter ?? defaultPeerScatterInput()).points.map((p) => ({
                                    ...p,
                                    isTarget: p.id === pt.id ? e.target.checked : false
                                  }))
                                }
                              }))
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 1. 利润桥瀑布图 */}
          {!showUnifiedPanel && model.activeChart === "waterfall" && (
            <div className="fin-editor-block">
              <label className="fin-switch-row">
                <span>显示顶部转化率/差值箭头</span>
                <input
                  type="checkbox"
                  checked={model.waterfallShowArrows ?? true}
                  onChange={(e) => updateModel((prev) => ({ ...prev, waterfallShowArrows: e.target.checked }))}
                />
              </label>
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="利润桥科目数据表">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">科目名称</th>
                      <th scope="col">类型</th>
                      <th scope="col">金额 ({model.unit})</th>
                      <th scope="col" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {model.waterfall.map((item, idx) => (
                      <tr key={item.id} data-highlighted={highlightedId === item.id ? "true" : "false"}>
                        <th scope="row">
                          <input
                            type="text"
                            className="fin-cell-input"
                            aria-label={`第 ${idx + 1} 项科目`}
                            value={item.label}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                waterfall: prev.waterfall.map((w) => (w.id === item.id ? { ...w, label: e.target.value } : w))
                              }))
                            }
                          />
                        </th>
                        <td>
                          <select
                            className="fin-cell-select"
                            aria-label={`${item.label} 类型`}
                            value={item.kind}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                waterfall: prev.waterfall.map((w) =>
                                  w.id === item.id ? { ...w, kind: e.target.value as WaterfallItem["kind"] } : w
                                )
                              }))
                            }
                          >
                            <option value="start">起始</option>
                            <option value="delta">增减</option>
                            <option value="subtotal">小计</option>
                            <option value="total">终值</option>
                          </select>
                        </td>
                        <td>
                          {item.kind === "subtotal" || item.kind === "total" ? (
                            <span className="fin-auto-tag">自动</span>
                          ) : (
                            <input
                              type="number"
                              className="fin-cell-num"
                              aria-label={`${item.label} 金额`}
                              value={item.amount}
                              onChange={(e) => {
                                const num = Number(e.target.value)
                                if (!Number.isFinite(num)) return
                                updateModel((prev) => ({
                                  ...prev,
                                  waterfall: prev.waterfall.map((w) => (w.id === item.id ? { ...w, amount: num } : w))
                                }))
                              }}
                            />
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="fin-row-del"
                            aria-label={`删除 ${item.label}`}
                            disabled={model.waterfall.length <= 2}
                            onClick={() =>
                              updateModel((prev) => ({
                                ...prev,
                                waterfall: prev.waterfall.filter((w) => w.id !== item.id)
                              }))
                            }
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="fin-add-btn"
                onClick={() =>
                  updateModel((prev) => {
                    const next = [...prev.waterfall]
                    const insertAt = Math.max(1, next.length - 1)
                    next.splice(insertAt, 0, {
                      id: `w-${seqRef.current++}`,
                      label: "新增费用项",
                      amount: -200,
                      kind: "delta"
                    })
                    return { ...prev, waterfall: next }
                  })
                }
              >
                + 添加增减科目
              </button>
            </div>
          )}

          {/* 2. 杜邦分析（含双期/对标对比开关） */}
          {!showUnifiedPanel && model.activeChart === "dupont" && (
            <div className="fin-form-grid">
              <label className="fin-switch-row">
                <span>开启双期同比 / 对标连环替代归因</span>
                <input
                  type="checkbox"
                  checked={Boolean(model.dupontCompare)}
                  onChange={(e) =>
                    updateModel((prev) => ({
                      ...prev,
                      dupontCompare: e.target.checked,
                      dupontPrior: prev.dupontPrior ?? {
                        revenue: Math.round(prev.dupont.revenue * 0.9),
                        ebit: Math.round(prev.dupont.ebit * 0.86),
                        ebt: Math.round(prev.dupont.ebt * 0.86),
                        netIncome: Math.round(prev.dupont.netIncome * 0.85),
                        totalAssets: Math.round(prev.dupont.totalAssets * 0.95),
                        equity: Math.round(prev.dupont.equity * 0.95)
                      }
                    }))
                  }
                />
              </label>
              <span className="fin-sub-title">本期财报指标 ({model.unit})</span>
              {(
                [
                  ["revenue", "营业收入"],
                  ["ebit", "息税前利润 (EBIT)"],
                  ["ebt", "税前利润 (EBT)"],
                  ["netIncome", "净利润"],
                  ["totalAssets", "总资产"],
                  ["equity", "股东权益"]
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="fin-param-row">
                  <span>{label}</span>
                  <input
                    type="number"
                    className="fin-num-input"
                    aria-label={label}
                    value={model.dupont[key]}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      if (!Number.isFinite(val)) return
                      updateModel((prev) => ({ ...prev, dupont: { ...prev.dupont, [key]: val } }))
                    }}
                  />
                </label>
              ))}
              {model.dupontCompare && model.dupontPrior && (
                <>
                  <span className="fin-sub-title">基准期 / 对标公司指标 ({model.dupontPriorLabel || "上期"})</span>
                  {(
                    [
                      ["revenue", "基准营收"],
                      ["netIncome", "基准净利润"],
                      ["totalAssets", "基准总资产"],
                      ["equity", "基准股东权益"]
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="fin-param-row">
                      <span>{label}</span>
                      <input
                        type="number"
                        className="fin-num-input"
                        aria-label={label}
                        value={model.dupontPrior![key]}
                        onChange={(e) => {
                          const val = Number(e.target.value)
                          if (!Number.isFinite(val)) return
                          updateModel((prev) => ({
                            ...prev,
                            dupontPrior: { ...(prev.dupontPrior ?? prev.dupont), [key]: val }
                          }))
                        }}
                      />
                    </label>
                  ))}
                </>
              )}
            </div>
          )}

          {/* 3. 量本利盈亏平衡 */}
          {model.activeChart === "breakeven" && (
            <div className="fin-form-grid">
              {(
                [
                  ["fixedCost", `固定成本 FC (${model.unit})`, 10],
                  ["unitPrice", `产品单价 P (${model.unit})`, 0.5],
                  ["unitVariableCost", `单位变动成本 VC (${model.unit})`, 0.5],
                  ["currentUnits", "当前销量 Q", 10]
                ] as const
              ).map(([key, label, step]) => (
                <label key={key} className="fin-param-row">
                  <span>{label}</span>
                  <input
                    type="number"
                    step={step}
                    className="fin-num-input"
                    aria-label={label}
                    value={model.breakeven[key]}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      if (!Number.isFinite(val) || val < 0) return
                      updateModel((prev) => ({ ...prev, breakeven: { ...prev.breakeven, [key]: val } }))
                    }}
                  />
                </label>
              ))}
              <label className="fin-slider-row">
                <div className="fin-slider-head">
                  <span>交互调节当前销量 Q</span>
                  <strong>{model.breakeven.currentUnits}</strong>
                </div>
                <input
                  type="range"
                  className="fin-range"
                  aria-label="当前销量滑块"
                  min={0}
                  max={Math.max(100, Math.round(be.chartMaxUnits))}
                  step={Math.max(1, Math.round(be.chartMaxUnits / 100))}
                  value={model.breakeven.currentUnits}
                  onChange={(e) =>
                    updateModel((prev) => ({
                      ...prev,
                      breakeven: { ...prev.breakeven, currentUnits: Number(e.target.value) }
                    }))
                  }
                />
              </label>
            </div>
          )}

          {/* 4. DCF / IRR */}
          {model.activeChart === "dcf" && (
            <div className="fin-form-grid">
              <label className="fin-param-row">
                <span>初始投资 I₀ ({model.unit})</span>
                <input
                  type="number"
                  className="fin-num-input"
                  aria-label="初始投资"
                  value={model.dcf.initialInvestment}
                  onChange={(e) => {
                    const val = Number(e.target.value)
                    if (!Number.isFinite(val) || val < 0) return
                    updateModel((prev) => ({ ...prev, dcf: { ...prev.dcf, initialInvestment: val } }))
                  }}
                />
              </label>
              <label className="fin-slider-row">
                <div className="fin-slider-head">
                  <span>折现率 WACC</span>
                  <strong>{model.dcf.discountRatePct}%</strong>
                </div>
                <input
                  type="range"
                  className="fin-range"
                  aria-label="折现率 WACC"
                  min={1}
                  max={30}
                  step={0.5}
                  value={model.dcf.discountRatePct}
                  onChange={(e) =>
                    updateModel((prev) => ({ ...prev, dcf: { ...prev.dcf, discountRatePct: Number(e.target.value) } }))
                  }
                />
              </label>
              <label className="fin-slider-row">
                <div className="fin-slider-head">
                  <span>永续增长率 g</span>
                  <strong>{model.dcf.terminalGrowthPct}%</strong>
                </div>
                <input
                  type="range"
                  className="fin-range"
                  aria-label="永续增长率"
                  min={0}
                  max={8}
                  step={0.5}
                  value={model.dcf.terminalGrowthPct}
                  onChange={(e) =>
                    updateModel((prev) => ({ ...prev, dcf: { ...prev.dcf, terminalGrowthPct: Number(e.target.value) } }))
                  }
                />
              </label>
              <div className="fin-cf-list">
                <span className="fin-sub-title">各期自由现金流 CF₁..CFₙ ({model.unit})</span>
                {model.dcf.cashFlows.map((cf, idx) => (
                  <div key={idx} className="fin-cf-row">
                    <span>第 {idx + 1} 年</span>
                    <input
                      type="number"
                      className="fin-num-input"
                      aria-label={`第 ${idx + 1} 年现金流`}
                      value={cf}
                      onChange={(e) => {
                        const val = Number(e.target.value)
                        if (!Number.isFinite(val)) return
                        updateModel((prev) => {
                          const next = prev.dcf.cashFlows.slice()
                          next[idx] = val
                          return { ...prev, dcf: { ...prev.dcf, cashFlows: next } }
                        })
                      }}
                    />
                    <button
                      type="button"
                      className="fin-row-del"
                      aria-label={`删除第 ${idx + 1} 年`}
                      disabled={model.dcf.cashFlows.length <= 2}
                      onClick={() =>
                        updateModel((prev) => ({
                          ...prev,
                          dcf: { ...prev.dcf, cashFlows: prev.dcf.cashFlows.filter((_, i) => i !== idx) }
                        }))
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="fin-add-btn"
                  onClick={() =>
                    updateModel((prev) => ({
                      ...prev,
                      dcf: { ...prev.dcf, cashFlows: [...prev.dcf.cashFlows, prev.dcf.cashFlows.at(-1) ?? 150] }
                    }))
                  }
                >
                  + 增加预测年份
                </button>
              </div>
            </div>
          )}

          {/* 5. IBCS 预算偏差 */}
          {!showUnifiedPanel && model.activeChart === "variance" && (
            <div className="fin-editor-block">
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="预算与实际对比表">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">科目</th>
                      <th scope="col">预算</th>
                      <th scope="col">实际</th>
                      <th scope="col" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {model.variance.map((row) => (
                      <tr key={row.id} data-highlighted={highlightedId === row.id ? "true" : "false"}>
                        <th scope="row">
                          <input
                            type="text"
                            className="fin-cell-input"
                            aria-label={`${row.label} 名称`}
                            value={row.label}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                variance: prev.variance.map((r) => (r.id === row.id ? { ...r, label: e.target.value } : r))
                              }))
                            }
                          />
                        </th>
                        <td>
                          <input
                            type="number"
                            className="fin-cell-num"
                            aria-label={`${row.label} 预算`}
                            value={row.budget}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v)) return
                              updateModel((prev) => ({
                                ...prev,
                                variance: prev.variance.map((r) => (r.id === row.id ? { ...r, budget: v } : r))
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            className="fin-cell-num"
                            aria-label={`${row.label} 实际`}
                            value={row.actual}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v)) return
                              updateModel((prev) => ({
                                ...prev,
                                variance: prev.variance.map((r) => (r.id === row.id ? { ...r, actual: v } : r))
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="fin-row-del"
                            aria-label={`删除 ${row.label}`}
                            disabled={model.variance.length <= 2}
                            onClick={() =>
                              updateModel((prev) => ({
                                ...prev,
                                variance: prev.variance.filter((r) => r.id !== row.id)
                              }))
                            }
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="fin-add-btn"
                onClick={() =>
                  updateModel((prev) => ({
                    ...prev,
                    variance: [...prev.variance, { id: `v-${seqRef.current++}`, label: "新科目", budget: 1000, actual: 1080 }]
                  }))
                }
              >
                + 添加预算科目
              </button>
            </div>
          )}

          {/* 6. 收支桑基图 */}
          {!showUnifiedPanel && model.activeChart === "sankey" && (
            <div className="fin-form-grid">
              <span className="fin-sub-title">收入来源拆分 ({model.unit})</span>
              {model.sankey.sources.map((src) => (
                <div key={src.id} className="fin-cf-row">
                  <input
                    type="text"
                    className="fin-cell-input"
                    aria-label={`${src.label} 收入项`}
                    value={src.label}
                    onChange={(e) =>
                      updateModel((prev) => ({
                        ...prev,
                        sankey: {
                          ...prev.sankey,
                          sources: prev.sankey.sources.map((s) => (s.id === src.id ? { ...s, label: e.target.value } : s))
                        }
                      }))
                    }
                  />
                  <input
                    type="number"
                    className="fin-num-input"
                    aria-label={`${src.label} 金额`}
                    value={src.amount}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isFinite(v) || v < 0) return
                      updateModel((prev) => ({
                        ...prev,
                        sankey: {
                          ...prev.sankey,
                          sources: prev.sankey.sources.map((s) => (s.id === src.id ? { ...s, amount: v } : s))
                        }
                      }))
                    }}
                  />
                </div>
              ))}
              <label className="fin-param-row">
                <span>营业成本 ({model.unit})</span>
                <input
                  type="number"
                  className="fin-num-input"
                  aria-label="桑基营业成本"
                  value={model.sankey.cogsAmount}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v < 0) return
                    updateModel((prev) => ({ ...prev, sankey: { ...prev.sankey, cogsAmount: v } }))
                  }}
                />
              </label>
              <span className="fin-sub-title">期间费用与税费 ({model.unit})</span>
              {model.sankey.expenses.map((exp) => (
                <div key={exp.id} className="fin-cf-row">
                  <input
                    type="text"
                    className="fin-cell-input"
                    aria-label={`${exp.label} 费用项`}
                    value={exp.label}
                    onChange={(e) =>
                      updateModel((prev) => ({
                        ...prev,
                        sankey: {
                          ...prev.sankey,
                          expenses: prev.sankey.expenses.map((x) => (x.id === exp.id ? { ...x, label: e.target.value } : x))
                        }
                      }))
                    }
                  />
                  <input
                    type="number"
                    className="fin-num-input"
                    aria-label={`${exp.label} 金额`}
                    value={exp.amount}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isFinite(v) || v < 0) return
                      updateModel((prev) => ({
                        ...prev,
                        sankey: {
                          ...prev.sankey,
                          expenses: prev.sankey.expenses.map((x) => (x.id === exp.id ? { ...x, amount: v } : x))
                        }
                      }))
                    }}
                  />
                </div>
              ))}
            </div>
          )}

          {/* 7. 估值足球场图 */}
          {model.activeChart === "football" && (
            <div className="fin-editor-block">
              <div className="fin-form-grid">
                <label className="fin-param-row">
                  <span>当前参考价 ({model.football.metricUnit})</span>
                  <input
                    type="number"
                    step={0.5}
                    className="fin-num-input"
                    aria-label="当前参考价"
                    value={model.football.currentPrice}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isFinite(v) || v < 0) return
                      updateModel((prev) => ({ ...prev, football: { ...prev.football, currentPrice: v } }))
                    }}
                  />
                </label>
                <label className="fin-param-row">
                  <span>目标估值价 ({model.football.metricUnit})</span>
                  <input
                    type="number"
                    step={0.5}
                    className="fin-num-input"
                    aria-label="目标估值价"
                    value={model.football.targetPrice}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isFinite(v) || v < 0) return
                      updateModel((prev) => ({ ...prev, football: { ...prev.football, targetPrice: v } }))
                    }}
                  />
                </label>
              </div>
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="估值方法区间表">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">估值方法</th>
                      <th scope="col">下限</th>
                      <th scope="col">中位</th>
                      <th scope="col">上限</th>
                      <th scope="col" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {model.football.rows.map((r) => (
                      <tr key={r.id} data-highlighted={highlightedId === r.id ? "true" : "false"}>
                        <th scope="row">
                          <input
                            type="text"
                            className="fin-cell-input"
                            aria-label={`${r.label} 名称`}
                            value={r.label}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                football: {
                                  ...prev.football,
                                  rows: prev.football.rows.map((x) => (x.id === r.id ? { ...x, label: e.target.value } : x))
                                }
                              }))
                            }
                          />
                        </th>
                        {(["min", "median", "max"] as const).map((field) => (
                          <td key={field}>
                            <input
                              type="number"
                              step={0.5}
                              className="fin-cell-num fin-cell-num-sm"
                              aria-label={`${r.label} ${field}`}
                              value={r[field]}
                              onChange={(e) => {
                                const v = Number(e.target.value)
                                if (!Number.isFinite(v)) return
                                updateModel((prev) => ({
                                  ...prev,
                                  football: {
                                    ...prev.football,
                                    rows: prev.football.rows.map((x) => {
                                      if (x.id !== r.id) return x
                                      const nextRow = { ...x, [field]: v }
                                      return {
                                        ...nextRow,
                                        midLow: Number(((nextRow.min + nextRow.median) / 2).toFixed(1)),
                                        midHigh: Number(((nextRow.median + nextRow.max) / 2).toFixed(1))
                                      }
                                    })
                                  }
                                }))
                              }}
                            />
                          </td>
                        ))}
                        <td>
                          <button
                            type="button"
                            className="fin-row-del"
                            aria-label={`删除 ${r.label}`}
                            disabled={model.football.rows.length <= 2}
                            onClick={() =>
                              updateModel((prev) => ({
                                ...prev,
                                football: { ...prev.football, rows: prev.football.rows.filter((x) => x.id !== r.id) }
                              }))
                            }
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="fin-add-btn"
                onClick={() =>
                  updateModel((prev) => ({
                    ...prev,
                    football: {
                      ...prev.football,
                      rows: [
                        ...prev.football.rows,
                        { id: `fb-${seqRef.current++}`, label: "LBO 杠杆收购", min: 43, midLow: 48, median: 52, midHigh: 56, max: 61 }
                      ]
                    }
                  }))
                }
              >
                + 添加估值方法
              </button>
            </div>
          )}

          {/* 8. EBIT-EPS 无差别点 */}
          {model.activeChart === "ebit-eps" && (
            <div className="fin-form-grid">
              <label className="fin-param-row">
                <span>预期 EBIT ({model.unit})</span>
                <input
                  type="number"
                  step={100}
                  className="fin-num-input"
                  aria-label="预期 EBIT"
                  value={model.ebitEps.expectedEbit}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v < 0) return
                    updateModel((prev) => ({ ...prev, ebitEps: { ...prev.ebitEps, expectedEbit: v } }))
                  }}
                />
              </label>
              <label className="fin-slider-row">
                <div className="fin-slider-head">
                  <span>企业所得税率 T</span>
                  <strong>{model.ebitEps.taxRatePct}%</strong>
                </div>
                <input
                  type="range"
                  className="fin-range"
                  aria-label="企业所得税率"
                  min={0}
                  max={45}
                  step={1}
                  value={model.ebitEps.taxRatePct}
                  onChange={(e) =>
                    updateModel((prev) => ({ ...prev, ebitEps: { ...prev.ebitEps, taxRatePct: Number(e.target.value) } }))
                  }
                />
              </label>
              <span className="fin-sub-title">方案 A：{model.ebitEps.debtPlan.label}</span>
              <label className="fin-param-row">
                <span>年利息支出 ({model.unit})</span>
                <input
                  type="number"
                  className="fin-num-input"
                  aria-label="债权方案利息"
                  value={model.ebitEps.debtPlan.interest}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v < 0) return
                    updateModel((prev) => ({
                      ...prev,
                      ebitEps: { ...prev.ebitEps, debtPlan: { ...prev.ebitEps.debtPlan, interest: v } }
                    }))
                  }}
                />
              </label>
              <label className="fin-param-row">
                <span>普通股股数 (万股)</span>
                <input
                  type="number"
                  className="fin-num-input"
                  aria-label="债权方案股数"
                  value={model.ebitEps.debtPlan.shares}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v <= 0) return
                    updateModel((prev) => ({
                      ...prev,
                      ebitEps: { ...prev.ebitEps, debtPlan: { ...prev.ebitEps.debtPlan, shares: v } }
                    }))
                  }}
                />
              </label>
              <span className="fin-sub-title">方案 B：{model.ebitEps.equityPlan.label}</span>
              <label className="fin-param-row">
                <span>年利息支出 ({model.unit})</span>
                <input
                  type="number"
                  className="fin-num-input"
                  aria-label="股权方案利息"
                  value={model.ebitEps.equityPlan.interest}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v < 0) return
                    updateModel((prev) => ({
                      ...prev,
                      ebitEps: { ...prev.ebitEps, equityPlan: { ...prev.ebitEps.equityPlan, interest: v } }
                    }))
                  }}
                />
              </label>
              <label className="fin-param-row">
                <span>增发后总股数 (万股)</span>
                <input
                  type="number"
                  className="fin-num-input"
                  aria-label="股权方案股数"
                  value={model.ebitEps.equityPlan.shares}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    if (!Number.isFinite(v) || v <= 0) return
                    updateModel((prev) => ({
                      ...prev,
                      ebitEps: { ...prev.ebitEps, equityPlan: { ...prev.ebitEps.equityPlan, shares: v } }
                    }))
                  }}
                />
              </label>
            </div>
          )}

          {/* 9. 期权多腿策略与 BSM */}
          {model.activeChart === "options" && (
            <div className="fin-editor-block">
              <div className="fin-chip-grid">
                {OPTION_STRATEGY_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="fin-mini-chip"
                    title={preset.desc}
                    onClick={() =>
                      updateModel((prev) => ({
                        ...prev,
                        title: `${preset.name}（到期损益 + BSM 现值）`,
                        options: preset.build(prev.options.spotPrice)
                      }))
                    }
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
              <div className="fin-form-grid">
                <label className="fin-param-row">
                  <span>标的现价 S₀</span>
                  <input
                    type="number"
                    className="fin-num-input"
                    aria-label="标的现价"
                    value={model.options.spotPrice}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isFinite(v) || v <= 0) return
                      updateModel((prev) => ({ ...prev, options: { ...prev.options, spotPrice: v } }))
                    }}
                  />
                </label>
                <label className="fin-slider-row">
                  <div className="fin-slider-head">
                    <span>隐含波动率 σ</span>
                    <strong>{model.options.volatilityPct}%</strong>
                  </div>
                  <input
                    type="range"
                    className="fin-range"
                    aria-label="隐含波动率"
                    min={5}
                    max={100}
                    step={1}
                    value={model.options.volatilityPct}
                    onChange={(e) =>
                      updateModel((prev) => ({ ...prev, options: { ...prev.options, volatilityPct: Number(e.target.value) } }))
                    }
                  />
                </label>
                <label className="fin-slider-row">
                  <div className="fin-slider-head">
                    <span>剩余到期天数 T</span>
                    <strong>{model.options.daysToExpiry} 天</strong>
                  </div>
                  <input
                    type="range"
                    className="fin-range"
                    aria-label="剩余到期天数"
                    min={1}
                    max={365}
                    step={1}
                    value={model.options.daysToExpiry}
                    onChange={(e) =>
                      updateModel((prev) => ({ ...prev, options: { ...prev.options, daysToExpiry: Number(e.target.value) } }))
                    }
                  />
                </label>
                <label className="fin-switch-row">
                  <span>叠加 Black-Scholes 未到期现值曲线</span>
                  <input
                    type="checkbox"
                    checked={model.options.showBsmCurve}
                    onChange={(e) =>
                      updateModel((prev) => ({ ...prev, options: { ...prev.options, showBsmCurve: e.target.checked } }))
                    }
                  />
                </label>
              </div>
              <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="期权组合腿配置">
                <table className="fin-data-table">
                  <thead>
                    <tr>
                      <th scope="col">方向</th>
                      <th scope="col">类型</th>
                      <th scope="col">执行价 K</th>
                      <th scope="col">权利金</th>
                      <th scope="col" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {model.options.legs.map((leg) => (
                      <tr key={leg.id}>
                        <td>
                          <select
                            className="fin-cell-select"
                            aria-label="买卖方向"
                            value={leg.side}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                options: {
                                  ...prev.options,
                                  legs: prev.options.legs.map((x) =>
                                    x.id === leg.id ? { ...x, side: e.target.value as "long" | "short" } : x
                                  )
                                }
                              }))
                            }
                          >
                            <option value="long">买 Long</option>
                            <option value="short">卖 Short</option>
                          </select>
                        </td>
                        <td>
                          <select
                            className="fin-cell-select"
                            aria-label="期权类型"
                            value={leg.type}
                            onChange={(e) =>
                              updateModel((prev) => ({
                                ...prev,
                                options: {
                                  ...prev.options,
                                  legs: prev.options.legs.map((x) =>
                                    x.id === leg.id ? { ...x, type: e.target.value as "call" | "put" } : x
                                  )
                                }
                              }))
                            }
                          >
                            <option value="call">看涨 Call</option>
                            <option value="put">看跌 Put</option>
                          </select>
                        </td>
                        <td>
                          <input
                            type="number"
                            className="fin-cell-num fin-cell-num-sm"
                            aria-label="执行价"
                            value={leg.strike}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v) || v <= 0) return
                              updateModel((prev) => ({
                                ...prev,
                                options: {
                                  ...prev.options,
                                  legs: prev.options.legs.map((x) => (x.id === leg.id ? { ...x, strike: v } : x))
                                }
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step={0.1}
                            className="fin-cell-num fin-cell-num-sm"
                            aria-label="权利金"
                            value={leg.premium}
                            onChange={(e) => {
                              const v = Number(e.target.value)
                              if (!Number.isFinite(v) || v < 0) return
                              updateModel((prev) => ({
                                ...prev,
                                options: {
                                  ...prev.options,
                                  legs: prev.options.legs.map((x) => (x.id === leg.id ? { ...x, premium: v } : x))
                                }
                              }))
                            }}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="fin-row-del"
                            aria-label="删除期权腿"
                            disabled={model.options.legs.length <= 1}
                            onClick={() =>
                              updateModel((prev) => ({
                                ...prev,
                                options: { ...prev.options, legs: prev.options.legs.filter((x) => x.id !== leg.id) }
                              }))
                            }
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className="fin-add-btn"
                onClick={() =>
                  updateModel((prev) => ({
                    ...prev,
                    options: {
                      ...prev.options,
                      legs: [
                        ...prev.options.legs,
                        { id: `leg-${seqRef.current++}`, type: "put", side: "long", strike: prev.options.spotPrice, premium: 4, quantity: 1 }
                      ]
                    }
                  }))
                }
              >
                + 添加期权腿
              </button>
            </div>
          )}

          {/* 10. Marimekko 变宽堆叠 */}
          {model.activeChart === "marimekko" && (
            <div className="fin-editor-block">
              {model.marimekko.columns.map((col) => (
                <div key={col.id} className="fin-mekko-col">
                  <div className="fin-cf-row">
                    <input
                      type="text"
                      className="fin-cell-input"
                      aria-label="业务板块名"
                      value={col.label}
                      onChange={(e) =>
                        updateModel((prev) => ({
                          ...prev,
                          marimekko: {
                            columns: prev.marimekko.columns.map((c) => (c.id === col.id ? { ...c, label: e.target.value } : c))
                          }
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="fin-row-del"
                      aria-label={`删除板块 ${col.label}`}
                      disabled={model.marimekko.columns.length <= 2}
                      onClick={() =>
                        updateModel((prev) => ({
                          ...prev,
                          marimekko: { columns: prev.marimekko.columns.filter((c) => c.id !== col.id) }
                        }))
                      }
                    >
                      ×
                    </button>
                  </div>
                  {col.segments.map((seg) => (
                    <div key={seg.id} className="fin-cf-row">
                      <span className="fin-seg-name">{seg.label}</span>
                      <input
                        type="number"
                        className="fin-num-input"
                        aria-label={`${col.label}-${seg.label}`}
                        value={seg.amount}
                        onChange={(e) => {
                          const v = Number(e.target.value)
                          if (!Number.isFinite(v) || v < 0) return
                          updateModel((prev) => ({
                            ...prev,
                            marimekko: {
                              columns: prev.marimekko.columns.map((c) =>
                                c.id === col.id
                                  ? { ...c, segments: c.segments.map((s) => (s.id === seg.id ? { ...s, amount: v } : s)) }
                                  : c
                              )
                            }
                          }))
                        }}
                      />
                    </div>
                  ))}
                </div>
              ))}
              <button
                type="button"
                className="fin-add-btn"
                onClick={() =>
                  updateModel((prev) => {
                    const tplSegs = prev.marimekko.columns[0]?.segments ?? [
                      { id: "s1", label: "毛利贡献", amount: 800 },
                      { id: "s2", label: "直接成本", amount: 400 }
                    ]
                    return {
                      ...prev,
                      marimekko: {
                        columns: [
                          ...prev.marimekko.columns,
                          {
                            id: `mk-${seqRef.current++}`,
                            label: "新业务线",
                            segments: tplSegs.map((s, i) => ({ id: `ms-${seqRef.current++}-${i}`, label: s.label, amount: 600 }))
                          }
                        ]
                      }
                    }
                  })
                }
              >
                + 添加业务板块
              </button>
            </div>
          )}

          {/* 11. 多期 PY/AC/FC 趋势 + 利润偏差桥 */}
          {model.activeChart === "trend" && (
            <div className="fin-editor-block">
              <div className="fin-seg" role="group" aria-label="趋势子模式">
                <button
                  type="button"
                  aria-pressed={model.trend.mode === "cagr"}
                  onClick={() => updateModel((prev) => ({ ...prev, trend: { ...prev.trend, mode: "cagr" } }))}
                >
                  多期 CAGR 趋势
                </button>
                <button
                  type="button"
                  aria-pressed={model.trend.mode === "bridge"}
                  onClick={() => updateModel((prev) => ({ ...prev, trend: { ...prev.trend, mode: "bridge" } }))}
                >
                  利润偏差桥
                </button>
              </div>

              {model.trend.mode === "cagr" ? (
                <>
                  <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="多期情景数据表">
                    <table className="fin-data-table">
                      <thead>
                        <tr>
                          <th scope="col">期间</th>
                          <th scope="col">情景</th>
                          <th scope="col">数值</th>
                          <th scope="col" aria-label="操作" />
                        </tr>
                      </thead>
                      <tbody>
                        {model.trend.points.map((pt) => (
                          <tr key={pt.id} data-highlighted={highlightedId === pt.id ? "true" : "false"}>
                            <th scope="row">
                              <input
                                type="text"
                                className="fin-cell-input fin-cell-num-sm"
                                aria-label={`${pt.label} 期间`}
                                value={pt.label}
                                onChange={(e) =>
                                  updateModel((prev) => ({
                                    ...prev,
                                    trend: {
                                      ...prev.trend,
                                      points: prev.trend.points.map((p) => (p.id === pt.id ? { ...p, label: e.target.value } : p))
                                    }
                                  }))
                                }
                              />
                            </th>
                            <td>
                              <select
                                className="fin-cell-select"
                                aria-label={`${pt.label} 情景`}
                                value={pt.scenario}
                                onChange={(e) =>
                                  updateModel((prev) => ({
                                    ...prev,
                                    trend: {
                                      ...prev.trend,
                                      points: prev.trend.points.map((p) =>
                                        p.id === pt.id ? { ...p, scenario: e.target.value as TrendScenario } : p
                                      )
                                    }
                                  }))
                                }
                              >
                                <option value="PY">PY 历史</option>
                                <option value="AC">AC 实际</option>
                                <option value="PL">PL 预算</option>
                                <option value="FC">FC 预测</option>
                              </select>
                            </td>
                            <td>
                              <input
                                type="number"
                                className="fin-cell-num"
                                aria-label={`${pt.label} 数值`}
                                value={pt.value}
                                onChange={(e) => {
                                  const v = Number(e.target.value)
                                  if (!Number.isFinite(v)) return
                                  updateModel((prev) => ({
                                    ...prev,
                                    trend: {
                                      ...prev.trend,
                                      points: prev.trend.points.map((p) => (p.id === pt.id ? { ...p, value: v } : p))
                                    }
                                  }))
                                }}
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="fin-row-del"
                                aria-label={`删除 ${pt.label}`}
                                disabled={model.trend.points.length <= 2}
                                onClick={() =>
                                  updateModel((prev) => ({
                                    ...prev,
                                    trend: { ...prev.trend, points: prev.trend.points.filter((p) => p.id !== pt.id) }
                                  }))
                                }
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button
                    type="button"
                    className="fin-add-btn"
                    onClick={() =>
                      updateModel((prev) => ({
                        ...prev,
                        trend: {
                          ...prev.trend,
                          points: [
                            ...prev.trend.points,
                            {
                              id: `t-${seqRef.current++}`,
                              label: `FY${24 + prev.trend.points.length} FC`,
                              value: Math.round((prev.trend.points.at(-1)?.value ?? 10000) * 1.15),
                              scenario: "FC"
                            }
                          ]
                        }
                      }))
                    }
                  >
                    + 添加预测年份
                  </button>
                </>
              ) : (
                <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="利润偏差桥驱动项">
                  <table className="fin-data-table">
                    <thead>
                      <tr>
                        <th scope="col">归因项</th>
                        <th scope="col">影响额 ({model.unit})</th>
                      </tr>
                    </thead>
                    <tbody>
                      {model.trend.bridgeItems.map((b) => (
                        <tr key={b.id} data-highlighted={highlightedId === b.id ? "true" : "false"}>
                          <th scope="row">
                            <input
                              type="text"
                              className="fin-cell-input"
                              aria-label={b.label}
                              value={b.label}
                              onChange={(e) =>
                                updateModel((prev) => ({
                                  ...prev,
                                  trend: {
                                    ...prev.trend,
                                    bridgeItems: prev.trend.bridgeItems.map((x) =>
                                      x.id === b.id ? { ...x, label: e.target.value } : x
                                    )
                                  }
                                }))
                              }
                            />
                          </th>
                          <td>
                            {b.kind === "total" ? (
                              <span className="fin-auto-tag">自动</span>
                            ) : (
                              <input
                                type="number"
                                className="fin-cell-num"
                                aria-label={`${b.label} 金额`}
                                value={b.amount}
                                onChange={(e) => {
                                  const v = Number(e.target.value)
                                  if (!Number.isFinite(v)) return
                                  updateModel((prev) => ({
                                    ...prev,
                                    trend: {
                                      ...prev.trend,
                                      bridgeItems: prev.trend.bridgeItems.map((x) => (x.id === b.id ? { ...x, amount: v } : x))
                                    }
                                  }))
                                }}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 面板 B：格式、坐标轴、机构页脚与标注管理 */}
        <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-format`} hidden={inspectorTab !== "format"} className="fin-panel-body">
          <div className="fin-form-grid">
            <span className="fin-sub-title">会计数字格式规范</span>
            <div className="fin-param-row">
              <span>负数格式</span>
              <div className="fin-seg" role="group" aria-label="负数显示格式">
                <button
                  type="button"
                  aria-pressed={fc.numberFormat.negativeStyle === "parens"}
                  onClick={() => updateFormatConfig({ numberFormat: { ...fc.numberFormat, negativeStyle: "parens" } })}
                >
                  (120) 会计括号
                </button>
                <button
                  type="button"
                  aria-pressed={fc.numberFormat.negativeStyle === "minus"}
                  onClick={() => updateFormatConfig({ numberFormat: { ...fc.numberFormat, negativeStyle: "minus" } })}
                >
                  −120 负号
                </button>
              </div>
            </div>
            <div className="fin-param-row">
              <span>小数位数</span>
              <div className="fin-seg" role="group" aria-label="小数精度">
                {(["auto", 0, 1, 2] as const).map((dec) => (
                  <button
                    key={String(dec)}
                    type="button"
                    aria-pressed={fc.numberFormat.decimals === dec}
                    onClick={() => updateFormatConfig({ numberFormat: { ...fc.numberFormat, decimals: dec } })}
                  >
                    {dec === "auto" ? "自动" : `${dec}位`}
                  </button>
                ))}
              </div>
            </div>
            <label className="fin-switch-row">
              <span>显示千分位分隔符 (1,280)</span>
              <input
                type="checkbox"
                checked={fc.numberFormat.thousandsSep}
                onChange={(e) => updateFormatConfig({ numberFormat: { ...fc.numberFormat, thousandsSep: e.target.checked } })}
              />
            </label>

            <span className="fin-sub-title">坐标轴、标签与导出</span>
            <div className="fin-param-row">
              <span>数据标签</span>
              <div className="fin-seg" role="group" aria-label="数据标签密度">
                {(
                  [
                    ["all", "全部"],
                    ["key", "关键点"],
                    ["none", "隐藏"]
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={fc.labelMode === m}
                    onClick={() => updateFormatConfig({ labelMode: m })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <label className="fin-switch-row">
              <span>顶部麦肯锡结论条 (Action Title)</span>
              <input type="checkbox" checked={model.showActionTitle ?? true} onChange={toggleActionTitle} />
            </label>
            <label className="fin-switch-row">
              <span>浅灰横向参考网格线</span>
              <input type="checkbox" checked={fc.showGridlines} onChange={(e) => updateFormatConfig({ showGridlines: e.target.checked })} />
            </label>
            <label className="fin-switch-row">
              <span>Y 轴断轴锯齿标记 (Axis Break)</span>
              <input type="checkbox" checked={fc.yAxisBreak} onChange={(e) => updateFormatConfig({ yAxisBreak: e.target.checked })} />
            </label>
            <label className="fin-switch-row">
              <span>透明背景 PNG 导出/复制（适配深色 PPT）</span>
              <input type="checkbox" checked={fc.transparentExport} onChange={(e) => updateFormatConfig({ transparentExport: e.target.checked })} />
            </label>

            <span className="fin-sub-title">机构规范页脚（随 SVG / PNG 导出）</span>
            <label className="fin-slider-row">
              <span>资料来源</span>
              <input
                type="text"
                className="fin-action-input"
                aria-label="资料来源"
                placeholder="资料来源：公司公告，Wind"
                value={fc.sourceNote}
                onChange={(e) => updateFormatConfig({ sourceNote: e.target.value })}
              />
            </label>
            <label className="fin-slider-row">
              <span>脚注说明</span>
              <input
                type="text"
                className="fin-action-input"
                aria-label="脚注说明"
                placeholder="注：2026E–2027E 为一致预期"
                value={fc.footnote}
                onChange={(e) => updateFormatConfig({ footnote: e.target.value })}
              />
            </label>

            {fc.annotations.length > 0 && (
              <>
                <span className="fin-sub-title">已添加画布标注（{fc.annotations.length}）</span>
                {fc.annotations.map((ann) => (
                  <div key={ann.id} className="fin-cf-row">
                    <span className="fin-seg-name">
                      {ann.kind === "refline" ? `参考线：${ann.label} (${ann.value})` : ann.kind === "band" ? `区间阴影：${ann.label}` : `批注：${ann.text}`}
                    </span>
                    <button type="button" className="fin-row-del" aria-label="删除标注" onClick={() => removeAnnotation(ann.id)}>
                      ×
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        {/* 面板 C：结构化指标、敏感度矩阵与麦肯锡 3 点诊断 */}
        <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-analysis`} hidden={inspectorTab !== "analysis"} className="fin-panel-body">
          <div className="fin-analysis-block">
            <div className="fin-insight-box">
              <h4 className="fin-sub-title">管理决策要点（确定性核算）</h4>
              <ul className="fin-insight-list">
                {autoInsights.insights.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            {model.activeChart === "dcf" && (
              <>
                <h4 className="fin-sub-title">NPV 估值敏感度热力表（WACC × g）</h4>
                <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="DCF 敏感度热力矩阵">
                  <table className="fin-matrix-table">
                    <thead>
                      <tr>
                        <th scope="col">g \ WACC</th>
                        {dcf.sensitivity.waccs.map((w) => <th key={w} scope="col">{w}%</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {dcf.sensitivity.growths.map((gVal, gi) => (
                        <tr key={gVal}>
                          <th scope="row">{gVal}%</th>
                          {dcf.sensitivity.npvMatrix[gi].map((val, wi) => (
                            <td key={wi} data-tone={val === null ? "muted" : val >= 0 ? "positive" : "negative"} data-center={gi === 2 && wi === 2 ? "true" : "false"}>
                              {val === null ? "—" : formatMoney(val, model.unit, true)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <dl className="fin-metric-list">
                  <div><dt>动态回收期</dt><dd>{dcf.discountedPayback !== null ? `${dcf.discountedPayback.toFixed(2)} 年` : "未回收"}</dd></div>
                  <div><dt>永续终值 TV</dt><dd>{formatMoney(dcf.terminalValue, model.unit)}</dd></div>
                  <div><dt>终值现值 PV(TV)</dt><dd>{formatMoney(dcf.pvOfTerminalValue, model.unit)}</dd></div>
                  <div><dt>项目总现值 EV</dt><dd>{formatMoney(dcf.enterpriseValue, model.unit)}</dd></div>
                </dl>
              </>
            )}

            {model.activeChart === "breakeven" && (
              <>
                <h4 className="fin-sub-title">盈亏平衡销量敏感度矩阵（VC × P）</h4>
                <div className="fin-table-wrap" tabIndex={0} role="region" aria-label="量本利敏感度矩阵">
                  <table className="fin-matrix-table">
                    <thead>
                      <tr>
                        <th scope="col">VC \ P</th>
                        {be.sensitivity.prices.map((p) => <th key={p} scope="col">{p}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {be.sensitivity.varCosts.map((vc, vi) => (
                        <tr key={vc}>
                          <th scope="row">{vc}</th>
                          {be.sensitivity.cells[vi].map((cell, pi) => (
                            <td key={pi} data-tone={cell.profit >= 0 ? "positive" : "negative"} data-center={vi === 2 && pi === 2 ? "true" : "false"}>
                              {cell.beq !== null ? Math.round(cell.beq) : "∞"}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <dl className="fin-metric-list">
                  <div><dt>单位边际贡献</dt><dd>{formatMoney(be.contributionMargin, model.unit)}</dd></div>
                  <div><dt>边际贡献率</dt><dd>{formatPct(be.contributionMarginRatio)}</dd></div>
                  <div><dt>经营杠杆 DOL</dt><dd>{formatMultiple(be.operatingLeverage)}</dd></div>
                  <div><dt>安全边际量</dt><dd>{be.marginOfSafetyUnits !== null ? be.marginOfSafetyUnits.toFixed(1) : "—"}</dd></div>
                </dl>
              </>
            )}

            {model.activeChart === "options" && (
              <dl className="fin-metric-list">
                <div><dt>Delta (Δ)</dt><dd>{op.greeks.delta.toFixed(3)}</dd></div>
                <div><dt>Gamma (Γ)</dt><dd>{op.greeks.gamma.toFixed(4)}</dd></div>
                <div><dt>Vega (ν / 1%σ)</dt><dd>{op.greeks.vega.toFixed(3)}</dd></div>
                <div><dt>Theta (Θ / 日)</dt><dd>{op.greeks.thetaPerDay.toFixed(3)}</dd></div>
                <div><dt>净权利金成本</dt><dd>{op.netPremiumCost.toFixed(2)}</dd></div>
                <div><dt>当前 BSM 浮盈</dt><dd>{op.currentBsmPnl >= 0 ? `+${op.currentBsmPnl.toFixed(2)}` : op.currentBsmPnl.toFixed(2)}</dd></div>
              </dl>
            )}

            {model.activeChart === "football" && (
              <dl className="fin-metric-list">
                <div><dt>共识估值下沿</dt><dd>{fb.impliedLow.toFixed(1)} {model.football.metricUnit}</dd></div>
                <div><dt>共识估值上沿</dt><dd>{fb.impliedHigh.toFixed(1)} {model.football.metricUnit}</dd></div>
                <div><dt>多法中位数</dt><dd>{fb.impliedMid.toFixed(1)} {model.football.metricUnit}</dd></div>
                <div><dt>较现价空间</dt><dd>{formatSignedPct(fb.upsidePct)}</dd></div>
              </dl>
            )}

            {model.activeChart === "ebit-eps" && (
              <dl className="fin-metric-list">
                <div><dt>无差别点 EBIT*</dt><dd>{ee.indifferenceEbit !== null ? formatMoney(ee.indifferenceEbit, model.unit) : "—"}</dd></div>
                <div><dt>无差别点 EPS*</dt><dd>{ee.indifferenceEps !== null ? ee.indifferenceEps.toFixed(2) : "—"}</dd></div>
                <div><dt>债权方案 DFL</dt><dd>{formatMultiple(ee.dflDebt)}</dd></div>
                <div><dt>股权方案 DFL</dt><dd>{formatMultiple(ee.dflEquity)}</dd></div>
              </dl>
            )}

            {model.activeChart === "marimekko" && (
              <dl className="fin-metric-list">
                <div><dt>全局总规模</dt><dd>{formatMoney(mk.grandTotal, model.unit)}</dd></div>
                <div><dt>板块数量</dt><dd>{mk.columns.length} 个</dd></div>
                <div><dt>细分构成</dt><dd>{mk.segmentLabels.length} 类</dd></div>
                <div><dt>面积守恒误差</dt><dd>&lt; 10⁻¹²</dd></div>
              </dl>
            )}

            {model.activeChart === "trend" && (
              <dl className="fin-metric-list">
                <div><dt>年化 CAGR</dt><dd>{formatPct(tr.cagr)}</dd></div>
                <div><dt>累计增长幅度</dt><dd>{formatSignedPct(tr.totalGrowthPct)}</dd></div>
                <div><dt>偏差桥起始</dt><dd>{formatMoney(tr.bridge.startValue, model.unit)}</dd></div>
                <div><dt>偏差桥终值</dt><dd>{formatMoney(tr.bridge.finalValue, model.unit)}</dd></div>
              </dl>
            )}

            {dpCmp && model.activeChart === "dupont" && (
              <dl className="fin-metric-list">
                <div><dt>总 ΔROE</dt><dd>{formatSignedPct(dpCmp.deltaRoe, 2)}</dd></div>
                <div><dt>净利率贡献</dt><dd>{formatSignedPct(dpCmp.marginEffect, 2)}</dd></div>
                <div><dt>周转率贡献</dt><dd>{formatSignedPct(dpCmp.turnoverEffect, 2)}</dd></div>
                <div><dt>杠杆贡献</dt><dd>{formatSignedPct(dpCmp.leverageEffect, 2)}</dd></div>
              </dl>
            )}

            {(model.activeChart === "waterfall" || model.activeChart === "variance" || model.activeChart === "sankey" || (model.activeChart === "dupont" && !dpCmp)) && (
              <dl className="fin-metric-list">
                <div><dt>净资产收益率 ROE</dt><dd>{formatPct(dp.roe)}</dd></div>
                <div><dt>总资产收益率 ROA</dt><dd>{formatPct(dp.roa)}</dd></div>
                <div><dt>销售净利率</dt><dd>{formatPct(dp.netProfitMargin)}</dd></div>
                <div><dt>EBIT 利润率</dt><dd>{formatPct(dp.ebitMargin)}</dd></div>
                <div><dt>总资产周转率</dt><dd>{formatMultiple(dp.assetTurnover)}</dd></div>
                <div><dt>权益乘数</dt><dd>{formatMultiple(dp.equityMultiplier)}</dd></div>
                <div><dt>资产负债率</dt><dd>{formatPct(dp.debtToAssetRatio)}</dd></div>
                <div><dt>预算总偏差</dt><dd>{formatSignedPct(va.totalDiffPct)}</dd></div>
              </dl>
            )}
          </div>
        </div>
      </section>

      {/* 底部紧凑 CSV / Excel 粘贴或拖拽导入卡 */}
      <section
        className="fin-card fin-card-csv"
        data-dragging={isDraggingFile ? "true" : "false"}
        aria-label="CSV 数据粘贴或拖拽导入"
        onDragOver={(e) => { e.preventDefault(); setIsDraggingFile(true) }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(e) => { void handleFileDrop(e) }}
      >
        <div className="fin-card-head">
          <h3>CSV / Excel 粘贴或拖入</h3>
          <span className="fin-card-sub">支持制表符 / .csv</span>
        </div>
        <textarea
          className="fin-csv-textarea"
          aria-label="粘贴财务 CSV 数据"
          rows={2}
          value={csvDraft}
          onChange={(e) => setCsvDraft(e.target.value)}
          placeholder={"营业收入, 1200\n营业成本, -480\n研发费用, -220"}
          spellCheck={false}
        />
        {csvError && <p className="fin-csv-err" role="alert">{csvError}</p>}
        <div className="fin-csv-actions">
          <button type="button" className="fin-primary-btn" onClick={() => applyCsvText(csvDraft)}>
            导入并更新图表
          </button>
        </div>
      </section>
    </aside>
  )
}
