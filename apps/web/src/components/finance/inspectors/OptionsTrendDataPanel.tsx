import type { MutableRefObject } from "react"

import {
  OPTION_STRATEGY_PRESETS,
  type TrendScenario
} from "../../../finance/financeAdvancedEngine"
import type { FinanceModelState } from "../../../finance/financeEngine"

export interface OptionsTrendDataPanelProps {
  model: FinanceModelState
  highlightedId: string | null
  seqRef: MutableRefObject<number>
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
}

export function OptionsTrendDataPanel({
  model,
  highlightedId,
  seqRef,
  updateModel
}: OptionsTrendDataPanelProps) {
  return (
    <>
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
    </>
  )
}
