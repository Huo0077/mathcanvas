/**
 * 微积分工作台一元极值、拐点、定积分与曲线性质结果面板组件（从 CalculusWorkbench 拆分）。
 */
import type { Dispatch, SetStateAction } from "react"
import {
  EXTREMA_1D_PRESETS,
  formatLimitValue,
  type analyzeTangentAndDerivative1D,
  type DefiniteIntegral1DAnalysis,
  type DualCurve1DAnalysis,
  type Extrema1DAnalysis,
  type Extrema1DPreset,
  type Limit1DAnalysis,
  type LimitTarget1D,
  type Root1DPoint,
  type ViewportBounds2D
} from "@draw/geometry-kernel"

import { fmtNum } from "./calculusFormatters"
import { MathFormulaInput } from "./MathFormulaInput"

export interface Extrema1DLeftControlsProps {
  expr1D: string
  setExpr1D: Dispatch<SetStateAction<string>>
  domainAInput: string
  setDomainAInput: Dispatch<SetStateAction<string>>
  domainBInput: string
  setDomainBInput: Dispatch<SetStateAction<string>>
  setCustomBounds1D: Dispatch<SetStateAction<ViewportBounds2D | null>>
  showDerivative: boolean
  setShowDerivative: Dispatch<SetStateAction<boolean>>
  showInflections: boolean
  setShowInflections: Dispatch<SetStateAction<boolean>>
  showHorizontalTangents: boolean
  setShowHorizontalTangents: Dispatch<SetStateAction<boolean>>
  showAsymptotes: boolean
  setShowAsymptotes: Dispatch<SetStateAction<boolean>>
  showIntegralArea: boolean
  setShowIntegralArea: Dispatch<SetStateAction<boolean>>
  showRoots1D: boolean
  setShowRoots1D: Dispatch<SetStateAction<boolean>>
  showTangentProbe: boolean
  setShowTangentProbe: Dispatch<SetStateAction<boolean>>
  tangentX0: number
  setTangentX0: Dispatch<SetStateAction<number>>
  parsedDomain1D: [number, number]
  enableCompareG: boolean
  setEnableCompareG: Dispatch<SetStateAction<boolean>>
  expr1DG: string
  setExpr1DG: Dispatch<SetStateAction<string>>
  limitMode: LimitTarget1D["kind"]
  setLimitMode: Dispatch<SetStateAction<LimitTarget1D["kind"]>>
  limitX0Input: string
  setLimitX0Input: Dispatch<SetStateAction<string>>
  setFocusedExtremaIndex: Dispatch<SetStateAction<number | null>>
  apply1DPreset: (preset: Extrema1DPreset) => void
}

export function Extrema1DLeftControls(props: Extrema1DLeftControlsProps) {
  const {
    expr1D, setExpr1D, domainAInput, setDomainAInput, domainBInput, setDomainBInput,
    setCustomBounds1D, showDerivative, setShowDerivative, showInflections, setShowInflections,
    showHorizontalTangents, setShowHorizontalTangents, showAsymptotes, setShowAsymptotes,
    showIntegralArea, setShowIntegralArea, showRoots1D, setShowRoots1D,
    showTangentProbe, setShowTangentProbe, tangentX0, setTangentX0, parsedDomain1D,
    enableCompareG, setEnableCompareG, expr1DG, setExpr1DG,
    limitMode, setLimitMode, limitX0Input, setLimitX0Input, setFocusedExtremaIndex, apply1DPreset
  } = props

  return (
    <>
              <section className="calculus-card">
                <h2>目标函数与闭区间</h2>
                <MathFormulaInput
                  label="函数表达式 f(x)"
                  prefix="f(x) ="
                  value={expr1D}
                  onChange={(next) => {
                    setExpr1D(next)
                    setFocusedExtremaIndex(null)
                  }}
                  placeholder="支持 2x^3 - 3x + 1、sin^2(x)、arcsin(x) 或粘贴 LaTeX"
                />
                <div className="calculus-domain-row">
                  <label className="calculus-field">
                    <span>左端点 a</span>
                    <input
                      type="number"
                      step="0.2"
                      value={domainAInput}
                      onChange={(e) => {
                        setDomainAInput(e.target.value)
                        setCustomBounds1D(null)
                      }}
                    />
                  </label>
                  <label className="calculus-field">
                    <span>右端点 b</span>
                    <input
                      type="number"
                      step="0.2"
                      value={domainBInput}
                      onChange={(e) => {
                        setDomainBInput(e.target.value)
                        setCustomBounds1D(null)
                      }}
                    />
                  </label>
                </div>
                <div className="calculus-inline-actions" role="group" aria-label="快捷闭区间">
                  {([
                    ["[-2.2, 2.5]", "-2.2", "2.5"],
                    ["[-π, π]", "-3.1416", "3.1416"],
                    ["[-5, 5]", "-5", "5"]
                  ] as const).map(([label, aVal, bVal]) => (
                    <button
                      key={label}
                      type="button"
                      className="calculus-chip-btn"
                      onClick={() => {
                        setDomainAInput(aVal)
                        setDomainBInput(bVal)
                        setCustomBounds1D(null)
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <label className="calculus-check">
                  <input
                    type="checkbox"
                    checked={enableCompareG}
                    onChange={(e) => setEnableCompareG(e.target.checked)}
                  />
                  <span>叠加对比函数 g(x)（求交点与围成面积）</span>
                </label>

                {enableCompareG && (
                  <MathFormulaInput
                    label="对比函数 g(x)"
                    prefix="g(x) ="
                    value={expr1DG}
                    onChange={setExpr1DG}
                    placeholder="例如：2x - 1 或 cos(x)"
                  />
                )}
              </section>

              <section className="calculus-card">
                <h2>切线探针与极限点设置</h2>
                <label className="calculus-check">
                  <input
                    type="checkbox"
                    checked={showTangentProbe}
                    onChange={(e) => setShowTangentProbe(e.target.checked)}
                  />
                  <span>在画布显示任意点 x₀ 切线与法线</span>
                </label>
                <label className="calculus-slider-field">
                  <span className="calculus-slider-head">
                    <span>切点横坐标 x₀</span>
                    <output>{fmtNum(tangentX0, 3)}</output>
                  </span>
                  <input
                    type="range"
                    min={parsedDomain1D[0]}
                    max={parsedDomain1D[1]}
                    step={(parsedDomain1D[1] - parsedDomain1D[0]) / 200}
                    value={Math.max(parsedDomain1D[0], Math.min(parsedDomain1D[1], tangentX0))}
                    onChange={(e) => {
                      setTangentX0(Number(e.target.value))
                      if (!showTangentProbe) setShowTangentProbe(true)
                    }}
                  />
                </label>

                <div className="calculus-field">
                  <span>极限趋近目标（x → x₀ / ±∞）</span>
                  <div className="calculus-inline-actions" role="group" aria-label="快捷极限点">
                    <button
                      type="button"
                      className={`calculus-chip-btn${limitMode === "point" && limitX0Input === "0" ? " primary" : ""}`}
                      onClick={() => { setLimitMode("point"); setLimitX0Input("0") }}
                    >
                      x→0
                    </button>
                    <button
                      type="button"
                      className={`calculus-chip-btn${limitMode === "point" && limitX0Input === "1" ? " primary" : ""}`}
                      onClick={() => { setLimitMode("point"); setLimitX0Input("1") }}
                    >
                      x→1
                    </button>
                    <button
                      type="button"
                      className={`calculus-chip-btn${limitMode === "pos_inf" ? " primary" : ""}`}
                      onClick={() => setLimitMode("pos_inf")}
                    >
                      x→+∞
                    </button>
                    <button
                      type="button"
                      className={`calculus-chip-btn${limitMode === "neg_inf" ? " primary" : ""}`}
                      onClick={() => setLimitMode("neg_inf")}
                    >
                      x→−∞
                    </button>
                  </div>
                  {limitMode === "point" && (
                    <input
                      type="number"
                      aria-label="极限点 x0"
                      step="0.1"
                      value={limitX0Input}
                      onChange={(e) => setLimitX0Input(e.target.value)}
                    />
                  )}
                </div>
              </section>

              <section className="calculus-card">
                <h2>可视化图层</h2>
                <div className="calculus-checks">
                  <label className="calculus-check">
                    <input type="checkbox" checked={showIntegralArea} onChange={(e) => setShowIntegralArea(e.target.checked)} />
                    <span>填充定积分有向面积 ∫f(x)dx</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showRoots1D} onChange={(e) => setShowRoots1D(e.target.checked)} />
                    <span>标注方程零点 f(x) = 0</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showDerivative} onChange={(e) => setShowDerivative(e.target.checked)} />
                    <span>显示导函数曲线 f&apos;(x)</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showHorizontalTangents} onChange={(e) => setShowHorizontalTangents(e.target.checked)} />
                    <span>极值处绘制水平切线</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showInflections} onChange={(e) => setShowInflections(e.target.checked)} />
                    <span>标注拐点（凹凸性转变）</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showAsymptotes} onChange={(e) => setShowAsymptotes(e.target.checked)} />
                    <span>显示垂直 / 水平 / 斜渐近线</span>
                  </label>
                </div>
              </section>

              <section className="calculus-card">
                <h2>大学高数 / 考研预设</h2>
                <div className="calculus-preset-list">
                  {EXTREMA_1D_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="calculus-preset-btn"
                      data-active={expr1D === preset.expression}
                      onClick={() => apply1DPreset(preset)}
                    >
                      <span className="calculus-preset-top">
                        <strong>{preset.title}</strong>
                        <small>{preset.courseTag}</small>
                      </span>
                      <code>y = {preset.expression}</code>
                    </button>
                  ))}
                </div>
              </section>
    </>
  )
}

export interface Extrema1DRightDiagnosticsProps {
  displayExtrema1d: Extrema1DAnalysis
  focusedExtremaIndex: number | null
  setFocusedExtremaIndex: Dispatch<SetStateAction<number | null>>
  integral1dAnalysis: DefiniteIntegral1DAnalysis | null
  tangent1dAnalysis: ReturnType<typeof analyzeTangentAndDerivative1D> | null
  limit1dAnalysis: Limit1DAnalysis | null
  roots1d: Root1DPoint[]
  dualCurve1dResult: { ok: true; analysis: DualCurve1DAnalysis } | { ok: false; error: string } | null
}

export function Extrema1DRightDiagnostics({
  displayExtrema1d,
  focusedExtremaIndex,
  setFocusedExtremaIndex,
  integral1dAnalysis,
  tangent1dAnalysis,
  limit1dAnalysis,
  roots1d,
  dualCurve1dResult
}: Extrema1DRightDiagnosticsProps) {
  return (
    <>
              <section className="calculus-card">
                <h2>闭区间 [{fmtNum(displayExtrema1d.domain[0], 2)}, {fmtNum(displayExtrema1d.domain[1], 2)}] 全局最值</h2>
                <div className="calculus-metric-pair">
                  <div className="calculus-metric max">
                    <span className="metric-label">全局最大值</span>
                    {displayExtrema1d.unboundedAbove ? (
                      <strong>+∞（无上界）</strong>
                    ) : displayExtrema1d.globalMax ? (
                      <>
                        <strong>{fmtNum(displayExtrema1d.globalMax.y, 4)}</strong>
                        <small>x = {fmtNum(displayExtrema1d.globalMax.x, 4)}（{displayExtrema1d.globalMax.label}）</small>
                      </>
                    ) : (
                      <strong>无</strong>
                    )}
                  </div>
                  <div className="calculus-metric min">
                    <span className="metric-label">全局最小值</span>
                    {displayExtrema1d.unboundedBelow ? (
                      <strong>−∞（无下界）</strong>
                    ) : displayExtrema1d.globalMin ? (
                      <>
                        <strong>{fmtNum(displayExtrema1d.globalMin.y, 4)}</strong>
                        <small>x = {fmtNum(displayExtrema1d.globalMin.x, 4)}（{displayExtrema1d.globalMin.label}）</small>
                      </>
                    ) : (
                      <strong>无</strong>
                    )}
                  </div>
                </div>
              </section>

              <section className="calculus-card">
                <h2>极值点与端点明细（点击高亮）</h2>
                <div tabIndex={0} role="region" aria-label="极值点与端点表格" className="calculus-table-wrapper">
                  <table className="calculus-table">
                    <thead>
                      <tr>
                        <th>类别</th>
                        <th>x</th>
                        <th>f(x)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayExtrema1d.extrema.map((pt, idx) => (
                        <tr
                          key={`${pt.kind}-${pt.x.toFixed(5)}-${idx}`}
                          data-selected={focusedExtremaIndex === idx}
                          onClick={() => setFocusedExtremaIndex(focusedExtremaIndex === idx ? null : idx)}
                        >
                          <th>
                            <span className={`calculus-badge ${pt.isGlobalMax ? "max" : pt.isGlobalMin ? "min" : pt.kind.includes("cusp") ? "warn" : ""}`}>
                              {pt.isGlobalMax ? "全局最大" : pt.isGlobalMin ? "全局最小" : pt.label}
                            </span>
                          </th>
                          <td>{fmtNum(pt.x, 4)}</td>
                          <td>{fmtNum(pt.y, 4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="calculus-card">
                <h2>拐点与渐近线</h2>
                {displayExtrema1d.inflections.length > 0 ? (
                  <ul className="calculus-kv-list">
                    {displayExtrema1d.inflections.map((inf, idx) => (
                      <li key={`inf-${idx}`}>
                        <span>拐点 ({fmtNum(inf.x, 3)}, {fmtNum(inf.y, 3)})</span>
                        <small>{inf.concavityChange === "up_to_down" ? "下凸 → 上凸" : "上凸 → 下凸"}</small>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="calculus-muted-note">当前闭区间内未检测到拐点。</p>
                )}

                {displayExtrema1d.asymptotes.length > 0 && (
                  <ul className="calculus-kv-list calculus-asymptote-list">
                    {displayExtrema1d.asymptotes.map((asy, idx) => (
                      <li key={`asy-${idx}`}>
                        <span>{asy.kind === "vertical" ? "垂直渐近线" : asy.kind === "horizontal" ? "水平渐近线" : "斜渐近线"}</span>
                        <code>{asy.label}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {integral1dAnalysis && (
                <section className="calculus-card">
                  <h2>定积分 · 弧长 · 旋转体体积</h2>
                  <dl className="calculus-dl">
                    <div><dt>定积分 ∫f(x)dx</dt><dd>{fmtNum(integral1dAnalysis.signedArea, 5)}</dd></div>
                    <div><dt>绝对面积 ∫|f|dx</dt><dd>{fmtNum(integral1dAnalysis.absoluteArea, 5)}</dd></div>
                    <div><dt>曲线弧长 L</dt><dd>{fmtNum(integral1dAnalysis.arcLength, 5)}</dd></div>
                    <div><dt>绕 x 轴体积 Vₓ</dt><dd>{fmtNum(integral1dAnalysis.revolutionVolumeX, 4)}</dd></div>
                    <div><dt>区间平均值 f̄</dt><dd>{fmtNum(integral1dAnalysis.averageValue, 4)}</dd></div>
                  </dl>
                </section>
              )}

              {tangent1dAnalysis && (
                <section className="calculus-card">
                  <h2>符号导数 · 切线 / 法线（x₀ = {fmtNum(tangent1dAnalysis.x0, 3)}）</h2>
                  {tangent1dAnalysis.symbolicDerivativePretty && (
                    <p className="calculus-formula-callout">f&apos;(x) = {tangent1dAnalysis.symbolicDerivativePretty}</p>
                  )}
                  <dl className="calculus-dl">
                    <div><dt>f(x₀)</dt><dd>{fmtNum(tangent1dAnalysis.y0, 4)}</dd></div>
                    <div><dt>一阶导 f&apos;(x₀)</dt><dd>{fmtNum(tangent1dAnalysis.slope, 4)}</dd></div>
                    <div><dt>二阶导 f&apos;&apos;(x₀)</dt><dd>{fmtNum(tangent1dAnalysis.secondDerivative, 4)}</dd></div>
                    <div><dt>曲率 κ(x₀)</dt><dd>{fmtNum(tangent1dAnalysis.curvature, 4)}</dd></div>
                  </dl>
                  <p className="calculus-formula-callout">切线：{tangent1dAnalysis.tangentEquation}</p>
                  <p className="calculus-formula-callout">法线：{tangent1dAnalysis.normalEquation}</p>
                </section>
              )}

              {limit1dAnalysis && (
                <section className="calculus-card">
                  <h2>极限与连续性诊断</h2>
                  <div className="calculus-probe-box" data-tangent={limit1dAnalysis.continuity === "continuous"}>
                    <div className="calculus-probe-status">{limit1dAnalysis.summary}</div>
                    {limit1dAnalysis.target.kind === "point" && (
                      <dl className="calculus-dl">
                        <div><dt>左极限 x₀⁻</dt><dd>{limit1dAnalysis.leftLimit ? formatLimitValue(limit1dAnalysis.leftLimit) : "—"}</dd></div>
                        <div><dt>右极限 x₀⁺</dt><dd>{limit1dAnalysis.rightLimit ? formatLimitValue(limit1dAnalysis.rightLimit) : "—"}</dd></div>
                        <div><dt>双侧极限</dt><dd>{formatLimitValue(limit1dAnalysis.overallLimit)}</dd></div>
                        <div><dt>函数值 f(x₀)</dt><dd>{limit1dAnalysis.valueAtPoint !== null && limit1dAnalysis.valueAtPoint !== undefined ? fmtNum(limit1dAnalysis.valueAtPoint, 4) : "无定义"}</dd></div>
                      </dl>
                    )}
                  </div>
                </section>
              )}

              {dualCurve1dResult?.ok && (
                <section className="calculus-card">
                  <h2>双曲线对比：交点与围成面积</h2>
                  <dl className="calculus-dl">
                    <div><dt>围成面积 ∫|f−g|dx</dt><dd>{fmtNum(dualCurve1dResult.analysis.areaBetween, 5)}</dd></div>
                    <div><dt>有向差积分 ∫(f−g)dx</dt><dd>{fmtNum(dualCurve1dResult.analysis.signedDiffIntegral, 5)}</dd></div>
                  </dl>
                  {dualCurve1dResult.analysis.intersections.length > 0 ? (
                    <ul className="calculus-kv-list">
                      {dualCurve1dResult.analysis.intersections.map((pt, idx) => (
                        <li key={`inter-${idx}`}>
                          <span>交点 P{idx + 1}</span>
                          <code>({fmtNum(pt.x, 4)}, {fmtNum(pt.y, 4)})</code>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="calculus-muted-note">当前闭区间内两条曲线无交点。</p>
                  )}
                </section>
              )}

              {roots1d.length > 0 && (
                <section className="calculus-card">
                  <h2>方程实根 / 零点（f(x) = 0，共 {roots1d.length} 个）</h2>
                  <ul className="calculus-kv-list">
                    {roots1d.map((rt, idx) => (
                      <li key={`root-${idx}`}>
                        <span>零点 x{idx + 1}</span>
                        <code>x = {fmtNum(rt.x, 5)}</code>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
    </>
  )
}
