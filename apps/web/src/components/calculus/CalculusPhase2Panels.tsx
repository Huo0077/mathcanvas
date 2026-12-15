/**
 * 微积分工作台高阶模块面板组件：涵盖常微分方程相平面、偏微分方程热/波模拟、向量场与多重积分可视化控制。
 */
import type { Dispatch, SetStateAction } from "react"
import {
  LAGRANGE_PRESETS,
  ODE_1D_PRESETS,
  PHASE_PLANE_PRESETS,
  SURFACE_3D_PRESETS,
  type DivCurlProbe,
  type LagrangeAnalysis,
  type LagrangePreset,
  type Ode1DPreset,
  type PhasePlaneAnalysis,
  type PhasePlanePreset,
  type Point2D,
  type Surface3DAnalysis,
  type Surface3DPreset,
  type SurfaceStationaryPoint,
  type TangentPlaneInfo
} from "@draw/geometry-kernel"

import { fmtEigenvalue, fmtNum } from "./calculusFormatters"
import type { HigherMathModuleId } from "./CalculusWorkbench"
import { MathFormulaInput } from "./MathFormulaInput"

export interface Phase2LeftControlsProps {
  activeModule: HigherMathModuleId
  objectiveExpr: string
  setObjectiveExpr: Dispatch<SetStateAction<string>>
  constraintExpr: string
  setConstraintExpr: Dispatch<SetStateAction<string>>
  lagrangeViewMode: "2d" | "3d" | "split"
  setLagrangeViewMode: Dispatch<SetStateAction<"2d" | "3d" | "split">>
  lagrangeResult: { ok: true; analysis: LagrangeAnalysis } | { ok: false; error: string }
  activeLevel: number
  levelRange: readonly number[]
  setSyncLevelToPoint: Dispatch<SetStateAction<boolean>>
  setManualLevel: Dispatch<SetStateAction<number>>
  setFocusedStationaryIndex: Dispatch<SetStateAction<number | null>>
  handleSelectStationary: (idx: number) => void
  contourCount: number
  setContourCount: Dispatch<SetStateAction<number>>
  showGradients: boolean
  setShowGradients: Dispatch<SetStateAction<boolean>>
  showHeatmap: boolean
  setShowHeatmap: Dispatch<SetStateAction<boolean>>
  applyLagrangePreset: (preset: LagrangePreset) => void
  odeRhsExpr: string
  setOdeRhsExpr: Dispatch<SetStateAction<string>>
  odeGridDensity: number
  setOdeGridDensity: Dispatch<SetStateAction<number>>
  setOdeInitialPoints: Dispatch<SetStateAction<Point2D[]>>
  applyOde1DPreset: (preset: Ode1DPreset) => void
  phasePExpr: string
  setPhasePExpr: Dispatch<SetStateAction<string>>
  phaseQExpr: string
  setPhaseQExpr: Dispatch<SetStateAction<string>>
  showNullclines: boolean
  setShowNullclines: Dispatch<SetStateAction<boolean>>
  showEquilibria: boolean
  setShowEquilibria: Dispatch<SetStateAction<boolean>>
  setPhaseInitialPoints: Dispatch<SetStateAction<Point2D[]>>
  setFocusedEquilibriumIndex: Dispatch<SetStateAction<number | null>>
  applyPhasePreset: (preset: PhasePlanePreset) => void
  surfaceExpr: string
  setSurfaceExpr: Dispatch<SetStateAction<string>>
  surfaceWireframe: boolean
  setSurfaceWireframe: Dispatch<SetStateAction<boolean>>
  showSurfaceSlice: boolean
  setShowSurfaceSlice: Dispatch<SetStateAction<boolean>>
  showTangentPlane: boolean
  setShowTangentPlane: Dispatch<SetStateAction<boolean>>
  surfaceOpacity: number
  setSurfaceOpacity: Dispatch<SetStateAction<number>>
  useCustomSurfaceProbe: boolean
  setUseCustomSurfaceProbe: Dispatch<SetStateAction<boolean>>
  surfaceProbeX: number
  setSurfaceProbeX: Dispatch<SetStateAction<number>>
  surfaceProbeY: number
  setSurfaceProbeY: Dispatch<SetStateAction<number>>
  surfaceDirDeg: number
  setSurfaceDirDeg: Dispatch<SetStateAction<number>>
  surfaceResult: { ok: true; analysis: Surface3DAnalysis } | { ok: false; error: string }
  surfaceSliceZ: number
  setSurfaceSliceZ: Dispatch<SetStateAction<number>>
  setFocusedSurfaceIndex: Dispatch<SetStateAction<number | null>>
  applySurfacePreset: (preset: Surface3DPreset) => void
}

export function Phase2LeftControls(props: Phase2LeftControlsProps) {
  const {
    activeModule,
    objectiveExpr, setObjectiveExpr, constraintExpr, setConstraintExpr,
    lagrangeViewMode, setLagrangeViewMode, lagrangeResult, activeLevel, levelRange,
    setSyncLevelToPoint, setManualLevel, setFocusedStationaryIndex, handleSelectStationary, contourCount, setContourCount,
    showGradients, setShowGradients, showHeatmap, setShowHeatmap, applyLagrangePreset,
    odeRhsExpr, setOdeRhsExpr, odeGridDensity, setOdeGridDensity, setOdeInitialPoints, applyOde1DPreset,
    phasePExpr, setPhasePExpr, phaseQExpr, setPhaseQExpr, showNullclines, setShowNullclines,
    showEquilibria, setShowEquilibria, setPhaseInitialPoints, setFocusedEquilibriumIndex, applyPhasePreset,
    surfaceExpr, setSurfaceExpr, surfaceWireframe, setSurfaceWireframe,
    showSurfaceSlice, setShowSurfaceSlice, showTangentPlane, setShowTangentPlane,
    surfaceOpacity, setSurfaceOpacity, useCustomSurfaceProbe, setUseCustomSurfaceProbe,
    surfaceProbeX, setSurfaceProbeX, surfaceProbeY, setSurfaceProbeY,
    surfaceDirDeg, setSurfaceDirDeg, surfaceResult, surfaceSliceZ, setSurfaceSliceZ, setFocusedSurfaceIndex, applySurfacePreset
  } = props

  return (
    <>
          {activeModule === "lagrange" && (
            <>
              <section className="calculus-card">
                <h2>目标函数与约束条件</h2>
                <MathFormulaInput
                  label="目标函数 f(x, y)"
                  prefix="f(x,y) ="
                  value={objectiveExpr}
                  onChange={(next) => {
                    setObjectiveExpr(next)
                    setFocusedStationaryIndex(null)
                  }}
                  placeholder="例如：x + 2y 或 xy"
                />
                <MathFormulaInput
                  label="约束曲线 g(x, y) = 0"
                  mode="implicit"
                  value={constraintExpr}
                  onChange={(next) => {
                    setConstraintExpr(next)
                    setFocusedStationaryIndex(null)
                  }}
                  placeholder="支持等式，如 x^2 + y^2 = 4"
                />
              </section>

              <section className="calculus-card">
                <h2>视图联动（2D ↔ 3D）</h2>
                <div className="calculus-view-toggle" role="group" aria-label="拉格朗日视口模式">
                  <button type="button" aria-pressed={lagrangeViewMode === "2d"} onClick={() => setLagrangeViewMode("2d")}>2D 等高线</button>
                  <button type="button" aria-pressed={lagrangeViewMode === "split"} onClick={() => setLagrangeViewMode("split")}>2D+3D 联动</button>
                  <button type="button" aria-pressed={lagrangeViewMode === "3d"} onClick={() => setLagrangeViewMode("3d")}>3D 曲面</button>
                </div>
              </section>

              <section className="calculus-card">
                <h2>等高线相切交互</h2>
                <label className="calculus-slider-field">
                  <span className="calculus-slider-head">
                    <span>等高线值 c（f(x,y) = c）</span>
                    <output>{fmtNum(activeLevel, 3)}</output>
                  </span>
                  <input
                    type="range"
                    min={levelRange[0]}
                    max={levelRange[1]}
                    step={(levelRange[1] - levelRange[0]) / 240}
                    value={Math.max(levelRange[0], Math.min(levelRange[1], activeLevel))}
                    onChange={(e) => {
                      setSyncLevelToPoint(false)
                      setManualLevel(Number(e.target.value))
                    }}
                  />
                </label>
                <div className="calculus-inline-actions">
                  <button
                    type="button"
                    className="calculus-chip-btn"
                    onClick={() => setSyncLevelToPoint(true)}
                  >
                    同步 c = f(P)
                  </button>
                  {lagrangeResult.ok && lagrangeResult.analysis.stationaryPoints.length > 0 && (
                    <button
                      type="button"
                      className="calculus-chip-btn primary"
                      onClick={() => handleSelectStationary(0)}
                    >
                      跳转全局最大相切
                    </button>
                  )}
                </div>

                <label className="calculus-slider-field">
                  <span className="calculus-slider-head">
                    <span>等高线密度</span>
                    <output>{contourCount} 条</output>
                  </span>
                  <input
                    type="range"
                    min={7}
                    max={23}
                    step={2}
                    value={contourCount}
                    onChange={(e) => setContourCount(Number(e.target.value))}
                  />
                </label>

                <div className="calculus-checks">
                  <label className="calculus-check">
                    <input type="checkbox" checked={showGradients} onChange={(e) => setShowGradients(e.target.checked)} />
                    <span>显示梯度向量 ∇f 与 ∇g</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showHeatmap} onChange={(e) => setShowHeatmap(e.target.checked)} />
                    <span>显示函数高度色带底图</span>
                  </label>
                </div>
              </section>

              <section className="calculus-card">
                <h2>经典条件极值预设</h2>
                <div className="calculus-preset-list">
                  {LAGRANGE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="calculus-preset-btn"
                      data-active={objectiveExpr === preset.objective && constraintExpr === preset.constraint}
                      onClick={() => applyLagrangePreset(preset)}
                    >
                      <span className="calculus-preset-top">
                        <strong>{preset.title}</strong>
                        <small>{preset.courseTag}</small>
                      </span>
                      <code>f = {preset.objective} ｜ {preset.constraint}</code>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}

          {activeModule === "ode1d" && (
            <>
              <section className="calculus-card">
                <h2>一阶微分方程 y&apos; = f(x, y)</h2>
                <MathFormulaInput
                  label="右端函数 f(x, y)"
                  prefix="y' ="
                  value={odeRhsExpr}
                  onChange={setOdeRhsExpr}
                  placeholder="例如：y(1 - y/3) 或 x - y"
                />
                <label className="calculus-slider-field">
                  <span className="calculus-slider-head">
                    <span>斜率场网格密度</span>
                    <output>{odeGridDensity} 列</output>
                  </span>
                  <input
                    type="range"
                    min={12}
                    max={30}
                    step={2}
                    value={odeGridDensity}
                    onChange={(e) => setOdeGridDensity(Number(e.target.value))}
                  />
                </label>
                <div className="calculus-inline-actions">
                  <button type="button" className="calculus-chip-btn" onClick={() => setOdeInitialPoints([])}>
                    清空特解曲线
                  </button>
                </div>
              </section>

              <section className="calculus-card">
                <h2>经典一阶 ODE 预设</h2>
                <div className="calculus-preset-list">
                  {ODE_1D_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="calculus-preset-btn"
                      data-active={odeRhsExpr === preset.rhs}
                      onClick={() => applyOde1DPreset(preset)}
                    >
                      <span className="calculus-preset-top">
                        <strong>{preset.title}</strong>
                        <small>{preset.courseTag}</small>
                      </span>
                      <code>y&apos; = {preset.rhs}</code>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}

          {activeModule === "phase2d" && (
            <>
              <section className="calculus-card">
                <h2>二维自治系统</h2>
                <MathFormulaInput
                  label="dx/dt = P(x, y)"
                  prefix="x' ="
                  value={phasePExpr}
                  onChange={(next) => {
                    setPhasePExpr(next)
                    setFocusedEquilibriumIndex(null)
                  }}
                  placeholder="例如：y"
                />
                <MathFormulaInput
                  label="dy/dt = Q(x, y)"
                  prefix="y' ="
                  value={phaseQExpr}
                  onChange={(next) => {
                    setPhaseQExpr(next)
                    setFocusedEquilibriumIndex(null)
                  }}
                  placeholder="例如：-sin(x) - 0.35y"
                />
                <div className="calculus-checks">
                  <label className="calculus-check">
                    <input type="checkbox" checked={showNullclines} onChange={(e) => setShowNullclines(e.target.checked)} />
                    <span>显示零倾线（P=0 红 / Q=0 青）</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showEquilibria} onChange={(e) => setShowEquilibria(e.target.checked)} />
                    <span>标注平衡点稳定性符号</span>
                  </label>
                </div>
                <div className="calculus-inline-actions">
                  <button type="button" className="calculus-chip-btn" onClick={() => setPhaseInitialPoints([])}>
                    清空轨线
                  </button>
                </div>
              </section>

              <section className="calculus-card">
                <h2>经典非线性动力学预设</h2>
                <div className="calculus-preset-list">
                  {PHASE_PLANE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="calculus-preset-btn"
                      data-active={phasePExpr === preset.pExpr && phaseQExpr === preset.qExpr}
                      onClick={() => applyPhasePreset(preset)}
                    >
                      <span className="calculus-preset-top">
                        <strong>{preset.title}</strong>
                        <small>{preset.courseTag}</small>
                      </span>
                      <code>x&apos;={preset.pExpr} ｜ y&apos;={preset.qExpr}</code>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}

          {activeModule === "surface3d" && (
            <>
              <section className="calculus-card">
                <h2>二元显式曲面 z = f(x, y)</h2>
                <MathFormulaInput
                  label="函数表达式 f(x, y)"
                  prefix="z ="
                  value={surfaceExpr}
                  onChange={(next) => {
                    setSurfaceExpr(next)
                    setFocusedSurfaceIndex(0)
                  }}
                  placeholder="例如：x^3 - 3x + y^2 或 sin(x)cos(y)"
                />

                <label className="calculus-slider-field">
                  <span className="calculus-slider-head">
                    <span>曲面不透明度</span>
                    <output>{Math.round(surfaceOpacity * 100)}%</output>
                  </span>
                  <input
                    type="range"
                    min={0.35}
                    max={1}
                    step={0.05}
                    value={surfaceOpacity}
                    onChange={(e) => setSurfaceOpacity(Number(e.target.value))}
                  />
                </label>

                <div className="calculus-checks">
                  <label className="calculus-check">
                    <input type="checkbox" checked={surfaceWireframe} onChange={(e) => setSurfaceWireframe(e.target.checked)} />
                    <span>叠加参数网格线</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showTangentPlane} onChange={(e) => setShowTangentPlane(e.target.checked)} />
                    <span>绘制局部切平面</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={useCustomSurfaceProbe} onChange={(e) => setUseCustomSurfaceProbe(e.target.checked)} />
                    <span>自由指定探针点 (x₀, y₀) 求方向导数与切平面</span>
                  </label>
                  <label className="calculus-check">
                    <input type="checkbox" checked={showSurfaceSlice} onChange={(e) => setShowSurfaceSlice(e.target.checked)} />
                    <span>显示水平截平面 z = c</span>
                  </label>
                </div>

                {useCustomSurfaceProbe && (
                  <>
                    <div className="calculus-domain-row">
                      <label className="calculus-field">
                        <span>探针 x₀</span>
                        <input
                          type="number"
                          step="0.2"
                          value={surfaceProbeX}
                          onChange={(e) => setSurfaceProbeX(Number(e.target.value))}
                        />
                      </label>
                      <label className="calculus-field">
                        <span>探针 y₀</span>
                        <input
                          type="number"
                          step="0.2"
                          value={surfaceProbeY}
                          onChange={(e) => setSurfaceProbeY(Number(e.target.value))}
                        />
                      </label>
                    </div>
                  </>
                )}

                <label className="calculus-slider-field">
                  <span className="calculus-slider-head">
                    <span>方向导数方向角 θ</span>
                    <output>{surfaceDirDeg}°</output>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    step={5}
                    value={surfaceDirDeg}
                    onChange={(e) => setSurfaceDirDeg(Number(e.target.value))}
                  />
                </label>

                {showSurfaceSlice && surfaceResult.ok && (
                  <label className="calculus-slider-field">
                    <span className="calculus-slider-head">
                      <span>截平面高度 z = c</span>
                      <output>{fmtNum(surfaceSliceZ, 2)}</output>
                    </span>
                    <input
                      type="range"
                      min={surfaceResult.analysis.zMin}
                      max={surfaceResult.analysis.zMax}
                      step={(surfaceResult.analysis.zMax - surfaceResult.analysis.zMin) / 120}
                      value={Math.max(surfaceResult.analysis.zMin, Math.min(surfaceResult.analysis.zMax, surfaceSliceZ))}
                      onChange={(e) => setSurfaceSliceZ(Number(e.target.value))}
                    />
                  </label>
                )}
              </section>

              <section className="calculus-card">
                <h2>二元曲面与鞍点预设</h2>
                <div className="calculus-preset-list">
                  {SURFACE_3D_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="calculus-preset-btn"
                      data-active={surfaceExpr === preset.expression}
                      onClick={() => applySurfacePreset(preset)}
                    >
                      <span className="calculus-preset-top">
                        <strong>{preset.title}</strong>
                        <small>{preset.courseTag}</small>
                      </span>
                      <code>z = {preset.expression}</code>
                    </button>
                  ))}
                </div>
              </section>
            </>
          )}
    </>
  )
}

export interface Phase2RightDiagnosticsProps {
  activeModule: HigherMathModuleId
  displayLagrange: LagrangeAnalysis | null
  activeProbe: ReturnType<typeof import("@draw/geometry-kernel").analyzeLagrange2D>["stationaryPoints"][number] extends never
    ? never
    : import("@draw/geometry-kernel").LagrangePointProbe | null
  focusedStationaryIndex: number | null
  handleSelectStationary: (idx: number) => void
  odeInitialPoints: Point2D[]
  setOdeInitialPoints: Dispatch<SetStateAction<Point2D[]>>
  displayPhasePlane: PhasePlaneAnalysis | null
  focusedEquilibriumIndex: number | null
  setFocusedEquilibriumIndex: Dispatch<SetStateAction<number | null>>
  phaseInitialPoints: Point2D[]
  setPhaseInitialPoints: Dispatch<SetStateAction<Point2D[]>>
  phaseDivCurlProbe: DivCurlProbe | null
  displaySurface: Surface3DAnalysis | null
  focusedSurfaceIndex: number | null
  setFocusedSurfaceIndex: Dispatch<SetStateAction<number | null>>
  setSurfaceSliceZ: Dispatch<SetStateAction<number>>
  setShowSurfaceSlice: Dispatch<SetStateAction<boolean>>
  selectedSurfaceStationary: SurfaceStationaryPoint | null
  activeTangentPlane: TangentPlaneInfo | null
  surfaceDirectionalProbe: {
    x: number
    y: number
    z: number
    fx: number
    fy: number
    gradNorm: number
    directionalDerivative: number
    dirDeg: number
    equation: string
  } | null
  useCustomSurfaceProbe: boolean
}

export function Phase2RightDiagnostics({
  activeModule,
  displayLagrange,
  activeProbe,
  focusedStationaryIndex,
  handleSelectStationary,
  odeInitialPoints,
  setOdeInitialPoints,
  displayPhasePlane,
  focusedEquilibriumIndex,
  setFocusedEquilibriumIndex,
  phaseInitialPoints,
  setPhaseInitialPoints,
  phaseDivCurlProbe,
  displaySurface,
  focusedSurfaceIndex,
  setFocusedSurfaceIndex,
  setSurfaceSliceZ,
  setShowSurfaceSlice,
  selectedSurfaceStationary,
  activeTangentPlane,
  surfaceDirectionalProbe,
  useCustomSurfaceProbe
}: Phase2RightDiagnosticsProps) {
  return (
    <>
          {activeModule === "lagrange" && displayLagrange && (
            <>
              <section className="calculus-card">
                <h2>动点 P 梯度共线实时诊断</h2>
                {activeProbe ? (
                  <div className="calculus-probe-box" data-tangent={activeProbe.isTangent}>
                    <div className="calculus-probe-status">
                      {activeProbe.isTangent
                        ? "✓ 梯度共线 · 等高线与约束相切！"
                        : "拖动动点 P，使 ∇f 与 ∇g 方向共线"}
                    </div>
                    <dl className="calculus-dl">
                      <div><dt>动点 P</dt><dd>({fmtNum(activeProbe.x, 3)}, {fmtNum(activeProbe.y, 3)})</dd></div>
                      <div><dt>目标值 f(P)</dt><dd>{fmtNum(activeProbe.fValue, 4)}</dd></div>
                      <div><dt>∇f(P)</dt><dd>({fmtNum(activeProbe.gradF[0], 3)}, {fmtNum(activeProbe.gradF[1], 3)})</dd></div>
                      <div><dt>∇g(P)</dt><dd>({fmtNum(activeProbe.gradG[0], 3)}, {fmtNum(activeProbe.gradG[1], 3)})</dd></div>
                      <div><dt>梯度夹角 θ</dt><dd>{fmtNum(activeProbe.angleDeg, 2)}°</dd></div>
                      <div><dt>估计乘数 λ</dt><dd>{fmtNum(activeProbe.estimatedLambda, 4)}</dd></div>
                    </dl>
                    <div className="calculus-collinearity-meter" aria-label="梯度共线度">
                      <span>共线逼近度：{Math.round((1 - activeProbe.collinearitySin) * 100)}%</span>
                      <progress max={1} value={Math.max(0, Math.min(1, 1 - activeProbe.collinearitySin))} />
                    </div>
                  </div>
                ) : (
                  <p className="calculus-muted-note">当前视野内未找到约束曲线 g(x, y) = 0。</p>
                )}
              </section>

              <section className="calculus-card">
                <h2>KKT 条件驻点精确解（点击定位）</h2>
                {displayLagrange.stationaryPoints.length > 0 ? (
                  <div tabIndex={0} role="region" aria-label="拉格朗日驻点列表" className="calculus-table-wrapper">
                    <table className="calculus-table">
                      <thead>
                        <tr>
                          <th>类别</th>
                          <th>(x*, y*)</th>
                          <th>f*</th>
                          <th>λ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayLagrange.stationaryPoints.map((sp, idx) => (
                          <tr
                            key={`sp-${idx}`}
                            data-selected={focusedStationaryIndex === idx}
                            onClick={() => handleSelectStationary(idx)}
                          >
                            <th>
                              <span className={`calculus-badge ${sp.isGlobalMax ? "max" : sp.isGlobalMin ? "min" : ""}`}>
                                {sp.isGlobalMax ? "最大" : sp.isGlobalMin ? "最小" : sp.kind === "constrained_max" ? "极大" : sp.kind === "constrained_min" ? "极小" : "驻点"}
                              </span>
                            </th>
                            <td>({fmtNum(sp.x, 2)}, {fmtNum(sp.y, 2)})</td>
                            <td>{fmtNum(sp.value, 3)}</td>
                            <td>{fmtNum(sp.lambda, 3)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="calculus-muted-note">当前视野内未检测到条件驻点，可尝试缩小视野或检查约束方程。</p>
                )}
              </section>

              <section className="calculus-card calculus-tip-card">
                <h2>几何直觉（拉格朗日乘数法）</h2>
                <p>
                  沿约束曲线 <code>g(x,y) = 0</code> 移动时，只要目标函数等高线 <code>f(x,y) = c</code> 与约束曲线<strong>横截相交</strong>，函数值仍可继续增减；唯有二者<strong>相切</strong>时达到临界态（在 3D 联动视图中表现为水平面 <code>z = c</code> 刚好切过空间约束曲线的最高/最低点）：
                </p>
                <p className="calculus-formula-callout">∇f(x*, y*) = λ · ∇g(x*, y*)</p>
              </section>
            </>
          )}

          {activeModule === "ode1d" && (
            <>
              <section className="calculus-card">
                <h2>当前特解初值列表（{odeInitialPoints.length}）</h2>
                {odeInitialPoints.length > 0 ? (
                  <ul className="calculus-kv-list">
                    {odeInitialPoints.map((pt, idx) => (
                      <li key={`ode-init-${idx}`}>
                        <span>y({fmtNum(pt.x, 2)}) = {fmtNum(pt.y, 2)}</span>
                        <button
                          type="button"
                          className="calculus-mini-del"
                          onClick={() => setOdeInitialPoints((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          移除
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="calculus-muted-note">点击左侧斜率场任意位置即可生成 RK45 双向特解曲线。</p>
                )}
              </section>

              <section className="calculus-card calculus-tip-card">
                <h2>数值求解说明（RK45 自适应步长）</h2>
                <p>
                  采用 <strong>Dormand–Prince 5(4) 阶龙格-库塔法</strong> 从初值 <code>(x₀, y₀)</code> 同时向正负方向积分，自动缩短步长应对陡峭区域与渐近奇点。拖动彩色初值圆点可直观观察解曲线族对初值的依赖性。
                </p>
              </section>
            </>
          )}

          {activeModule === "phase2d" && displayPhasePlane && (
            <>
              <section className="calculus-card">
                <h2>平衡点与雅可比稳定性分类</h2>
                {displayPhasePlane.equilibria.length > 0 ? (
                  <div tabIndex={0} role="region" aria-label="相平面平衡点稳定性表" className="calculus-table-wrapper">
                    <table className="calculus-table">
                      <thead>
                        <tr>
                          <th>分类</th>
                          <th>(x*, y*)</th>
                          <th>特征值 λ₁, λ₂</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayPhasePlane.equilibria.map((eq, idx) => (
                          <tr
                            key={`eq-${idx}`}
                            data-selected={focusedEquilibriumIndex === idx}
                            onClick={() => setFocusedEquilibriumIndex(focusedEquilibriumIndex === idx ? null : idx)}
                          >
                            <th>
                              <span className={`calculus-badge ${eq.stability === "stable" ? "min" : eq.stability === "saddle" ? "warn" : eq.stability === "unstable" ? "max" : ""}`}>
                                {eq.label}
                              </span>
                            </th>
                            <td>({fmtNum(eq.x, 2)}, {fmtNum(eq.y, 2)})</td>
                            <td>{fmtEigenvalue(eq.eigenvalues[0])}, {fmtEigenvalue(eq.eigenvalues[1])}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="calculus-muted-note">当前视野内未找到平衡点 P = Q = 0。</p>
                )}
              </section>

              {focusedEquilibriumIndex !== null && displayPhasePlane.equilibria[focusedEquilibriumIndex] && (
                <section className="calculus-card">
                  <h2>选中平衡点雅可比矩阵 J</h2>
                  {(() => {
                    const eq = displayPhasePlane.equilibria[focusedEquilibriumIndex]!
                    return (
                      <dl className="calculus-dl">
                        <div><dt>迹 τ = tr(J)</dt><dd>{fmtNum(eq.trace, 3)}</dd></div>
                        <div><dt>行列式 Δ = det(J)</dt><dd>{fmtNum(eq.determinant, 3)}</dd></div>
                        <div><dt>J₁₁, J₁₂</dt><dd>{fmtNum(eq.jacobian[0][0], 2)}, {fmtNum(eq.jacobian[0][1], 2)}</dd></div>
                        <div><dt>J₂₁, J₂₂</dt><dd>{fmtNum(eq.jacobian[1][0], 2)}, {fmtNum(eq.jacobian[1][1], 2)}</dd></div>
                      </dl>
                    )
                  })()}
                </section>
              )}

              <section className="calculus-card">
                <h2>相轨线初值点（{phaseInitialPoints.length}）</h2>
                {phaseInitialPoints.length > 0 ? (
                  <ul className="calculus-kv-list">
                    {phaseInitialPoints.map((pt, idx) => (
                      <li key={`ph-init-${idx}`}>
                        <span>({fmtNum(pt.x, 2)}, {fmtNum(pt.y, 2)})</span>
                        <button
                          type="button"
                          className="calculus-mini-del"
                          onClick={() => setPhaseInitialPoints((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          移除
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="calculus-muted-note">点击相平面画布任意处即可发射一条双向轨线。</p>
                )}
              </section>

              {phaseDivCurlProbe && (
                <section className="calculus-card">
                  <h2>向量场散度与旋度探针（鼠标悬停）</h2>
                  <dl className="calculus-dl">
                    <div><dt>探针位置</dt><dd>({fmtNum(phaseDivCurlProbe.x, 2)}, {fmtNum(phaseDivCurlProbe.y, 2)})</dd></div>
                    <div><dt>流速 |F|</dt><dd>{fmtNum(phaseDivCurlProbe.speed, 3)}</dd></div>
                    <div>
                      <dt>散度 div F</dt>
                      <dd>
                        {fmtNum(phaseDivCurlProbe.divergence, 3)}（{phaseDivCurlProbe.divKind === "source" ? "发散源" : phaseDivCurlProbe.divKind === "sink" ? "汇聚汇" : "无源"}）
                      </dd>
                    </div>
                    <div>
                      <dt>旋度 curl_z F</dt>
                      <dd>
                        {fmtNum(phaseDivCurlProbe.curlZ, 3)}（{phaseDivCurlProbe.curlKind === "ccw" ? "逆时针旋" : phaseDivCurlProbe.curlKind === "cw" ? "顺时针旋" : "无旋"}）
                      </dd>
                    </div>
                  </dl>
                </section>
              )}
            </>
          )}

          {activeModule === "surface3d" && displaySurface && (
            <>
              <section className="calculus-card">
                <h2>二元驻点 Hessian 判别（AC − B²）</h2>
                {displaySurface.stationaryPoints.length > 0 ? (
                  <div tabIndex={0} role="region" aria-label="三维曲面驻点判别表" className="calculus-table-wrapper">
                    <table className="calculus-table">
                      <thead>
                        <tr>
                          <th>分类</th>
                          <th>(x, y, z)</th>
                          <th>AC − B²</th>
                        </tr>
                      </thead>
                      <tbody>
                        {displaySurface.stationaryPoints.map((sp, idx) => (
                          <tr
                            key={`surf-sp-${idx}`}
                            data-selected={focusedSurfaceIndex === idx}
                            onClick={() => setFocusedSurfaceIndex(idx)}
                          >
                            <th>
                              <span className={`calculus-badge ${sp.kind === "local_max" ? "max" : sp.kind === "local_min" ? "min" : sp.kind === "saddle" ? "warn" : ""}`}>
                                {sp.label}
                              </span>
                            </th>
                            <td>({fmtNum(sp.x, 2)}, {fmtNum(sp.y, 2)}, {fmtNum(sp.z, 2)})</td>
                            <td>{fmtNum(sp.discriminant, 2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="calculus-muted-note">当前视野内未检测到驻点 ∇f(x, y) = 0。</p>
                )}
              </section>

              {selectedSurfaceStationary && (
                <section className="calculus-card">
                  <h2>选中驻点二阶偏导与切平面</h2>
                  <dl className="calculus-dl">
                    <div><dt>A = f_xx</dt><dd>{fmtNum(selectedSurfaceStationary.fxx, 3)}</dd></div>
                    <div><dt>B = f_xy</dt><dd>{fmtNum(selectedSurfaceStationary.fxy, 3)}</dd></div>
                    <div><dt>C = f_yy</dt><dd>{fmtNum(selectedSurfaceStationary.fyy, 3)}</dd></div>
                    <div><dt>判别式 AC−B²</dt><dd>{fmtNum(selectedSurfaceStationary.discriminant, 3)}</dd></div>
                  </dl>
                  {activeTangentPlane && (
                    <p className="calculus-formula-callout">切平面：{activeTangentPlane.equation}</p>
                  )}
                  <div className="calculus-inline-actions">
                    <button
                      type="button"
                      className="calculus-chip-btn"
                      onClick={() => {
                        setShowSurfaceSlice(true)
                        setSurfaceSliceZ(selectedSurfaceStationary.z)
                      }}
                    >
                      水平截平面移至 z = {fmtNum(selectedSurfaceStationary.z, 2)}
                    </button>
                  </div>
                </section>
              )}

              {surfaceDirectionalProbe && (
                <section className="calculus-card">
                  <h2>梯度 ∇f 与方向导数 ∂f/∂l（θ = {surfaceDirectionalProbe.dirDeg}°）</h2>
                  <dl className="calculus-dl">
                    <div><dt>探针点 (x₀, y₀)</dt><dd>({fmtNum(surfaceDirectionalProbe.x, 2)}, {fmtNum(surfaceDirectionalProbe.y, 2)})</dd></div>
                    <div><dt>函数值 z₀</dt><dd>{fmtNum(surfaceDirectionalProbe.z, 3)}</dd></div>
                    <div><dt>梯度 ∇f</dt><dd>({fmtNum(surfaceDirectionalProbe.fx, 3)}, {fmtNum(surfaceDirectionalProbe.fy, 3)})</dd></div>
                    <div><dt>最大增长率 |∇f|</dt><dd>{fmtNum(surfaceDirectionalProbe.gradNorm, 3)}</dd></div>
                    <div><dt>方向导数 ∂f/∂l</dt><dd>{fmtNum(surfaceDirectionalProbe.directionalDerivative, 4)}</dd></div>
                  </dl>
                  {useCustomSurfaceProbe && (
                    <p className="calculus-formula-callout">任意点切平面：{surfaceDirectionalProbe.equation}</p>
                  )}
                </section>
              )}

              <section className="calculus-card calculus-tip-card">
                <h2>二元极值判别法（高数下必考）</h2>
                <p>
                  在驻点 <code>∇f = 0</code> 处令 <code>A=f_xx, B=f_xy, C=f_yy</code>：当 <code>AC − B² &gt; 0</code> 时为严格极值（<code>A &lt; 0</code> 极大，<code>A &gt; 0</code> 极小）；当 <code>AC − B² &lt; 0</code> 时为<strong>鞍点</strong>（非极值）。
                </p>
              </section>
            </>
          )}
    </>
  )
}
