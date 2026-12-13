import type { MutableRefObject } from "react"

import { computeBreakeven, type FinanceModelState, type WaterfallItem } from "../../../finance/financeEngine"

export interface StatementValuationDataPanelProps {
  model: FinanceModelState
  showUnifiedPanel: boolean
  highlightedId: string | null
  seqRef: MutableRefObject<number>
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
}

export function StatementValuationDataPanel({
  model,
  showUnifiedPanel,
  highlightedId,
  seqRef,
  updateModel
}: StatementValuationDataPanelProps) {
  const be = model.activeChart === "breakeven" ? computeBreakeven(model.breakeven) : null
  return (
    <>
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
                  max={Math.max(100, Math.round(be?.chartMaxUnits ?? 100))}
                  step={Math.max(1, Math.round((be?.chartMaxUnits ?? 100) / 100))}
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
    </>
  )
}
