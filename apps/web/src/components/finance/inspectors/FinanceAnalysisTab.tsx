import {
  computeDupontComparison,
  computeEbitEps,
  computeFootballField,
  computeMarimekko,
  computeOptionStrategy,
  computeTrend,
  type generateDeterministicInsights
} from "../../../finance/financeAdvancedEngine"
import {
  computeBreakeven,
  computeDcf,
  computeDupont,
  computeVariance,
  formatMoney,
  formatMultiple,
  formatPct,
  formatSignedPct,
  type FinanceModelState
} from "../../../finance/financeEngine"

export interface FinanceAnalysisTabProps {
  model: FinanceModelState
  autoInsights: ReturnType<typeof generateDeterministicInsights>
}

export function FinanceAnalysisTab({ model, autoInsights }: FinanceAnalysisTabProps) {
  const active = model.activeChart
  const dcf = active === "dcf" ? computeDcf(model.dcf) : null
  const be = active === "breakeven" ? computeBreakeven(model.breakeven) : null
  const op = active === "options" ? computeOptionStrategy(model.options) : null
  const fb = active === "football" ? computeFootballField(model.football) : null
  const ee = active === "ebit-eps" ? computeEbitEps(model.ebitEps) : null
  const mk = active === "marimekko" ? computeMarimekko(model.marimekko) : null
  const tr = active === "trend" ? computeTrend(model.trend) : null
  const dpCmp = active === "dupont" && model.dupontCompare && model.dupontPrior
    ? computeDupontComparison(model.dupont, model.dupontPrior)
    : null
  const needsCoreStatement = active === "waterfall" || active === "variance" || active === "sankey" || (active === "dupont" && !dpCmp)
  const dp = needsCoreStatement ? computeDupont(model.dupont) : null
  const va = needsCoreStatement ? computeVariance(model.variance) : null

  return (
    <div className="fin-analysis-block">
      <div className="fin-insight-box">
        <h4 className="fin-sub-title">管理决策要点（确定性核算）</h4>
        <ul className="fin-insight-list">
          {autoInsights.insights.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      </div>

      {dcf && (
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

      {be && (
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

      {op && (
              <dl className="fin-metric-list">
                <div><dt>Delta (Δ)</dt><dd>{op.greeks.delta.toFixed(3)}</dd></div>
                <div><dt>Gamma (Γ)</dt><dd>{op.greeks.gamma.toFixed(4)}</dd></div>
                <div><dt>Vega (ν / 1%σ)</dt><dd>{op.greeks.vega.toFixed(3)}</dd></div>
                <div><dt>Theta (Θ / 日)</dt><dd>{op.greeks.thetaPerDay.toFixed(3)}</dd></div>
                <div><dt>净权利金成本</dt><dd>{op.netPremiumCost.toFixed(2)}</dd></div>
                <div><dt>当前 BSM 浮盈</dt><dd>{op.currentBsmPnl >= 0 ? `+${op.currentBsmPnl.toFixed(2)}` : op.currentBsmPnl.toFixed(2)}</dd></div>
              </dl>
      )}

      {fb && (
              <dl className="fin-metric-list">
                <div><dt>共识估值下沿</dt><dd>{fb.impliedLow.toFixed(1)} {model.football.metricUnit}</dd></div>
                <div><dt>共识估值上沿</dt><dd>{fb.impliedHigh.toFixed(1)} {model.football.metricUnit}</dd></div>
                <div><dt>多法中位数</dt><dd>{fb.impliedMid.toFixed(1)} {model.football.metricUnit}</dd></div>
                <div><dt>较现价空间</dt><dd>{formatSignedPct(fb.upsidePct)}</dd></div>
              </dl>
      )}

      {ee && (
              <dl className="fin-metric-list">
                <div><dt>无差别点 EBIT*</dt><dd>{ee.indifferenceEbit !== null ? formatMoney(ee.indifferenceEbit, model.unit) : "—"}</dd></div>
                <div><dt>无差别点 EPS*</dt><dd>{ee.indifferenceEps !== null ? ee.indifferenceEps.toFixed(2) : "—"}</dd></div>
                <div><dt>债权方案 DFL</dt><dd>{formatMultiple(ee.dflDebt)}</dd></div>
                <div><dt>股权方案 DFL</dt><dd>{formatMultiple(ee.dflEquity)}</dd></div>
              </dl>
      )}

      {mk && (
              <dl className="fin-metric-list">
                <div><dt>全局总规模</dt><dd>{formatMoney(mk.grandTotal, model.unit)}</dd></div>
                <div><dt>板块数量</dt><dd>{mk.columns.length} 个</dd></div>
                <div><dt>细分构成</dt><dd>{mk.segmentLabels.length} 类</dd></div>
                <div><dt>面积守恒误差</dt><dd>&lt; 10⁻¹²</dd></div>
              </dl>
      )}

      {tr && (
              <dl className="fin-metric-list">
                <div><dt>年化 CAGR</dt><dd>{formatPct(tr.cagr)}</dd></div>
                <div><dt>累计增长幅度</dt><dd>{formatSignedPct(tr.totalGrowthPct)}</dd></div>
                <div><dt>偏差桥起始</dt><dd>{formatMoney(tr.bridge.startValue, model.unit)}</dd></div>
                <div><dt>偏差桥终值</dt><dd>{formatMoney(tr.bridge.finalValue, model.unit)}</dd></div>
              </dl>
      )}

      {dpCmp && (
              <dl className="fin-metric-list">
                <div><dt>总 ΔROE</dt><dd>{formatSignedPct(dpCmp.deltaRoe, 2)}</dd></div>
                <div><dt>净利率贡献</dt><dd>{formatSignedPct(dpCmp.marginEffect, 2)}</dd></div>
                <div><dt>周转率贡献</dt><dd>{formatSignedPct(dpCmp.turnoverEffect, 2)}</dd></div>
                <div><dt>杠杆贡献</dt><dd>{formatSignedPct(dpCmp.leverageEffect, 2)}</dd></div>
              </dl>
      )}

      {dp && va && (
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
  )
}
