import type { MutableRefObject } from "react"

import type { FinanceModelState } from "../../../finance/financeEngine"

export interface ValuationMarketDataPanelProps {
  model: FinanceModelState
  highlightedId: string | null
  seqRef: MutableRefObject<number>
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
}

export function ValuationMarketDataPanel({
  model,
  highlightedId,
  seqRef,
  updateModel
}: ValuationMarketDataPanelProps) {
  return (
    <>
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
    </>
  )
}
