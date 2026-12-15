/**
 * 财务可视化双通道 Agent 引擎（v2 旗舰版 — 全 11 类专业图表 + 三表一问多图联动）：
 * - 通道 A：本地确定性财务路由（0 延迟、100% 精确、离线可用）
 *   支持盈亏平衡/DCF 显式参数直算、6 大期权策略模板一键生成、What-If 快捷推演、
 *   11 大专业图表与 3 套配色/画幅切换、三表联动/双期杜邦开关、当前全维度指标诊断。
 * - 通道 B：大模型 + 确定性财务工具闭环（处理整段财报公告、估值报告与多维分析）
 *   新增 `finance_set_unified_report` 支持「一问多图」同步生成利润桥+杜邦+桑基+偏差 4 张联动图，
 *   并支持估值足球场、EBIT-EPS、期权 BSM、Marimekko、多期 CAGR/偏差桥全量工具调用；
 *   所有数值、IRR/NPV/ROE/Greeks/Action Title 均由本地确定性内核精确核算。
 */

import type { Workspace } from "@draw/dsl"
import {
  computeDupontComparison,
  computeEbitEps,
  computeFootballField,
  computeMarimekko,
  computeOptionStrategy,
  computeTrend,
  generateDeterministicInsights,
  OPTION_STRATEGY_PRESETS,
  syncModelFromUnifiedStatement,
  type FootballFieldRow,
  type MarimekkoColumn,
  type OptionLeg,
  type TrendPoint,
  type TrendScenario
} from "./financeAdvancedEngine"
import {
  computeCombo,
  computePeerScatter,
  computeStacked,
  defaultComboInput,
  defaultFormatConfig,
  defaultPeerScatterInput,
  defaultStackedInput
} from "./financeInstitutionalEngine"
import {
  computeBreakeven,
  computeDcf,
  computeDupont,
  computeSankey,
  computeVariance,
  computeWaterfall,
  FINANCE_PRESETS,
  FINANCE_THEMES,
  formatMoney,
  formatMultiple,
  formatPct,
  formatSignedPct,
  type CurrencyUnit,
  type FinanceAspectRatio,
  type FinanceChartKind,
  type FinanceModelState,
  type FinanceThemeId,
  type WaterfallItem
} from "./financeEngine"
import { buildMultiTurnMessages, type AgentChatTurn } from "../agent/agentDomainRouter"
import type { ModelChatMessage, ModelClientStart, ModelRunRequest } from "../services/modelClient"
import type { ProviderResolution } from "../agent/modelPlanner"

export interface FinanceAgentOutcome {
  handled: boolean
  nextModel?: FinanceModelState
  presetId?: string
  noticeSummary?: string
  linkedCharts?: FinanceChartKind[]
  replyText: string
  traceSteps: { phase: string; summary: string; toolId?: string }[]
}

// ---------------------------------------------------------------------------
// 1. 财务意图识别（严格与几何 / 高数 / 数电隔离）
// ---------------------------------------------------------------------------

const EXPLICIT_FINANCE_KEYWORDS =
  /财务|财报|利润桥|瀑布图|杜邦|净资产收益率|盈亏平衡|量本利|保本点|安全边际|经营杠杆|自由现金流|现金流折现|折现率|净现值|内部收益率|回收期|预算偏差|预算达成|收支桑基|财务桑基|桑基图|毛利率|净利率|权益乘数|资产周转率|估值足球场|足球场图|无差别点|资本结构|财务杠杆|每股收益|期权|看涨期权|看跌期权|跨式|牛市价差|铁鹰|希腊字母|复合增长率|偏差桥|三表联动|\b(?:roe|roa|ebit|ebt|eps|dfl|dol|npv|irr|wacc|dcf|cvp|ibcs|sankey|waterfall|dupont|football\s*field|bsm|black-?scholes|marimekko|mekko|cagr|straddle|condor)\b/i

const CONTEXTUAL_FINANCE_COMMANDS =
  /麦肯锡|商务蓝|ibcs|16:9|宽屏|a4|切到|切换|改成|换成|提高|降低|上调|下调|开启|关闭|分析当前|诊断|检查|利润|成本|费用|营收|收入|预算|实际|单价|销量|折现|终值|现金流|请问|是多少|为什么/i

const OTHER_DOMAIN_EXCLUSION =
  /椭圆|抛物线|双曲线|马鞍面|抛物面|双曲面|椭球面|三维曲面|正方体|长方体|四面体|三棱锥|四棱锥|圆柱|圆锥|球体|二面角|截面|导数|积分|微分方程|泰勒|傅里叶|卡诺图|真值表|逻辑门|全加器|半加器|译码器|竞争冒险|与非门|或非门/

export function hasFinanceIntent(prompt: string, activeWorkspace: Workspace): boolean {
  const text = prompt.trim()
  if (!text) return false
  if (OTHER_DOMAIN_EXCLUSION.test(text)) return false
  if (EXPLICIT_FINANCE_KEYWORDS.test(text)) return true
  if (activeWorkspace === "finance" && CONTEXTUAL_FINANCE_COMMANDS.test(text)) return true
  return false
}

function detectTheme(prompt: string): FinanceThemeId | null {
  if (/麦肯锡|mckinsey/i.test(prompt)) return "mckinsey"
  if (/研报红灰|中金|投行红/i.test(prompt)) return "research"
  if (/黑白打印|灰度打印|打印版/i.test(prompt)) return "print"
  if (/\bibcs\b|黑白红绿/i.test(prompt)) return "ibcs"
  if (/商务蓝|corporate/i.test(prompt)) return "corporate"
  return null
}

function detectUnit(prompt: string): CurrencyUnit | null {
  if (/亿美元|百万美元|\$m/i.test(prompt)) return "$M"
  if (/亿元|亿\b/.test(prompt)) return "¥亿"
  if (/万元|万\b/.test(prompt)) return "¥万"
  return null
}

function detectAspect(prompt: string): FinanceAspectRatio | null {
  if (/16\s*[:：]\s*9|宽屏|ppt/i.test(prompt)) return "16:9"
  if (/\ba4\b/i.test(prompt)) return "a4"
  return null
}

function detectChartKind(prompt: string): FinanceChartKind | null {
  if (/双轴|柱线组合|营收.*毛利率|营收.*增速|combo/i.test(prompt)) return "combo"
  if (/堆叠柱|100%\s*堆叠|stacked/i.test(prompt)) return "stacked"
  if (/同业.*散点|估值散点|四象限|scatter|roe.*pb/i.test(prompt)) return "scatter"
  if (/足球场|football\s*field|多方法估值/i.test(prompt)) return "football"
  if (/无差别点|ebit[-\s]*eps|资本结构|债权.*股权/i.test(prompt)) return "ebit-eps"
  if (/期权|看涨|看跌|跨式|牛市价差|铁鹰|保护性看跌|bsm|black-?scholes|straddle|condor/i.test(prompt)) return "options"
  if (/marimekko|mekko|变宽堆叠|马赛克图/i.test(prompt)) return "marimekko"
  if (/cagr|多期趋势|情景趋势|偏差桥|variance\s*bridge/i.test(prompt)) return "trend"
  if (/利润桥|瀑布图|waterfall/i.test(prompt)) return "waterfall"
  if (/杜邦|dupont|\broe\b/i.test(prompt)) return "dupont"
  if (/盈亏平衡|量本利|保本|\bcvp\b|breakeven/i.test(prompt)) return "breakeven"
  if (/\bdcf\b|\bnpv\b|\birr\b|现金流折现|折现|回收期/i.test(prompt)) return "dcf"
  if (/预算偏差|预算.*实际|variance/i.test(prompt)) return "variance"
  if (/桑基|sankey|收支流向|资金流向/i.test(prompt)) return "sankey"
  return null
}

function chartName(kind: FinanceChartKind): string {
  switch (kind) {
    case "combo":
      return "双轴柱线财务组合图"
    case "stacked":
      return "多期堆叠 / 100% 堆叠柱状图"
    case "scatter":
      return "同业估值散点四象限图"
    case "waterfall":
      return "利润桥瀑布图"
    case "dupont":
      return "杜邦五因子 ROE 分解树"
    case "breakeven":
      return "量本利盈亏平衡图"
    case "dcf":
      return "DCF 现金流折现与 NPV/IRR 曲线"
    case "variance":
      return "IBCS 双轨预算偏差图"
    case "sankey":
      return "财务收支桑基流向图"
    case "football":
      return "多方法估值足球场图"
    case "ebit-eps":
      return "EBIT–EPS 资本结构无差别点图"
    case "options":
      return "多腿期权损益与 BSM 希腊字母图"
    case "marimekko":
      return "Marimekko 二维变宽结构图"
    case "trend":
      return "多期情景趋势与利润偏差桥"
  }
}

function summarizeFinanceModel(model: FinanceModelState, headline: string, linkedCharts?: FinanceChartKind[]): string {
  const u = model.unit
  const auto = generateDeterministicInsights(model)
  const lines = [headline, `> **核心结论**：${model.actionTitle?.trim() || auto.actionTitle}`]

  switch (model.activeChart) {
    case "combo": {
      const inp = model.combo ?? defaultComboInput()
      const cb = computeCombo(inp)
      lines.push(`- **最新 ${inp.barLabel}**：\`${formatMoney(cb.latestBar, u)}\`（CAGR \`${formatPct(cb.barCagr)}\`）｜ **${inp.lineLabel}**：\`${cb.latestLine.toFixed(1)}${inp.lineUnit}\``)
      break
    }
    case "stacked": {
      const inp = model.stacked ?? defaultStackedInput()
      const st = computeStacked(inp)
      lines.push(`- **最新总规模**：\`${formatMoney(st.latestTotal, u)}\`（CAGR \`${formatPct(st.cagr)}\`）｜ 主导板块「${st.topSeriesName}」占比 \`${formatPct(st.topSeriesShare)}\``)
      break
    }
    case "scatter": {
      const inp = model.scatter ?? defaultPeerScatterInput()
      const sc = computePeerScatter(inp)
      lines.push(`- **行业均值**：\`${inp.xLabel} ${sc.meanX.toFixed(1)}${inp.xUnit}\` · \`${inp.yLabel} ${sc.meanY.toFixed(2)}${inp.yUnit}\`${sc.rSquared !== null ? ` ｜ 回归 R² = \`${(sc.rSquared * 100).toFixed(1)}%\`` : ""}`)
      break
    }
    case "waterfall": {
      const wf = computeWaterfall(model.waterfall)
      lines.push(`- 起始营收：\`${formatMoney(wf.startValue, u)}\` → 最终净利：\`${formatMoney(wf.finalValue, u)}\``)
      if (wf.grossMargin !== null) lines.push(`- 毛利率：\`${formatPct(wf.grossMargin)}\` ｜ 净利率：\`${formatPct(wf.netMargin)}\``)
      else lines.push(`- 净利率：\`${formatPct(wf.netMargin)}\``)
      break
    }
    case "dupont": {
      const dp = computeDupont(model.dupont)
      lines.push(`- **ROE = \`${formatPct(dp.roe)}\`**（ROA = \`${formatPct(dp.roa)}\`）`)
      lines.push(
        `- 三因子分解：净利率 \`${formatPct(dp.netProfitMargin)}\` × 资产周转率 \`${formatMultiple(dp.assetTurnover)}\` × 权益乘数 \`${formatMultiple(dp.equityMultiplier)}\``
      )
      if (model.dupontCompare && model.dupontPrior) {
        const cmp = computeDupontComparison(model.dupont, model.dupontPrior)
        lines.push(
          `- 连环替代归因（ΔROE \`${formatSignedPct(cmp.deltaRoe, 2)}\`）：净利率 \`${formatSignedPct(cmp.marginEffect, 2)}\` ｜ 周转率 \`${formatSignedPct(cmp.turnoverEffect, 2)}\` ｜ 杠杆 \`${formatSignedPct(cmp.leverageEffect, 2)}\``
        )
      }
      break
    }
    case "breakeven": {
      const be = computeBreakeven(model.breakeven)
      lines.push(
        `- **盈亏平衡销量 BEQ**：\`${be.breakevenUnits !== null ? be.breakevenUnits.toFixed(1) : "无法平衡"}\` ｜ 平衡销售额：\`${be.breakevenRevenue !== null ? formatMoney(be.breakevenRevenue, u) : "—"}\``
      )
      lines.push(
        `- 当前销量 \`${model.breakeven.currentUnits}\` 下经营利润：\`${formatMoney(be.currentProfit, u)}\` ｜ 边际贡献率：\`${formatPct(be.contributionMarginRatio)}\` ｜ 安全边际：\`${formatPct(be.marginOfSafetyPct)}\``
      )
      break
    }
    case "dcf": {
      const dcf = computeDcf(model.dcf)
      lines.push(
        `- **净现值 NPV**：\`${formatMoney(dcf.npv, u)}\`（WACC = ${model.dcf.discountRatePct}%${model.dcf.terminalGrowthPct > 0 ? `，g = ${model.dcf.terminalGrowthPct}%` : ""}）`
      )
      lines.push(
        `- **内部收益率 IRR**：\`${formatPct(dcf.irr)}\` ｜ 静态回收期：\`${dcf.staticPayback !== null ? `${dcf.staticPayback.toFixed(2)} 年` : "未回收"}\` ｜ 现值指数 PI：\`${formatMultiple(dcf.profitabilityIndex)}\``
      )
      break
    }
    case "variance": {
      const va = computeVariance(model.variance)
      lines.push(
        `- 实际合计 \`${formatMoney(va.totalActual, u)}\` vs 预算合计 \`${formatMoney(va.totalBudget, u)}\`（总偏差 \`${va.totalDiff >= 0 ? "+" : ""}${formatMoney(va.totalDiff, u)}\` / \`${formatSignedPct(va.totalDiffPct)}\`）`
      )
      lines.push(`- 有利偏差科目：\`${va.favorableCount} / ${va.rows.length}\``)
      break
    }
    case "sankey": {
      const sk = computeSankey(model.sankey)
      lines.push(
        `- 总营收 \`${formatMoney(sk.totalRevenue, u)}\` → 毛利 \`${formatMoney(sk.grossProfit, u)}\`（${formatPct(sk.grossMargin)}）→ ${sk.netIncome >= 0 ? "净利润" : "净亏损"} \`${formatMoney(Math.abs(sk.netIncome), u)}\`（${formatPct(sk.netMargin)}）`
      )
      break
    }
    case "football": {
      const fb = computeFootballField(model.football)
      const mu = model.football.metricUnit || u
      lines.push(`- 共识估值中枢：\`${fb.impliedLow.toFixed(1)}–${fb.impliedHigh.toFixed(1)} ${mu}\`（中位数 \`${fb.impliedMid.toFixed(1)} ${mu}\`）`)
      lines.push(`- 当前参考价：\`${model.football.currentPrice.toFixed(1)} ${mu}\` ｜ 隐含空间：\`${formatSignedPct(fb.upsidePct)}\``)
      break
    }
    case "ebit-eps": {
      const ee = computeEbitEps(model.ebitEps)
      lines.push(
        `- **无差别点**：\`EBIT* = ${ee.indifferenceEbit !== null ? formatMoney(ee.indifferenceEbit, u) : "—"}\` ｜ \`EPS* = ${ee.indifferenceEps !== null ? ee.indifferenceEps.toFixed(2) : "—"}\``
      )
      lines.push(
        `- 预期 EBIT \`${formatMoney(model.ebitEps.expectedEbit, u)}\` 下：${model.ebitEps.debtPlan.label} EPS \`${ee.expectedEpsDebt.toFixed(2)}\`（DFL ${formatMultiple(ee.dflDebt)}）vs ${model.ebitEps.equityPlan.label} EPS \`${ee.expectedEpsEquity.toFixed(2)}\`（DFL ${formatMultiple(ee.dflEquity)}）`
      )
      break
    }
    case "options": {
      const op = computeOptionStrategy(model.options)
      lines.push(
        `- **盈亏平衡点**：\`${op.breakevens.length > 0 ? op.breakevens.map((b) => b.toFixed(1)).join(" / ") : "无"}\` ｜ 最大收益：\`${op.maxProfit === "unlimited" ? "理论无限" : op.maxProfit.toFixed(2)}\` ｜ 最大亏损：\`${op.maxLoss === "unlimited" ? "理论无限" : op.maxLoss.toFixed(2)}\``
      )
      lines.push(
        `- BSM 希腊字母：\`Δ = ${op.greeks.delta.toFixed(3)}\` · \`Γ = ${op.greeks.gamma.toFixed(4)}\` · \`ν = ${op.greeks.vega.toFixed(3)}\` · \`Θ = ${op.greeks.thetaPerDay.toFixed(3)}/日\``
      )
      break
    }
    case "marimekko": {
      const mk = computeMarimekko(model.marimekko)
      lines.push(`- 全局总规模：\`${formatMoney(mk.grandTotal, u)}\`（${mk.columns.length} 个主板块 × ${mk.segmentLabels.length} 类细分构成，面积守恒误差 < 10⁻¹²）`)
      break
    }
    case "trend": {
      const tr = computeTrend(model.trend)
      if (model.trend.mode === "bridge") {
        lines.push(`- 利润偏差桥：\`${formatMoney(tr.bridge.startValue, u)}\` → \`${formatMoney(tr.bridge.finalValue, u)}\``)
      } else {
        lines.push(`- **年化 CAGR**：\`${formatPct(tr.cagr)}\` ｜ 累计变动：\`${formatSignedPct(tr.totalGrowthPct)}\``)
      }
      break
    }
  }
  if (linkedCharts && linkedCharts.length > 1) {
    lines.push(`- 已同步联动更新 **${linkedCharts.map(chartName).join(" / ")}**，可在画布左下角提示条一键切换查看。`)
  }
  lines.push("已同步更新到「财务分析」画布（支持 `Ctrl+Z` 一键撤销，顶部可一键复制 3x 高清图贴入 PPT）。")
  return lines.join("\n")
}

function buildFinanceSnapshotForModel(model: FinanceModelState): string {
  return JSON.stringify({
    activeChart: model.activeChart,
    theme: model.theme,
    unit: model.unit,
    aspectRatio: model.aspectRatio ?? "standard",
    unifiedLink: Boolean(model.unifiedLink),
    title: model.title,
    waterfall: { items: model.waterfall, summary: computeWaterfall(model.waterfall) },
    dupont: { input: model.dupont, summary: computeDupont(model.dupont), compare: Boolean(model.dupontCompare) },
    breakeven: {
      input: model.breakeven,
      summary: {
        breakevenUnits: computeBreakeven(model.breakeven).breakevenUnits,
        breakevenRevenue: computeBreakeven(model.breakeven).breakevenRevenue,
        currentProfit: computeBreakeven(model.breakeven).currentProfit,
        marginOfSafetyPct: computeBreakeven(model.breakeven).marginOfSafetyPct
      }
    },
    dcf: {
      input: model.dcf,
      summary: {
        npv: computeDcf(model.dcf).npv,
        irr: computeDcf(model.dcf).irr,
        staticPayback: computeDcf(model.dcf).staticPayback,
        profitabilityIndex: computeDcf(model.dcf).profitabilityIndex
      }
    },
    variance: computeVariance(model.variance),
    sankey: {
      totalRevenue: computeSankey(model.sankey).totalRevenue,
      grossProfit: computeSankey(model.sankey).grossProfit,
      netIncome: computeSankey(model.sankey).netIncome
    },
    football: computeFootballField(model.football),
    ebitEps: {
      indifferenceEbit: computeEbitEps(model.ebitEps).indifferenceEbit,
      indifferenceEps: computeEbitEps(model.ebitEps).indifferenceEps,
      expectedEpsDebt: computeEbitEps(model.ebitEps).expectedEpsDebt,
      expectedEpsEquity: computeEbitEps(model.ebitEps).expectedEpsEquity
    },
    options: {
      spotPrice: model.options.spotPrice,
      breakevens: computeOptionStrategy(model.options).breakevens,
      greeks: computeOptionStrategy(model.options).greeks
    },
    marimekko: { grandTotal: computeMarimekko(model.marimekko).grandTotal, columns: model.marimekko.columns.length },
    trend: { mode: model.trend.mode, cagr: computeTrend(model.trend).cagr }
  })
}

// ---------------------------------------------------------------------------
// 2. 通道 A：本地确定性财务路由（0 延迟离线精确）
// ---------------------------------------------------------------------------

function extractNumberAfter(text: string, pattern: RegExp): number | null {
  const m = pattern.exec(text)
  if (!m || !m[1]) return null
  const v = Number(m[1].replace(/,/g, ""))
  return Number.isFinite(v) ? v : null
}

export function tryLocalFinanceAgent(
  prompt: string,
  current: FinanceModelState
): FinanceAgentOutcome | null {
  const requestedTheme = detectTheme(prompt)
  const requestedUnit = detectUnit(prompt)
  const requestedAspect = detectAspect(prompt)
  const requestedChart = detectChartKind(prompt)

  const looksLikeReadOnlyQuestion =
    /请问|是多少|为什么|怎么算|如何理解|评价一下|解读一下|解释一下|意味着什么|有什么风险|说明原因/.test(prompt) &&
    !/(?:画(?!布)|绘制|生成|作图|切到|切换|改成|换成|测算一下并画)/.test(prompt)

  // 1) 显式盈亏平衡参数直算（固定成本 + 单价 + 变动成本）
  const fc = extractNumberAfter(prompt, /固定成本(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)/)
  const price = extractNumberAfter(prompt, /(?:产品)?单价(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)/)
  const vc = extractNumberAfter(prompt, /(?:单位)?变动成本(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)/)
  if (!looksLikeReadOnlyQuestion && fc !== null && price !== null && vc !== null) {
    const qty = extractNumberAfter(prompt, /(?:当前)?销量(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)/)
    const fallbackQty = price > vc ? Math.round((fc / (price - vc)) * 1.35) : 100
    const next: FinanceModelState = {
      ...current,
      activeChart: "breakeven",
      theme: requestedTheme ?? current.theme,
      unit: requestedUnit ?? current.unit,
      aspectRatio: requestedAspect ?? current.aspectRatio,
      actionTitle: "",
      title: "量本利盈亏平衡测算",
      breakeven: { fixedCost: fc, unitPrice: price, unitVariableCost: vc, currentUnits: qty ?? fallbackQty }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "已精确测算并绘制盈亏平衡图",
      replyText: summarizeFinanceModel(next, "**已完成量本利（CVP）精确测算：**"),
      traceSteps: [{ phase: "finance", summary: "解析固定成本/单价/变动成本并计算盈亏平衡点与安全边际", toolId: "finance_set_breakeven" }]
    }
  }

  // 2) 显式 DCF / IRR 参数直算
  const initInv = extractNumberAfter(prompt, /(?:初始|期初)?(?:投资|投入)(?:为|是|:|：|=|\s)*-?(\d+(?:\.\d+)?)/)
  const cfBlock = /(?:未来\s*\d+\s*年|各年|每期)?现金流(?:分别为|为|是|:|：|\s)*([-\d.,，、\s]+)/.exec(prompt)
  if (!looksLikeReadOnlyQuestion && initInv !== null && cfBlock) {
    const flows = cfBlock[1]
      .split(/[,，、\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n))
    if (flows.length >= 2) {
      const rate = extractNumberAfter(prompt, /(?:折现率|wacc)(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)\s*%?/i) ?? current.dcf.discountRatePct
      const g = extractNumberAfter(prompt, /永续增长率(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)\s*%?/) ?? 0
      const next: FinanceModelState = {
        ...current,
        activeChart: "dcf",
        theme: requestedTheme ?? current.theme,
        unit: requestedUnit ?? current.unit,
        aspectRatio: requestedAspect ?? current.aspectRatio,
        actionTitle: "",
        title: `${flows.length} 年期项目 DCF 现金流折现与 IRR 测算`,
        dcf: { initialInvestment: Math.abs(initInv), cashFlows: flows, discountRatePct: rate, terminalGrowthPct: g }
      }
      return {
        handled: true,
        nextModel: next,
        noticeSummary: "已精确求解 NPV / IRR 并绘制估值曲线",
        replyText: summarizeFinanceModel(next, "**已完成现金流折现（DCF）与精确 IRR 求解：**"),
        traceSteps: [{ phase: "finance", summary: "解析各期现金流并用二分法精确求解 IRR 与 NPV(r) 曲线", toolId: "finance_set_dcf" }]
      }
    }
  }

  // 3) 期权经典策略一键离线直出（如：牛市看涨价差 / 买入跨式 / 铁鹰 / 保护性看跌）
  const numericTokenCount = (prompt.match(/\d+(?:\.\d+)?/g) ?? []).length
  if (!looksLikeReadOnlyQuestion && numericTokenCount <= 2) {
    const optHit =
      /牛市.*价差|bull\s*call/i.test(prompt)
        ? "bull-call-spread"
        : /跨式|straddle/i.test(prompt)
          ? "long-straddle"
          : /保护性看跌|protective/i.test(prompt)
            ? "protective-put"
            : /铁鹰|iron\s*condor|condor/i.test(prompt)
              ? "iron-condor"
              : /买入看涨|long\s*call/i.test(prompt)
                ? "long-call"
                : /卖出看跌|short\s*put/i.test(prompt)
                  ? "short-put"
                  : null
    if (optHit) {
      const preset = OPTION_STRATEGY_PRESETS.find((p) => p.id === optHit)!
      const spot = extractNumberAfter(prompt, /(?:现价|标的价|股价|S0)(?:为|是|:|：|=|\s)*(\d+(?:\.\d+)?)/i) ?? current.options.spotPrice
      const next: FinanceModelState = {
        ...current,
        activeChart: "options",
        theme: requestedTheme ?? current.theme,
        aspectRatio: requestedAspect ?? current.aspectRatio,
        actionTitle: "",
        title: `${preset.name}（到期损益 + Black-Scholes 现值）`,
        options: preset.build(spot)
      }
      return {
        handled: true,
        nextModel: next,
        noticeSummary: `已构建「${preset.name}」期权策略与 BSM 曲线`,
        replyText: summarizeFinanceModel(next, `**已生成「${preset.name}」多腿期权策略与 BSM 希腊字母：**`),
        traceSteps: [{ phase: "finance", summary: `应用期权策略模板 ${preset.name} 并计算 BSM 曲线与 Greeks`, toolId: "finance_set_options" }]
      }
    }
  }

  // 4) 快捷 What-If 开关与单参数微调（例如：开启三表联动 / 开启双期杜邦 / 折现率改成 12%）
  if (!looksLikeReadOnlyQuestion && numericTokenCount <= 2) {
    if (/会计.*括号|负数括号|\(120\)|加.*参考线|添加.*参考线|透明底|透明背景|断轴/.test(prompt)) {
      const curFc = current.formatConfig ?? defaultFormatConfig()
      const nextFc = { ...curFc, numberFormat: { ...curFc.numberFormat }, annotations: [...curFc.annotations] }
      const changes: string[] = []
      if (/会计.*括号|负数括号|\(120\)/.test(prompt)) {
        nextFc.numberFormat.negativeStyle = "parens"
        changes.push("启用会计负数括号 (120)")
      }
      if (/透明底|透明背景/.test(prompt)) {
        nextFc.transparentExport = true
        changes.push("开启透明底 PNG 导出")
      }
      if (/断轴/.test(prompt)) {
        nextFc.yAxisBreak = true
        changes.push("开启 Y 轴断轴锯齿")
      }
      const refNum = extractNumberAfter(prompt, /(?:加|添加)(?:一条)?[^\d]*?(\d+(?:\.\d+)?)\s*%?[^\n]*?参考线/)
      if (refNum !== null) {
        const isPct = /%|率/.test(prompt)
        nextFc.annotations.push({
          id: `ai-ref-${Date.now()}`,
          kind: "refline",
          value: refNum,
          label: isPct ? `目标 ${refNum}%` : `参考线 ${refNum}`,
          axis: isPct && current.activeChart === "combo" ? "right" : "left"
        })
        changes.push(`添加 ${refNum}${isPct ? "%" : ""} 参考线`)
      }
      if (changes.length > 0) {
        const next: FinanceModelState = { ...current, formatConfig: nextFc }
        const desc = changes.join("，")
        return {
          handled: true,
          nextModel: next,
          noticeSummary: desc,
          replyText: summarizeFinanceModel(next, `**已按机构规范更新图表格式：** ${desc}`),
          traceSteps: [{ phase: "finance", summary: desc, toolId: "finance_set_format" }]
        }
      }
    }
    if (/开启三表联动|打开三表联动|联动三表/.test(prompt)) {
      const stmt = current.unifiedStatement ?? {
        revenue: current.dupont.revenue,
        cogs: current.sankey.cogsAmount,
        rdExpense: 2000,
        salesExpense: 1800,
        adminExpense: 800,
        interestExpense: Math.max(0, current.dupont.ebit - current.dupont.ebt),
        taxExpense: Math.max(0, current.dupont.ebt - current.dupont.netIncome),
        totalAssets: current.dupont.totalAssets,
        equity: current.dupont.equity,
        budgetRevenue: Math.round(current.dupont.revenue * 0.94),
        budgetCogs: Math.round(current.sankey.cogsAmount * 0.95),
        budgetOpex: 4500
      }
      const next = syncModelFromUnifiedStatement(current, stmt)
      const linked: FinanceChartKind[] = ["waterfall", "dupont", "sankey", "variance"]
      return {
        handled: true,
        nextModel: next,
        noticeSummary: "已开启三表统一联动（同步利润桥/杜邦/桑基/偏差）",
        linkedCharts: linked,
        replyText: summarizeFinanceModel(next, "**已开启三表统一数据联动模式：**", linked),
        traceSteps: [{ phase: "finance", summary: "同步三表统一主表并刷新 4 张核心财务图" }]
      }
    }
    if (/双期杜邦|杜邦对比|同比杜邦/.test(prompt)) {
      const next: FinanceModelState = { ...current, activeChart: "dupont", dupontCompare: true, actionTitle: "" }
      return {
        handled: true,
        nextModel: next,
        noticeSummary: "已开启双期杜邦连环替代归因视图",
        replyText: summarizeFinanceModel(next, "**已切换至双期杜邦连环替代归因视图：**"),
        traceSteps: [{ phase: "finance", summary: "开启杜邦双期对比与连环替代 ΔROE 归因" }]
      }
    }
    const newWacc = extractNumberAfter(prompt, /(?:折现率|wacc)(?:改成|改为|调到|调至|设为|为)\s*(\d+(?:\.\d+)?)\s*%?/i)
    if (newWacc !== null && newWacc > 0 && newWacc < 60 && !cfBlock) {
      const next: FinanceModelState = {
        ...current,
        activeChart: "dcf",
        actionTitle: "",
        dcf: { ...current.dcf, discountRatePct: newWacc }
      }
      return {
        handled: true,
        nextModel: next,
        noticeSummary: `已将折现率 WACC 调整为 ${newWacc}%`,
        replyText: summarizeFinanceModel(next, `**What-If 推演：已将折现率 WACC 调整为 ${newWacc}%：**`),
        traceSteps: [{ phase: "finance", summary: `调整 DCF 折现率 WACC = ${newWacc}% 并重算 NPV/IRR` }]
      }
    }
  }

  // 5) 复杂财报文字交给通道 B（检测是否包含多组具体数字科目需要大模型抽取）
  const looksLikeRichReportText =
    numericTokenCount >= 4 || /公司|财报|年报|季报|营收.*成本.*费用|根据以下数据|帮我整理|一问多图|全套图表/.test(prompt)

  // 6) 当前财务模型只读健康度诊断
  if (/分析当前|检查当前|诊断当前|当前财务/.test(prompt) && !looksLikeRichReportText) {
    const dp = computeDupont(current.dupont)
    const wf = computeWaterfall(current.waterfall)
    const dcf = computeDcf(current.dcf)
    const be = computeBreakeven(current.breakeven)
    const auto = generateDeterministicInsights(current)
    const u = current.unit
    const lines = [
      "**当前财务模型精确诊断摘要：**",
      `> **${auto.actionTitle}**`,
      `- **盈利能力**：营收 \`${formatMoney(wf.startValue, u)}\`，净利 \`${formatMoney(wf.finalValue, u)}\`（毛利率 \`${formatPct(wf.grossMargin)}\` / 净利率 \`${formatPct(wf.netMargin)}\`）`,
      `- **杜邦 ROE**：\`${formatPct(dp.roe)}\` = 净利率 \`${formatPct(dp.netProfitMargin)}\` × 周转率 \`${formatMultiple(dp.assetTurnover)}\` × 权益乘数 \`${formatMultiple(dp.equityMultiplier)}\`（资产负债率 \`${formatPct(dp.debtToAssetRatio)}\`）`,
      `- **盈亏平衡**：BEQ = \`${be.breakevenUnits !== null ? be.breakevenUnits.toFixed(1) : "—"}\`，当前利润 \`${formatMoney(be.currentProfit, u)}\`，安全边际 \`${formatPct(be.marginOfSafetyPct)}\``,
      `- **投资估值**：NPV = \`${formatMoney(dcf.npv, u)}\`（WACC ${current.dcf.discountRatePct}%），IRR = \`${formatPct(dcf.irr)}\`，静态回收期 \`${dcf.staticPayback !== null ? `${dcf.staticPayback.toFixed(2)} 年` : "未回收"}\``
    ]
    return {
      handled: true,
      replyText: lines.join("\n"),
      traceSteps: [{ phase: "finance", summary: "基于本地财务引擎完成全维度比率精确核算", toolId: "finance_inspect" }]
    }
  }

  // 7) 切换内置经典财务预设 / 11 类图表 / 配色 / 画幅
  if (!looksLikeRichReportText && !looksLikeReadOnlyQuestion) {
    const presetHit =
      /saas|科技/i.test(prompt)
        ? "saas-growth"
        : /制造|工厂/i.test(prompt)
          ? "manufacturing"
          : /产线投资|智能产线/i.test(prompt)
            ? "smart-factory-dcf"
            : /零售|大区/i.test(prompt)
              ? "retail-variance"
              : /投行.*估值|半导体.*足球场/i.test(prompt)
                ? "ib-valuation-football"
                : null

    if (presetHit) {
      const preset = FINANCE_PRESETS.find((p) => p.id === presetHit)!
      const built = preset.build()
      const next: FinanceModelState = {
        ...built,
        activeChart: requestedChart ?? built.activeChart,
        theme: requestedTheme ?? built.theme,
        unit: requestedUnit ?? built.unit,
        aspectRatio: requestedAspect ?? built.aspectRatio
      }
      return {
        handled: true,
        nextModel: next,
        presetId: preset.id,
        noticeSummary: `已加载「${preset.name}」`,
        replyText: summarizeFinanceModel(next, `已加载 **${preset.name}**（${chartName(next.activeChart)}）：`),
        traceSteps: [{ phase: "finance", summary: `加载经典案例 ${preset.name}` }]
      }
    }

    if (requestedChart || requestedTheme || requestedUnit || requestedAspect) {
      const isBridgeReq = /偏差桥|variance\s*bridge/i.test(prompt)
      const next: FinanceModelState = {
        ...current,
        activeChart: requestedChart ?? current.activeChart,
        theme: requestedTheme ?? current.theme,
        unit: requestedUnit ?? current.unit,
        aspectRatio: requestedAspect ?? current.aspectRatio,
        ...(requestedChart === "trend"
          ? { trend: { ...current.trend, mode: isBridgeReq ? "bridge" : "cagr" } }
          : {})
      }
      const desc = requestedChart
        ? `已切换至「${chartName(next.activeChart)}」`
        : requestedTheme
          ? `已切换配色为「${FINANCE_THEMES[next.theme].label}」`
          : requestedAspect
            ? `已切换画幅为 ${requestedAspect}`
            : `已切换货币单位为 ${next.unit}`
      return {
        handled: true,
        nextModel: next,
        noticeSummary: desc,
        replyText: summarizeFinanceModel(next, `${desc}：`),
        traceSteps: [{ phase: "finance", summary: desc }]
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// 3. 通道 B：大模型 + 确定性财务工具闭环（覆盖全 11 图 + 一问多图三表联动）
// ---------------------------------------------------------------------------

const FINANCE_TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "finance_set_combo",
      description: "【财报/研报首选】绘制双轴柱线组合图（左轴营业收入/净利润柱状图 + 右轴毛利率/增速折线图，自动对齐零点与情景编码）。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          barLabel: { type: "string" },
          lineLabel: { type: "string" },
          lineUnit: { type: "string", enum: ["%", "×", ""] },
          points: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                barValue: { type: "number" },
                lineValue: { type: "number" },
                scenario: { type: "string", enum: ["PY", "AC", "PL", "FC"] }
              },
              required: ["label", "barValue", "lineValue"]
            }
          },
          sourceNote: { type: "string" },
          explanation: { type: "string" }
        },
        required: ["points"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_stacked",
      description: "绘制多期业务/成本堆叠柱状图或 100% 堆叠柱状图。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          mode: { type: "string", enum: ["absolute", "percent"] },
          seriesNames: { type: "array", items: { type: "string" } },
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                values: { type: "array", items: { type: "number" } },
                scenario: { type: "string", enum: ["PY", "AC", "PL", "FC"] }
              },
              required: ["label", "values"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["seriesNames", "rows"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_scatter",
      description: "绘制同业估值与盈利散点四象限图（如 ROE vs P/B，自动计算行业均值四象限与 OLS 回归拟合 R²）。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          xLabel: { type: "string" },
          yLabel: { type: "string" },
          xUnit: { type: "string" },
          yUnit: { type: "string" },
          points: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                x: { type: "number" },
                y: { type: "number" },
                isTarget: { type: "boolean" }
              },
              required: ["label", "x", "y"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["points"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_unified_report",
      description:
        "【整段财报首选】当用户提供一家公司的完整财报或经营数据（营收、成本、各项费用、资产、权益或预算）时，一次性同步生成并联动更新「利润桥瀑布图 + 杜邦五因子 ROE + 收支桑基图 + IBCS 预算偏差」4 张关联图表。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          actionTitle: { type: "string", description: "可选：一句话麦肯锡式结论标题" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          focusChart: { type: "string", enum: ["waterfall", "dupont", "sankey", "variance"] },
          revenue: { type: "number" },
          cogs: { type: "number" },
          rdExpense: { type: "number" },
          salesExpense: { type: "number" },
          adminExpense: { type: "number" },
          interestExpense: { type: "number" },
          taxExpense: { type: "number" },
          totalAssets: { type: "number" },
          equity: { type: "number" },
          budgetRevenue: { type: "number" },
          budgetCogs: { type: "number" },
          budgetOpex: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["revenue", "cogs"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_waterfall",
      description: "绘制利润桥瀑布图（起始收入为正，成本费用为负，自动计算毛利/净利小计）。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          actionTitle: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                amount: { type: "number" },
                kind: { type: "string", enum: ["start", "delta", "subtotal", "total"] }
              },
              required: ["label", "amount", "kind"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["items"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_dupont",
      description: "输入营收、EBIT、EBT、净利润、总资产与股东权益（可选上期/对标数据），精确计算五因子杜邦 ROE 与连环替代归因。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          revenue: { type: "number" },
          ebit: { type: "number" },
          ebt: { type: "number" },
          netIncome: { type: "number" },
          totalAssets: { type: "number" },
          equity: { type: "number" },
          priorLabel: { type: "string" },
          priorRevenue: { type: "number" },
          priorNetIncome: { type: "number" },
          priorTotalAssets: { type: "number" },
          priorEquity: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["revenue", "netIncome", "totalAssets", "equity"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_breakeven",
      description: "精确计算量本利盈亏平衡点 BEQ/BER、安全边际与敏感度矩阵。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          fixedCost: { type: "number" },
          unitPrice: { type: "number" },
          unitVariableCost: { type: "number" },
          currentUnits: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["fixedCost", "unitPrice", "unitVariableCost", "currentUnits"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_dcf",
      description: "精确求解 DCF 净现值 NPV、内部收益率 IRR 与回收期。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          initialInvestment: { type: "number" },
          cashFlows: { type: "array", items: { type: "number" } },
          discountRatePct: { type: "number" },
          terminalGrowthPct: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["initialInvestment", "cashFlows", "discountRatePct"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_variance",
      description: "绘制 IBCS 双轨预算 vs 实际偏差图。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                budget: { type: "number" },
                actual: { type: "number" },
                favorableDirection: { type: "string", enum: ["higher", "lower"] }
              },
              required: ["label", "budget", "actual"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["rows"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_sankey",
      description: "绘制财务收支结构桑基流向图（支持盈利与亏损企业）。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          sources: {
            type: "array",
            items: {
              type: "object",
              properties: { label: { type: "string" }, amount: { type: "number" } },
              required: ["label", "amount"]
            }
          },
          cogsLabel: { type: "string" },
          cogsAmount: { type: "number" },
          expenses: {
            type: "array",
            items: {
              type: "object",
              properties: { label: { type: "string" }, amount: { type: "number" } },
              required: ["label", "amount"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["sources", "cogsAmount", "expenses"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_football",
      description: "绘制投行多方法估值足球场图（Football Field），展示 DCF/可比公司/先例交易等估值区间与当前价对比。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          currentPrice: { type: "number" },
          targetPrice: { type: "number" },
          metricUnit: { type: "string", description: "如 ¥/股、$、¥亿" },
          rows: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                min: { type: "number" },
                midLow: { type: "number" },
                median: { type: "number" },
                midHigh: { type: "number" },
                max: { type: "number" }
              },
              required: ["label", "min", "max"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["rows"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_ebit_eps",
      description: "绘制 EBIT–EPS 资本结构无差别点分析图，对比债权融资与股权融资并精确求解无差别点 EBIT*、EPS* 与财务杠杆 DFL。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          taxRatePct: { type: "number" },
          expectedEbit: { type: "number" },
          debtLabel: { type: "string" },
          debtInterest: { type: "number" },
          debtShares: { type: "number" },
          equityLabel: { type: "string" },
          equityInterest: { type: "number" },
          equityShares: { type: "number" },
          explanation: { type: "string" }
        },
        required: ["debtInterest", "debtShares", "equityInterest", "equityShares"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_options",
      description: "构建多腿期权策略并精确计算到期损益、Black-Scholes-Merton 曲线与 Delta/Gamma/Vega/Theta 希腊字母。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          spotPrice: { type: "number" },
          volatilityPct: { type: "number" },
          daysToExpiry: { type: "number" },
          riskFreePct: { type: "number" },
          legs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                type: { type: "string", enum: ["call", "put"] },
                side: { type: "string", enum: ["long", "short"] },
                strike: { type: "number" },
                premium: { type: "number" },
                quantity: { type: "number" }
              },
              required: ["type", "side", "strike", "premium"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["spotPrice", "legs"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_marimekko",
      description: "绘制 Marimekko 二维变宽 100% 堆叠图（列宽=业务/区域规模，列高=细分结构）。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          columns: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                segments: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: { label: { type: "string" }, amount: { type: "number" } },
                    required: ["label", "amount"]
                  }
                }
              },
              required: ["label", "segments"]
            }
          },
          explanation: { type: "string" }
        },
        required: ["columns"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "finance_set_trend",
      description: "绘制多期 PY/AC/PL/FC 情景趋势（自动标注 CAGR 箭头）或预算→实际利润偏差桥。",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          unit: { type: "string", enum: ["¥万", "¥亿", "$M", "¥"] },
          mode: { type: "string", enum: ["cagr", "bridge"] },
          metricLabel: { type: "string" },
          points: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                value: { type: "number" },
                scenario: { type: "string", enum: ["PY", "AC", "PL", "FC"] }
              },
              required: ["label", "value"]
            }
          },
          bridgeItems: {
            type: "array",
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                amount: { type: "number" },
                kind: { type: "string", enum: ["start", "delta", "total"] }
              },
              required: ["label", "amount", "kind"]
            }
          },
          explanation: { type: "string" }
        }
      }
    }
  }
] as const

function validUnit(raw: unknown, fallback: CurrencyUnit): CurrencyUnit {
  return raw === "¥万" || raw === "¥亿" || raw === "$M" || raw === "¥" ? raw : fallback
}

export function executeFinanceToolCall(
  toolName: string,
  input: unknown,
  current: FinanceModelState,
  fallbackPrompt: string
): FinanceAgentOutcome | null {
  const args = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>
  const theme = detectTheme(fallbackPrompt) ?? current.theme
  const unit = validUnit(args.unit, detectUnit(fallbackPrompt) ?? current.unit)
  const aspectRatio = detectAspect(fallbackPrompt) ?? current.aspectRatio
  const title = typeof args.title === "string" && args.title.trim() ? args.title.trim() : current.title
  const actionTitle = typeof args.actionTitle === "string" ? args.actionTitle.trim() : ""
  const explanation = typeof args.explanation === "string" ? args.explanation.trim() : ""

  if (toolName === "finance_set_combo" && Array.isArray(args.points)) {
    const points = args.points
      .map((p, i) => {
        const rec = p as Record<string, unknown>
        const barValue = Number(rec.barValue)
        const lineValue = Number(rec.lineValue)
        if (typeof rec.label !== "string" || !Number.isFinite(barValue) || !Number.isFinite(lineValue)) return null
        const sc: TrendScenario =
          rec.scenario === "PY" || rec.scenario === "AC" || rec.scenario === "PL" || rec.scenario === "FC"
            ? rec.scenario
            : /E|预测|FC/i.test(rec.label)
              ? "FC"
              : i === (args.points as unknown[]).length - 1
                ? "AC"
                : "PY"
        return { id: `ai-cb-${i}`, label: rec.label.trim(), barValue, lineValue, scenario: sc }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    if (points.length < 2) return null
    const baseFc = current.formatConfig ?? defaultFormatConfig()
    const next: FinanceModelState = {
      ...current,
      activeChart: "combo",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle: "",
      formatConfig:
        typeof args.sourceNote === "string" && args.sourceNote.trim()
          ? { ...baseFc, sourceNote: args.sourceNote.trim() }
          : baseFc,
      combo: {
        barLabel: typeof args.barLabel === "string" && args.barLabel.trim() ? args.barLabel.trim() : "营业收入",
        lineLabel: typeof args.lineLabel === "string" && args.lineLabel.trim() ? args.lineLabel.trim() : "毛利率",
        lineUnit: args.lineUnit === "×" || args.lineUnit === "" ? args.lineUnit : "%",
        alignZero: true,
        points
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成双轴柱线财务组合图",
      replyText: summarizeFinanceModel(next, explanation || "**已完成双轴柱线组合图绘制（零点已自动对齐）：**"),
      traceSteps: [{ phase: "finance", summary: "提取柱/线双序列并按机构规范对齐零点绘图", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_stacked" && Array.isArray(args.seriesNames) && Array.isArray(args.rows)) {
    const seriesNames = args.seriesNames.map(String).filter(Boolean)
    const rows = args.rows
      .map((r, i) => {
        const rec = r as Record<string, unknown>
        if (typeof rec.label !== "string" || !Array.isArray(rec.values)) return null
        const values = rec.values.map(Number).map((v) => (Number.isFinite(v) ? Math.max(0, v) : 0))
        const sc: TrendScenario =
          rec.scenario === "PY" || rec.scenario === "AC" || rec.scenario === "PL" || rec.scenario === "FC" ? rec.scenario : "AC"
        return { id: `ai-st-${i}`, label: rec.label.trim(), values, scenario: sc }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    if (seriesNames.length === 0 || rows.length === 0) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "stacked",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle: "",
      stacked: { mode: args.mode === "percent" ? "percent" : "absolute", seriesNames, rows }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成多期堆叠结构柱状图",
      replyText: summarizeFinanceModel(next, explanation || "**已完成多期堆叠柱状图核算与绘图：**"),
      traceSteps: [{ phase: "finance", summary: "计算多期堆叠构成、顶合计与 CAGR", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_scatter" && Array.isArray(args.points)) {
    const points = args.points
      .map((p, i) => {
        const rec = p as Record<string, unknown>
        const x = Number(rec.x)
        const y = Number(rec.y)
        if (typeof rec.label !== "string" || !Number.isFinite(x) || !Number.isFinite(y)) return null
        return { id: `ai-sc-${i}`, label: rec.label.trim(), x, y, isTarget: Boolean(rec.isTarget) }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    if (points.length < 2) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "scatter",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle: "",
      scatter: {
        xLabel: typeof args.xLabel === "string" && args.xLabel.trim() ? args.xLabel.trim() : "ROE",
        yLabel: typeof args.yLabel === "string" && args.yLabel.trim() ? args.yLabel.trim() : "P/B",
        xUnit: typeof args.xUnit === "string" ? args.xUnit : "%",
        yUnit: typeof args.yUnit === "string" ? args.yUnit : "×",
        showRegression: true,
        points
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成同业估值散点四象限图",
      replyText: summarizeFinanceModel(next, explanation || "**已完成同业散点均值四象限与 OLS 回归拟合：**"),
      traceSteps: [{ phase: "finance", summary: "计算同业均值四象限与 OLS 回归线 R²", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_unified_report") {
    const revenue = Number(args.revenue)
    const cogs = Math.max(0, Number(args.cogs ?? 0))
    if (!Number.isFinite(revenue) || revenue <= 0) return null
    const rdExpense = Math.max(0, Number(args.rdExpense ?? 0))
    const salesExpense = Math.max(0, Number(args.salesExpense ?? 0))
    const adminExpense = Math.max(0, Number(args.adminExpense ?? 0))
    const interestExpense = Math.max(0, Number(args.interestExpense ?? 0))
    const taxExpense = Math.max(0, Number(args.taxExpense ?? 0))
    const totalAssets = Number.isFinite(Number(args.totalAssets)) && Number(args.totalAssets) > 0 ? Number(args.totalAssets) : Math.round(revenue * 1.35)
    const equity = Number.isFinite(Number(args.equity)) && Number(args.equity) > 0 ? Number(args.equity) : Math.round(totalAssets * 0.6)
    const opex = rdExpense + salesExpense + adminExpense
    const budgetRevenue = Number.isFinite(Number(args.budgetRevenue)) && Number(args.budgetRevenue) > 0 ? Number(args.budgetRevenue) : Math.round(revenue * 0.95)
    const budgetCogs = Number.isFinite(Number(args.budgetCogs)) && Number(args.budgetCogs) >= 0 ? Number(args.budgetCogs) : Math.round(cogs * 0.96)
    const budgetOpex = Number.isFinite(Number(args.budgetOpex)) && Number(args.budgetOpex) >= 0 ? Number(args.budgetOpex) : Math.round(opex * 0.98)

    const focusRaw = args.focusChart
    const activeChart: FinanceChartKind =
      focusRaw === "waterfall" || focusRaw === "dupont" || focusRaw === "sankey" || focusRaw === "variance"
        ? focusRaw
        : detectChartKind(fallbackPrompt) ?? "waterfall"

    const synced = syncModelFromUnifiedStatement(
      // 始终交由确定性内核生成 Action Title，杜绝大模型在标题中口算百分比产生幻觉
      { ...current, activeChart, theme, unit, aspectRatio, title, actionTitle: "", showActionTitle: true },
      { revenue, cogs, rdExpense, salesExpense, adminExpense, interestExpense, taxExpense, totalAssets, equity, budgetRevenue, budgetCogs, budgetOpex }
    )
    const linkedCharts: FinanceChartKind[] = ["waterfall", "dupont", "sankey", "variance"]
    return {
      handled: true,
      nextModel: synced,
      noticeSummary: "AI 已联动生成 4 张财报图表（利润桥/杜邦/桑基/偏差）",
      linkedCharts,
      replyText: summarizeFinanceModel(synced, explanation || "**已完成整段财报解析并同步生成 4 张联动图表：**", linkedCharts),
      traceSteps: [{ phase: "finance", summary: "提取统一财报科目并同步生成利润桥/杜邦/桑基/预算偏差 4 张图表", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_waterfall" && Array.isArray(args.items)) {
    const items: WaterfallItem[] = []
    for (let i = 0; i < args.items.length; i++) {
      const raw = args.items[i] as Record<string, unknown>
      if (!raw || typeof raw.label !== "string") continue
      const amount = Number(raw.amount ?? 0)
      const kind =
        raw.kind === "start" || raw.kind === "delta" || raw.kind === "subtotal" || raw.kind === "total"
          ? raw.kind
          : i === 0
            ? "start"
            : "delta"
      if (!Number.isFinite(amount)) continue
      items.push({ id: `ai-w-${i}`, label: raw.label.trim(), amount, kind })
    }
    if (items.length < 2) return null
    const next: FinanceModelState = { ...current, activeChart: "waterfall", theme, unit, aspectRatio, title, actionTitle, waterfall: items }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成利润桥瀑布图",
      replyText: summarizeFinanceModel(next, explanation || "已提取财报科目并生成利润桥瀑布图："),
      traceSteps: [{ phase: "finance", summary: "模型提取利润科目并由本地引擎精确核算毛利与净利", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_dupont") {
    const revenue = Number(args.revenue)
    const netIncome = Number(args.netIncome)
    const totalAssets = Number(args.totalAssets)
    const equity = Number(args.equity)
    if (![revenue, netIncome, totalAssets, equity].every(Number.isFinite) || equity <= 0 || totalAssets <= 0) {
      return null
    }
    const ebt = Number.isFinite(Number(args.ebt)) && Number(args.ebt) !== 0 ? Number(args.ebt) : netIncome / 0.8
    const ebit = Number.isFinite(Number(args.ebit)) && Number(args.ebit) !== 0 ? Number(args.ebit) : ebt
    const hasPrior =
      Number.isFinite(Number(args.priorRevenue)) &&
      Number.isFinite(Number(args.priorNetIncome)) &&
      Number.isFinite(Number(args.priorTotalAssets)) &&
      Number.isFinite(Number(args.priorEquity)) &&
      Number(args.priorEquity) > 0
    const next: FinanceModelState = {
      ...current,
      activeChart: "dupont",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      dupont: { revenue, ebit, ebt, netIncome, totalAssets, equity },
      ...(hasPrior
        ? {
            dupontCompare: true,
            dupontPriorLabel: typeof args.priorLabel === "string" && args.priorLabel.trim() ? args.priorLabel.trim() : "上期/对标",
            dupontPrior: {
              revenue: Number(args.priorRevenue),
              ebit: Number(args.priorNetIncome) / 0.8,
              ebt: Number(args.priorNetIncome) / 0.8,
              netIncome: Number(args.priorNetIncome),
              totalAssets: Number(args.priorTotalAssets),
              equity: Number(args.priorEquity)
            }
          }
        : {})
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: hasPrior ? "AI 已生成双期杜邦连环替代归因树" : "AI 已生成杜邦五因子 ROE 分解树",
      replyText: summarizeFinanceModel(next, explanation || "已完成杜邦五因子 ROE 精确拆解："),
      traceSteps: [{ phase: "finance", summary: "本地确定性内核精确计算五因子杜邦恒等式", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_breakeven") {
    const fixedCost = Number(args.fixedCost)
    const unitPrice = Number(args.unitPrice)
    const unitVariableCost = Number(args.unitVariableCost)
    const currentUnits = Number(args.currentUnits)
    if (![fixedCost, unitPrice, unitVariableCost, currentUnits].every(Number.isFinite)) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "breakeven",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      breakeven: { fixedCost, unitPrice, unitVariableCost, currentUnits }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成量本利盈亏平衡图",
      replyText: summarizeFinanceModel(next, explanation || "已完成量本利盈亏平衡与敏感度测算："),
      traceSteps: [{ phase: "finance", summary: "本地引擎精确计算盈亏平衡点与安全边际", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_dcf" && Array.isArray(args.cashFlows)) {
    const initialInvestment = Math.abs(Number(args.initialInvestment))
    const discountRatePct = Number(args.discountRatePct)
    const terminalGrowthPct = Number.isFinite(Number(args.terminalGrowthPct)) ? Math.max(0, Number(args.terminalGrowthPct)) : 0
    const cashFlows = args.cashFlows.map(Number).filter(Number.isFinite)
    if (!Number.isFinite(initialInvestment) || !Number.isFinite(discountRatePct) || cashFlows.length === 0) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "dcf",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      dcf: { initialInvestment, cashFlows, discountRatePct, terminalGrowthPct }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成 DCF 估值与 IRR 曲线",
      replyText: summarizeFinanceModel(next, explanation || "已完成现金流折现（DCF）与精确 IRR 求解："),
      traceSteps: [{ phase: "finance", summary: "本地引擎二分精确求解 IRR 与 NPV(r) 估值曲线", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_variance" && Array.isArray(args.rows)) {
    const rows = args.rows
      .map((r, i) => {
        const rec = r as Record<string, unknown>
        const budget = Number(rec.budget)
        const actual = Number(rec.actual)
        if (typeof rec.label !== "string" || !Number.isFinite(budget) || !Number.isFinite(actual)) return null
        const dir: "higher" | "lower" | undefined =
          rec.favorableDirection === "higher" || rec.favorableDirection === "lower" ? rec.favorableDirection : undefined
        return { id: `ai-v-${i}`, label: rec.label.trim(), budget, actual, favorableDirection: dir }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    if (rows.length === 0) return null
    const next: FinanceModelState = { ...current, activeChart: "variance", theme, unit, aspectRatio, title, actionTitle, variance: rows }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成 IBCS 双轨预算偏差图",
      replyText: summarizeFinanceModel(next, explanation || "已完成预算 vs 实际偏差核算与双轨绘图："),
      traceSteps: [{ phase: "finance", summary: "本地引擎核算各科目有利/不利绝对与相对偏差", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_sankey" && Array.isArray(args.sources) && Array.isArray(args.expenses)) {
    const sources = args.sources
      .map((s, i) => {
        const rec = s as Record<string, unknown>
        const amount = Number(rec.amount)
        if (typeof rec.label !== "string" || !Number.isFinite(amount) || amount <= 0) return null
        return { id: `ai-s-${i}`, label: rec.label.trim(), amount }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const expenses = args.expenses
      .map((e, i) => {
        const rec = e as Record<string, unknown>
        const amount = Number(rec.amount)
        if (typeof rec.label !== "string" || !Number.isFinite(amount) || amount <= 0) return null
        return { id: `ai-e-${i}`, label: rec.label.trim(), amount }
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
    const cogsAmount = Math.max(0, Number(args.cogsAmount ?? 0))
    if (sources.length === 0) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "sankey",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      sankey: {
        sources,
        cogsLabel: typeof args.cogsLabel === "string" && args.cogsLabel.trim() ? args.cogsLabel.trim() : "营业成本",
        cogsAmount,
        expenses
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成财务收支桑基图",
      replyText: summarizeFinanceModel(next, explanation || "已完成收支结构流向核算与桑基图布局："),
      traceSteps: [{ phase: "finance", summary: "本地引擎构建 4 列零重叠财务桑基图", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_football" && Array.isArray(args.rows)) {
    const rows: FootballFieldRow[] = args.rows
      .map((r, i) => {
        const rec = r as Record<string, unknown>
        const min = Number(rec.min)
        const max = Number(rec.max)
        if (typeof rec.label !== "string" || !Number.isFinite(min) || !Number.isFinite(max)) return null
        const median = Number.isFinite(Number(rec.median)) ? Number(rec.median) : (min + max) / 2
        const midLow = Number.isFinite(Number(rec.midLow)) ? Number(rec.midLow) : (min + median) / 2
        const midHigh = Number.isFinite(Number(rec.midHigh)) ? Number(rec.midHigh) : (median + max) / 2
        return { id: `ai-fb-${i}`, label: rec.label.trim(), min, midLow, median, midHigh, max }
      })
      .filter((x): x is FootballFieldRow => x !== null)
    if (rows.length === 0) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "football",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      football: {
        currentPrice: Number.isFinite(Number(args.currentPrice)) ? Number(args.currentPrice) : current.football.currentPrice,
        targetPrice: Number.isFinite(Number(args.targetPrice)) ? Number(args.targetPrice) : current.football.targetPrice,
        metricUnit: typeof args.metricUnit === "string" && args.metricUnit.trim() ? args.metricUnit.trim() : current.football.metricUnit,
        rows
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成多方法估值足球场图",
      replyText: summarizeFinanceModel(next, explanation || "已完成多方法估值交叉验证与足球场图绘制："),
      traceSteps: [{ phase: "finance", summary: "本地引擎汇总多法估值中枢与隐含涨跌幅", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_ebit_eps") {
    const debtInterest = Number(args.debtInterest)
    const debtShares = Number(args.debtShares)
    const equityInterest = Number(args.equityInterest)
    const equityShares = Number(args.equityShares)
    if (![debtInterest, debtShares, equityInterest, equityShares].every(Number.isFinite) || debtShares <= 0 || equityShares <= 0) {
      return null
    }
    const taxRatePct = Number.isFinite(Number(args.taxRatePct)) ? Number(args.taxRatePct) : 25
    const expectedEbit = Number.isFinite(Number(args.expectedEbit)) ? Number(args.expectedEbit) : Math.max(debtInterest, equityInterest) * 3.2
    const next: FinanceModelState = {
      ...current,
      activeChart: "ebit-eps",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      ebitEps: {
        taxRatePct,
        expectedEbit,
        debtPlan: {
          label: typeof args.debtLabel === "string" && args.debtLabel.trim() ? args.debtLabel.trim() : "债权融资方案",
          interest: debtInterest,
          preferredDividend: 0,
          shares: debtShares
        },
        equityPlan: {
          label: typeof args.equityLabel === "string" && args.equityLabel.trim() ? args.equityLabel.trim() : "股权融资方案",
          interest: equityInterest,
          preferredDividend: 0,
          shares: equityShares
        }
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成 EBIT–EPS 无差别点分析图",
      replyText: summarizeFinanceModel(next, explanation || "已完成资本结构无差别点 EBIT* 与 DFL 精确求解："),
      traceSteps: [{ phase: "finance", summary: "解析求解债股两方案无差别点 EBIT*、EPS* 与 DFL", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_options" && Array.isArray(args.legs)) {
    const spotPrice = Number(args.spotPrice)
    if (!Number.isFinite(spotPrice) || spotPrice <= 0) return null
    const legs: OptionLeg[] = args.legs
      .map((l, i) => {
        const rec = l as Record<string, unknown>
        const strike = Number(rec.strike)
        const premium = Number(rec.premium)
        if (!Number.isFinite(strike) || !Number.isFinite(premium) || strike <= 0) return null
        return {
          id: `ai-leg-${i}`,
          type: rec.type === "put" ? "put" : "call",
          side: rec.side === "short" ? "short" : "long",
          strike,
          premium: Math.max(0, premium),
          quantity: Number.isFinite(Number(rec.quantity)) && Number(rec.quantity) > 0 ? Number(rec.quantity) : 1
        } as OptionLeg
      })
      .filter((x): x is OptionLeg => x !== null)
    if (legs.length === 0) return null
    const next: FinanceModelState = {
      ...current,
      activeChart: "options",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      options: {
        spotPrice,
        riskFreePct: Number.isFinite(Number(args.riskFreePct)) ? Number(args.riskFreePct) : 3,
        volatilityPct: Number.isFinite(Number(args.volatilityPct)) ? Number(args.volatilityPct) : 28,
        daysToExpiry: Number.isFinite(Number(args.daysToExpiry)) ? Number(args.daysToExpiry) : 45,
        showBsmCurve: true,
        legs
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成期权策略与 BSM 希腊字母图",
      replyText: summarizeFinanceModel(next, explanation || "已完成期权策略到期损益与 Black-Scholes 希腊字母求解："),
      traceSteps: [{ phase: "finance", summary: "精确计算多腿期权平衡点、BSM 现值曲线与 Greeks", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_marimekko" && Array.isArray(args.columns)) {
    const columns: MarimekkoColumn[] = args.columns
      .map((c, ci) => {
        const rec = c as Record<string, unknown>
        if (typeof rec.label !== "string" || !Array.isArray(rec.segments)) return null
        const segments = rec.segments
          .map((s, si) => {
            const srec = s as Record<string, unknown>
            const amount = Number(srec.amount)
            if (typeof srec.label !== "string" || !Number.isFinite(amount) || amount <= 0) return null
            return { id: `ai-ms-${ci}-${si}`, label: srec.label.trim(), amount }
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
        if (segments.length === 0) return null
        return { id: `ai-mk-${ci}`, label: rec.label.trim(), segments }
      })
      .filter((x): x is MarimekkoColumn => x !== null)
    if (columns.length === 0) return null
    const next: FinanceModelState = { ...current, activeChart: "marimekko", theme, unit, aspectRatio, title, actionTitle, marimekko: { columns } }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: "AI 已生成 Marimekko 二维变宽结构图",
      replyText: summarizeFinanceModel(next, explanation || "已完成 Marimekko 变宽份额与内部构成核算："),
      traceSteps: [{ phase: "finance", summary: "构建面积守恒 Marimekko 二维变宽结构图", toolId: toolName }]
    }
  }

  if (toolName === "finance_set_trend") {
    const mode = args.mode === "bridge" ? "bridge" : "cagr"
    const points: TrendPoint[] = Array.isArray(args.points)
      ? args.points
          .map((p, i) => {
            const rec = p as Record<string, unknown>
            const value = Number(rec.value)
            if (typeof rec.label !== "string" || !Number.isFinite(value)) return null
            const sc: TrendScenario =
              rec.scenario === "PY" || rec.scenario === "AC" || rec.scenario === "PL" || rec.scenario === "FC"
                ? rec.scenario
                : "AC"
            return { id: `ai-tr-${i}`, label: rec.label.trim(), value, scenario: sc }
          })
          .filter((x): x is TrendPoint => x !== null)
      : current.trend.points
    const bridgeItems: WaterfallItem[] = Array.isArray(args.bridgeItems)
      ? args.bridgeItems
          .map((b, i): WaterfallItem | null => {
            const rec = b as Record<string, unknown>
            const amount = Number(rec.amount ?? 0)
            if (typeof rec.label !== "string" || !Number.isFinite(amount)) return null
            const kind: WaterfallItem["kind"] =
              rec.kind === "start" || rec.kind === "delta" || rec.kind === "total" ? rec.kind : i === 0 ? "start" : "delta"
            return { id: `ai-br-${i}`, label: rec.label.trim(), amount, kind }
          })
          .filter((x): x is WaterfallItem => x !== null)
      : current.trend.bridgeItems
    const next: FinanceModelState = {
      ...current,
      activeChart: "trend",
      theme,
      unit,
      aspectRatio,
      title,
      actionTitle,
      trend: {
        mode,
        metricLabel: typeof args.metricLabel === "string" && args.metricLabel.trim() ? args.metricLabel.trim() : current.trend.metricLabel,
        points: points.length >= 2 ? points : current.trend.points,
        bridgeItems: bridgeItems.length >= 2 ? bridgeItems : current.trend.bridgeItems
      }
    }
    return {
      handled: true,
      nextModel: next,
      noticeSummary: mode === "bridge" ? "AI 已生成利润偏差归因桥" : "AI 已生成多期情景 CAGR 趋势图",
      replyText: summarizeFinanceModel(next, explanation || (mode === "bridge" ? "已完成预算到实际利润偏差桥归因：" : "已完成多期情景趋势与 CAGR 测算：")),
      traceSteps: [{ phase: "finance", summary: mode === "bridge" ? "核算利润偏差桥归因项" : "精确求解多期复合年增长率 CAGR", toolId: toolName }]
    }
  }

  return null
}

function extractJsonToolCallFromText(text: string): { tool: string; input: Record<string, unknown> } | null {
  const blocks: string[] = []
  for (const m of text.matchAll(/```(?:json)?\s*([\s\S]*?)\s*```/gi)) {
    if (m[1]) blocks.push(m[1].trim())
  }
  const trimmed = text.trim()
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) blocks.push(trimmed)
  for (const block of blocks) {
    try {
      const parsed = JSON.parse(block) as Record<string, unknown>
      const tool = typeof parsed.tool === "string" ? parsed.tool : typeof parsed.name === "string" ? parsed.name : null
      const input = parsed.input ?? parsed.arguments
      if (tool && input && typeof input === "object" && !Array.isArray(input)) {
        return { tool, input: input as Record<string, unknown> }
      }
    } catch {
      // ignore
    }
  }
  return null
}

export async function runFinanceAgentTurn(
  prompt: string,
  current: FinanceModelState,
  deps: {
    runId: string
    history?: readonly AgentChatTurn[]
    resolveProvider: () => Promise<ProviderResolution>
    startModelRun: (req: ModelRunRequest) => Promise<ModelClientStart>
  }
): Promise<FinanceAgentOutcome> {
  // 1) 优先走本地确定性通道（0 延迟、离线精确）
  const local = tryLocalFinanceAgent(prompt, current)
  if (local) return local

  // 2) 复杂财报摘录或追问 → 调已配置模型 + 确定性财务工具
  const resolution = await deps.resolveProvider()
  if (!resolution.ok) {
    return {
      handled: true,
      replyText: [
        "当前未连接到在线大模型服务，暂无法直接解析自由文本财报。",
        "- **离线立即可用**：你可以直接输入参数算图（如「固定成本 1800，单价 15，单位变动成本 9，当前销量 450，画盈亏平衡图」、「初始投资 500，未来 5 年现金流 120, 155, 185, 210, 230，折现率 10%，算 IRR 和 NPV」、「画一个牛市看涨价差期权策略」），或说「切到估值足球场 / EBIT-EPS / Marimekko / 多期 CAGR / 开启三表联动」；",
        "- 若希望 AI 自动解析整段财报公告并一问多图联动，请在左侧 **「设置 → 模型服务」** 启用一个模型。"
      ].join("\n"),
      traceSteps: [{ phase: "finance", summary: "未配置模型服务，返回离线财务用法指引" }]
    }
  }

  const snapshot = buildFinanceSnapshotForModel(current)
  const useNativeTools = resolution.provider.capabilities.tools === "verified"
  const messages: ModelChatMessage[] = buildMultiTurnMessages(
    [
      "你是 MathCanvas 的专业财务可视化、投行估值与公司金融分析助手。",
      "当前画布财务模型精确快照（由本地确定性财务内核实时计算，100% 准确）：",
      snapshot,
      "规则：",
      useNativeTools
        ? "1. 只要用户同时给出损益科目（营收/成本/费用/利润）与资产负债科目（总资产/净资产/权益）或同时要求利润桥与杜邦分析/ROE，**必须优先调用 `finance_set_unified_report`**（一次联动同步更新利润桥、杜邦树、桑基图与预算偏差 4 张图，禁止只调用单一的 `finance_set_waterfall`）。其余场景：多期营收与毛利率/增速优先 `finance_set_combo`；多期业务构成 `finance_set_stacked`；同业估值对标 `finance_set_scatter`；单一专业图调用对应确定性工具（finance_set_waterfall / finance_set_dupont / finance_set_breakeven / finance_set_dcf / finance_set_variance / finance_set_sankey / finance_set_football / finance_set_ebit_eps / finance_set_options / finance_set_marimekko / finance_set_trend），不要自己心算 IRR/NPV/ROE/Greeks。"
        : '1. 当用户需要绘图或更新模型时，请输出一个 ```json 代码块，格式为 `{"tool":"finance_set_combo","input":{...}}`。',
      "2. 当用户只是询问指标含义、基于当前数据进行解读或问答时，直接基于上面的精确快照用专业清晰的中文回答，不要调用修改工具。"
    ].join("\n"),
    deps.history,
    prompt
  )

  const result = await deps.startModelRun({
    runId: deps.runId,
    profileId: resolution.provider.id,
    profileRevision: resolution.provider.revision,
    messages,
    ...(useNativeTools ? { tools: [...FINANCE_TOOL_SCHEMAS], toolChoice: "auto" as const } : {}),
    stream: false
  })

  if (!result.ok) {
    return {
      handled: true,
      replyText: `模型服务暂时不可用（${result.message}）。你仍可直接输入结构化参数（如盈亏平衡、现金流序列或期权策略）或粘贴 CSV 离线生成图表。`,
      traceSteps: [{ phase: "failed", summary: `模型调用失败：${result.message}` }]
    }
  }

  let textReply = ""
  let workingModel = current
  const appliedOutcomes: FinanceAgentOutcome[] = []
  for (const ev of result.events) {
    if (ev.kind === "tool_call") {
      const outcome = executeFinanceToolCall(ev.toolId, ev.input, workingModel, prompt)
      if (outcome) {
        if (outcome.nextModel) workingModel = outcome.nextModel
        appliedOutcomes.push(outcome)
      }
    } else if (ev.kind === "delta") {
      textReply += ev.text
    }
  }

  if (appliedOutcomes.length === 1) {
    return appliedOutcomes[0]!
  }
  if (appliedOutcomes.length > 1) {
    const firstActive = appliedOutcomes[0]!.nextModel?.activeChart ?? workingModel.activeChart
    const mergedModel: FinanceModelState = { ...workingModel, activeChart: firstActive }
    const linkedCharts = Array.from(
      new Set(
        appliedOutcomes.flatMap((o) =>
          o.linkedCharts?.length ? o.linkedCharts : o.nextModel ? [o.nextModel.activeChart] : []
        )
      )
    )
    return {
      handled: true,
      nextModel: mergedModel,
      linkedCharts,
      noticeSummary: appliedOutcomes.map((o) => o.noticeSummary).filter(Boolean).join(" · "),
      replyText: appliedOutcomes.map((o) => o.replyText).join("\n\n---\n\n"),
      traceSteps: appliedOutcomes.flatMap((o) => o.traceSteps)
    }
  }

  const parsedJson = extractJsonToolCallFromText(textReply)
  if (parsedJson) {
    const outcome = executeFinanceToolCall(parsedJson.tool, parsedJson.input, current, prompt)
    if (outcome) return outcome
  }

  return {
    handled: true,
    replyText: textReply.trim() || "已读取当前财务模型数据，请问你希望查看哪项指标或生成哪种财务图表？",
    traceSteps: [{ phase: "finance", summary: "基于财务快照完成模型解读回答" }]
  }
}
