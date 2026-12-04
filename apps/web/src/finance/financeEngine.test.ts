import { describe, expect, it } from "vitest"

import {
  computeDupontComparison,
  computeEbitEps,
  computeFootballField,
  computeMarimekko,
  computeOptionStrategy,
  computeTrend,
  generateDeterministicInsights,
  OPTION_STRATEGY_PRESETS,
  priceOptionBsm,
  syncModelFromUnifiedStatement
} from "./financeAdvancedEngine"
import {
  computeCombo,
  computePeerScatter,
  computeStacked,
  defaultComboInput,
  defaultPeerScatterInput,
  defaultStackedInput,
  formatAccountingNumber
} from "./financeInstitutionalEngine"
import {
  computeBreakeven,
  computeDcf,
  computeDupont,
  computeSankey,
  computeVariance,
  computeWaterfall,
  FINANCE_PRESETS,
  parseCsvTable
} from "./financeEngine"

describe("financeEngine + financeAdvancedEngine (11 deterministic financial models)", () => {
  it("computes Waterfall bridge running totals, gross margin, and net margin accurately", () => {
    const state = FINANCE_PRESETS[0].build()
    const res = computeWaterfall(state.waterfall)

    expect(res.startValue).toBe(12800)
    expect(res.grossProfit).toBe(9480)
    expect(res.finalValue).toBe(2660)
    expect(res.grossMargin).toBeCloseTo(9480 / 12800, 6)
    expect(res.netMargin).toBeCloseTo(2660 / 12800, 6)
    expect(res.bars[0].y0).toBe(0)
    expect(res.bars[0].y1).toBe(12800)
    expect(res.bars[1].y0).toBe(12800)
    expect(res.bars[1].y1).toBe(9480)
  })

  it("satisfies the exact 5-factor DuPont identity and chain-substitution ΔROE attribution (< 1e-12)", () => {
    const curr = { revenue: 150, ebit: 34, ebt: 30, netIncome: 24, totalAssets: 200, equity: 100 }
    const prior = { revenue: 132, ebit: 27, ebt: 23.5, netIncome: 18.8, totalAssets: 196, equity: 96 }
    const res = computeDupont(curr)

    expect(res.roe).toBeCloseTo(0.24, 9)
    expect(res.roa).toBeCloseTo(0.12, 9)
    expect(res.netProfitMargin).toBeCloseTo(0.16, 9)
    expect(res.assetTurnover).toBeCloseTo(0.75, 9)
    expect(res.equityMultiplier).toBeCloseTo(2.0, 9)
    expect(res.identityResidual).toBeLessThan(1e-12)

    const cmp = computeDupontComparison(curr, prior)
    expect(cmp.deltaRoe).toBeCloseTo(res.roe - 18.8 / 96, 9)
    expect(cmp.attributionResidual).toBeLessThan(1e-12)
  })

  it("computes CVP break-even point, margin of safety, DOL, and 5x5 sensitivity matrix", () => {
    const res = computeBreakeven({ fixedCost: 1800, unitPrice: 15, unitVariableCost: 9, currentUnits: 450 })

    expect(res.contributionMargin).toBe(6)
    expect(res.breakevenUnits).toBeCloseTo(300, 9)
    expect(res.breakevenRevenue).toBeCloseTo(4500, 9)
    expect(res.currentProfit).toBeCloseTo(900, 9)
    expect(res.marginOfSafetyUnits).toBeCloseTo(150, 9)
    expect(res.marginOfSafetyPct).toBeCloseTo(1 / 3, 9)
    expect(res.operatingLeverage).toBeCloseTo(3.0, 9)
    expect(res.sensitivity.cells).toHaveLength(5)
    expect(res.sensitivity.cells[2][2].beq).toBeCloseTo(300, 6)
  })

  it("computes exact DCF NPV, IRR (root verified), payback periods, and sensitivity heatmap", () => {
    const simple = computeDcf({ initialInvestment: 100, cashFlows: [40, 50, 60], discountRatePct: 10, terminalGrowthPct: 0 })
    const expectedNpv = 40 / 1.1 + 50 / 1.1 ** 2 + 60 / 1.1 ** 3 - 100
    expect(simple.npv).toBeCloseTo(expectedNpv, 6)
    expect(simple.irr).not.toBeNull()
    const irr = simple.irr!
    const checkZero = 40 / (1 + irr) + 50 / (1 + irr) ** 2 + 60 / (1 + irr) ** 3 - 100
    expect(Math.abs(checkZero)).toBeLessThan(1e-6)
    expect(simple.staticPayback).toBeCloseTo(2 + 10 / 60, 6)

    const withTv = computeDcf({ initialInvestment: 500, cashFlows: [120, 155, 185, 210, 230], discountRatePct: 10, terminalGrowthPct: 2.5 })
    expect(withTv.terminalValue).toBeCloseTo((230 * 1.025) / (0.1 - 0.025), 4)
    expect(withTv.npv).toBeGreaterThan(0)
    expect(withTv.npvProfile.length).toBe(41)
  })

  it("computes IBCS variance and Sankey layouts including loss-making companies", () => {
    const variance = computeVariance([
      { id: "1", label: "订阅收入", budget: 1000, actual: 1120 },
      { id: "2", label: "云主机成本", budget: 300, actual: 330 },
      { id: "3", label: "管理费用", budget: 200, actual: 180 }
    ])
    expect(variance.rows[0].favorable).toBe(true)
    expect(variance.rows[1].favorable).toBe(false)
    expect(variance.rows[2].favorable).toBe(true)

    const lossSankey = computeSankey({
      sources: [{ id: "s1", label: "主营收入", amount: 500 }],
      cogsLabel: "营业成本",
      cogsAmount: 200,
      expenses: [{ id: "e1", label: "研发费用", amount: 420 }]
    })
    expect(lossSankey.netIncome).toBe(-120)
    expect(lossSankey.nodes.some((n) => n.id === "net-loss")).toBe(true)
  })

  it("computes Valuation Football Field consensus band and upside", () => {
    const model = FINANCE_PRESETS[0].build()
    const fb = computeFootballField(model.football)
    expect(fb.impliedLow).toBeLessThan(fb.impliedHigh)
    expect(fb.impliedMid).toBeGreaterThan(model.football.currentPrice)
    expect(fb.upsidePct).toBeGreaterThan(0.1)
  })

  it("solves exact EBIT-EPS indifference point and DFL", () => {
    // 债权方案: I=1120, N=1000; 股权方案: I=400, N=1400; T=25%
    // (E - 1120)/1000 = (E - 400)/1400 => 1400E - 1568000 = 1000E - 400000 => 400E = 1168000 => E* = 2920
    const ee = computeEbitEps({
      taxRatePct: 25,
      expectedEbit: 4200,
      debtPlan: { label: "发债", interest: 1120, preferredDividend: 0, shares: 1000 },
      equityPlan: { label: "增发", interest: 400, preferredDividend: 0, shares: 1400 }
    })
    expect(ee.indifferenceEbit).toBeCloseTo(2920, 6)
    expect(ee.evalDebtEps(2920)).toBeCloseTo(ee.evalEquityEps(2920), 9)
    expect(ee.preferredAtExpected).toBe("debt")
    expect(ee.dflDebt).toBeCloseTo(4200 / (4200 - 1120), 6)
  })

  it("computes multi-leg Option Payoff, Put-Call Parity in BSM, breakevens, and Greeks", () => {
    // 验证 BSM 看涨-看跌平价：C - P = S - K * e^(-rT)
    const S = 100
    const K = 100
    const T = 0.5
    const r = 0.04
    const sigma = 0.25
    const call = priceOptionBsm("call", S, K, T, r, sigma)
    const put = priceOptionBsm("put", S, K, T, r, sigma)
    expect(call.fairValue - put.fairValue).toBeCloseTo(S - K * Math.exp(-r * T), 6)
    expect(call.delta - put.delta).toBeCloseTo(1, 6)

    // 验证牛市看涨价差：买 K=95 (8.4), 卖 K=110 (2.6) => 净成本 5.8, BE = 100.8, 最大收益 9.2, 最大亏损 -5.8
    const bullSpread = computeOptionStrategy(OPTION_STRATEGY_PRESETS[0].build(100))
    expect(bullSpread.breakevens).toHaveLength(1)
    expect(bullSpread.breakevens[0]).toBeCloseTo(100.8, 2)
    expect(bullSpread.maxProfit).toBeCloseTo(9.2, 2)
    expect(bullSpread.maxLoss).toBeCloseTo(-5.8, 2)

    // 单腿买入 Call 收益理论无限
    const longCall = computeOptionStrategy(OPTION_STRATEGY_PRESETS[4].build(100))
    expect(longCall.maxProfit).toBe("unlimited")
  })

  it("conserves exact area in Marimekko and computes exact multi-period CAGR", () => {
    const model = FINANCE_PRESETS[0].build()
    const mk = computeMarimekko(model.marimekko)
    expect(mk.areaResidual).toBeLessThan(1e-12)
    expect(mk.columns.reduce((s, c) => s + c.widthShare, 0)).toBeCloseTo(1, 9)

    const tr = computeTrend({
      mode: "cagr",
      metricLabel: "营收",
      points: [
        { id: "1", label: "Y1", value: 100, scenario: "PY" },
        { id: "2", label: "Y2", value: 121, scenario: "AC" },
        { id: "3", label: "Y3", value: 146.41, scenario: "FC" }
      ],
      bridgeItems: model.trend.bridgeItems
    })
    expect(tr.cagr).toBeCloseTo(0.21, 5)
  })

  it("synchronizes Waterfall, DuPont, Sankey, and Variance via Unified 3-Statement Link and generates deterministic insights", () => {
    const base = FINANCE_PRESETS[0].build()
    const synced = syncModelFromUnifiedStatement(base, {
      revenue: 10000,
      cogs: 4000,
      rdExpense: 1500,
      salesExpense: 1000,
      adminExpense: 500,
      interestExpense: 100,
      taxExpense: 400,
      totalAssets: 12000,
      equity: 6000,
      budgetRevenue: 9500,
      budgetCogs: 3900,
      budgetOpex: 2800
    })

    expect(computeWaterfall(synced.waterfall).finalValue).toBe(2500)
    expect(computeDupont(synced.dupont).roe).toBeCloseTo(2500 / 6000, 9)
    expect(computeSankey(synced.sankey).netIncome).toBe(2500)
    expect(computeVariance(synced.variance).rows[0].actual).toBe(10000)

    const ins = generateDeterministicInsights(synced)
    expect(ins.actionTitle.length).toBeGreaterThan(8)
    expect(ins.insights).toHaveLength(3)
  })

  it("computes Dual-Axis Combo with aligned zero baselines, Stacked, Peer Scatter OLS R², and accounting parentheses", () => {
    const combo = computeCombo({
      ...defaultComboInput(),
      points: [
        { id: "1", label: "2024", barValue: 100, lineValue: -20, scenario: "PY" },
        { id: "2", label: "2025", barValue: 150, lineValue: 40, scenario: "AC" }
      ]
    })
    // 零点比例必须严格一致
    const leftZeroFrac = (combo.barMax - 0) / (combo.barMax - combo.barMin)
    const rightZeroFrac = (combo.lineMax - 0) / (combo.lineMax - combo.lineMin)
    expect(leftZeroFrac).toBeCloseTo(rightZeroFrac, 6)

    const stacked = computeStacked(defaultStackedInput())
    expect(stacked.cagr).toBeGreaterThan(0.15)
    expect(stacked.latestTotal).toBeCloseTo(189, 6)

    const scatter = computePeerScatter(defaultPeerScatterInput())
    expect(scatter.rSquared).toBeGreaterThan(0.8)
    expect(scatter.impliedFairY).not.toBeNull()

    expect(
      formatAccountingNumber(-1250.5, { negativeStyle: "parens", decimals: 1, thousandsSep: true })
    ).toBe("(1,250.5)")
  })

  it("parses pasted CSV/TSV financial rows cleanly", () => {
    const parsed = parseCsvTable("营业收入, ¥1200万\n营业成本\t-480\n研发费用，-220")
    expect(parsed).toEqual([
      { label: "营业收入", values: [1200] },
      { label: "营业成本", values: [-480] },
      { label: "研发费用", values: [-220] }
    ])
  })
})
