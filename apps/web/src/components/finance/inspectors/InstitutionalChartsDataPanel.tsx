import type { MutableRefObject } from "react"

import type { TrendScenario } from "../../../finance/financeAdvancedEngine"
import {
  defaultComboInput,
  defaultPeerScatterInput,
  defaultStackedInput
} from "../../../finance/financeInstitutionalEngine"
import type { FinanceModelState } from "../../../finance/financeEngine"

export interface InstitutionalChartsDataPanelProps {
  model: FinanceModelState
  highlightedId: string | null
  seqRef: MutableRefObject<number>
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
}

export function InstitutionalChartsDataPanel({
  model,
  highlightedId,
  seqRef,
  updateModel
}: InstitutionalChartsDataPanelProps) {
  const combo = model.combo ?? defaultComboInput()
  const stacked = model.stacked ?? defaultStackedInput()
  const scatter = model.scatter ?? defaultPeerScatterInput()

  return (
    <>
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
    </>
  )
}
