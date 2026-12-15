/**
 * 全平台四大板块（高等数学 3D 曲面/二重积分/极坐标/PDE/CLT + 数字电路 + 量化金融）真机实测跑道：
 * 经桌面端安全借用已保存 DeepSeek 模型逐题验证跨区路由、原生工具闭环、数值核验与画布数据结构正确性。
 */
import type { Workspace } from "@draw/dsl"
import { analyzePolarCurve2D, analyzeSurface3D, type HigherMathRouteAction } from "@draw/geometry-kernel"

import { routeAgentDomain, type AgentDomain } from "../agentDomainRouter"
import { resolveActiveProvider } from "../modelPlanner"
import { runCalculusAgentTurn } from "../../calculus/calculusAgentEngine"
import { analyzeCircuitGraph, CIRCUIT_TEMPLATES, type CircuitGraph } from "../../digital/circuitGraph"
import { runDigitalAgentTurn } from "../../digital/digitalAgentEngine"
import { runFinanceAgentTurn } from "../../finance/financeAgentEngine"
import { computeOptionStrategy } from "../../finance/financeAdvancedEngine"
import { computeDupont, computeWaterfall, type FinanceModelState } from "../../finance/financeEngine"
import { useFinanceStore } from "../../financeStore"
import { invokeDesktop } from "../../services/desktopRuntime"
import { startModelRun, type ModelRunRequest } from "../../services/modelClient"

interface AllDomainCaseSpec {
  id: string
  category: string
  startWorkspace: Workspace
  expectedDomain: AgentDomain
  prompt: string
  expectedAnswerChecks: Array<{ label: string; pattern: RegExp }>
  verifyCalculusRoute?: (route: HigherMathRouteAction | undefined) => { ok: boolean; detail: string }
  verifyDigitalGraph?: (graph: CircuitGraph | undefined) => { ok: boolean; detail: string }
  verifyFinanceModel?: (model: FinanceModelState | undefined) => { ok: boolean; detail: string }
}

const ALL_DOMAINS_CASES: readonly AllDomainCaseSpec[] = [
  {
    id: "CALC-SADDLE-01",
    category: "高等数学：马鞍面 3D 曲面与鞍点判别（从立体几何跨区直达）",
    startWorkspace: "geometry3d",
    expectedDomain: "calculus",
    prompt: "画一个马鞍面，并解释为什么原点 (0, 0, 0) 是鞍点而不是极值点。",
    expectedAnswerChecks: [
      { label: "包含鞍点判别 / AC-B^2 < 0", pattern: /鞍点/ },
      { label: "包含标准式 x^2 - y^2", pattern: /x(?:\^2|²)\s*[-−]\s*y(?:\^2|²)/ }
    ],
    verifyCalculusRoute: (route) => {
      if (!route || route.module !== "surface3d") {
        return { ok: false, detail: `期望 surface3d，实际=${route?.module ?? "none"}` }
      }
      const analysis = analyzeSurface3D(route.expression, route.bounds ?? { xMin: -2.5, xMax: 2.5, yMin: -2.5, yMax: 2.5 }, { gridSize: 36 })
      let finitePts = 0
      for (let i = 0; i < analysis.zGrid.length; i += 1) {
        if (Number.isFinite(analysis.zGrid[i]!)) finitePts += 1
      }
      const saddle = analysis.stationaryPoints.find((p) => p.kind === "saddle")
      const ok = finitePts > 1000 && saddle !== undefined && Math.abs(saddle.x) < 1e-2 && Math.abs(saddle.y) < 1e-2
      return {
        ok,
        detail: `expr=${route.expression}, meshPts=${finitePts}, saddle=${saddle ? `(${saddle.x.toFixed(3)},${saddle.y.toFixed(3)},${saddle.z.toFixed(3)}), Δ=${saddle.discriminant.toFixed(2)}` : "none"}`
      }
    }
  },
  {
    id: "CALC-SADDLE-02",
    category: "高等数学：双曲抛物面 LaTeX 表达 + 切平面与方向导数",
    startWorkspace: "conics",
    expectedDomain: "calculus",
    prompt: "画双曲抛物面 $z = x^2 - y^2$，求在点 (1, 1) 处的切平面方程并解释方向导数含义。",
    expectedAnswerChecks: [
      { label: "切平面方程 2x - 2y", pattern: /2\s*\*?\s*x\s*[-−]\s*2\s*\*?\s*y/ },
      { label: "包含方向导数/梯度解释", pattern: /方向导数|梯度/ }
    ],
    verifyCalculusRoute: (route) => {
      if (!route || route.module !== "surface3d") {
        return { ok: false, detail: `期望 surface3d，实际=${route?.module ?? "none"}` }
      }
      const analysis = analyzeSurface3D(route.expression, route.bounds ?? { xMin: -2.5, xMax: 2.5, yMin: -2.5, yMax: 2.5 }, { gridSize: 32 })
      const ok = analysis.zGrid.length > 900 && route.tangentPoint !== undefined && Math.abs(route.tangentPoint[0] - 1) < 1e-3 && Math.abs(route.tangentPoint[1] - 1) < 1e-3
      return {
        ok,
        detail: `expr=${route.expression}, tangentPoint=${JSON.stringify(route.tangentPoint ?? null)}`
      }
    }
  },
  {
    id: "CALC-PARABOLOID-03",
    category: "高等数学：椭圆抛物面（防「椭圆」词误抢入几何）",
    startWorkspace: "conics",
    expectedDomain: "calculus",
    prompt: "画一个椭圆抛物面 z = x^2 + y^2，并解释为什么原点是局部极小值点。",
    expectedAnswerChecks: [
      { label: "极小值点判别", pattern: /极小值/ }
    ],
    verifyCalculusRoute: (route) => {
      if (!route || route.module !== "surface3d") {
        return { ok: false, detail: `期望 surface3d，实际=${route?.module ?? "none"}` }
      }
      const analysis = analyzeSurface3D(route.expression, route.bounds ?? { xMin: -2.5, xMax: 2.5, yMin: -2.5, yMax: 2.5 }, { gridSize: 32 })
      const minPt = analysis.stationaryPoints.find((p) => p.kind === "local_min")
      return {
        ok: minPt !== undefined && Math.abs(minPt.x) < 1e-2 && Math.abs(minPt.y) < 1e-2,
        detail: `expr=${route.expression}, minPt=${minPt ? `(${minPt.x.toFixed(3)},${minPt.y.toFixed(3)}) Δ=${minPt.discriminant.toFixed(2)}` : "none"}`
      }
    }
  },
  {
    id: "CALC-MONKEY-04",
    category: "高等数学：猴鞍面 3D 曲面（退化高阶鞍点）",
    startWorkspace: "geometry3d",
    expectedDomain: "calculus",
    prompt: "画猴鞍面 z = x^3 - 3*x*y^2，并解释它与普通马鞍面的区别。",
    expectedAnswerChecks: [
      { label: "解释猴鞍面与马鞍面区别", pattern: /猴鞍|三个|退化|Hessian|二阶/ }
    ],
    verifyCalculusRoute: (route) => {
      if (!route || route.module !== "surface3d") {
        return { ok: false, detail: `期望 surface3d，实际=${route?.module ?? "none"}` }
      }
      const analysis = analyzeSurface3D(route.expression, route.bounds ?? { xMin: -2.2, xMax: 2.2, yMin: -2.2, yMax: 2.2 }, { gridSize: 32 })
      let finite = 0
      for (let i = 0; i < analysis.zGrid.length; i += 1) if (Number.isFinite(analysis.zGrid[i]!)) finite += 1
      return { ok: finite > 900, detail: `expr=${route.expression}, meshPts=${finite}` }
    }
  },
  {
    id: "CALC-DOUBLEINT-05",
    category: "高等数学：二重积分极坐标（新补齐工具闭环）",
    startWorkspace: "conics",
    expectedDomain: "calculus",
    prompt: "用极坐标计算圆域 x^2 + y^2 <= 4 上二重积分 ∬ (x^2 + y^2) dxdy，并解释雅可比因子 r 的几何意义。",
    expectedAnswerChecks: [
      { label: "积分结果 8π 或 25.1327", pattern: /8\s*(?:π|\\pi)|25\.132/ },
      { label: "雅可比因子解释", pattern: /雅可比|面积微元|r\s*dr/ }
    ],
    verifyCalculusRoute: (route) => ({
      ok: route?.module === "doubleIntegral",
      detail: route ? `module=${route.module}, summary=${route.summary}` : "no route"
    })
  },
  {
    id: "CALC-POLAR-06",
    category: "高等数学：极坐标心脏线（新增 parametricPolar 工具）",
    startWorkspace: "conics",
    expectedDomain: "calculus",
    prompt: "画极坐标心脏线 r(theta) = 1 + cos(theta)，并解释它在极轴上的对称性与封闭面积。",
    expectedAnswerChecks: [
      { label: "面积 3π/2 或 4.712", pattern: /3\s*(?:π|\\pi)\s*\/\s*2|1\.5\s*(?:π|\\pi)|4\.712/ }
    ],
    verifyCalculusRoute: (route) => {
      if (!route || route.module !== "parametricPolar" || route.subMode !== "polar") {
        return { ok: false, detail: `期望 parametricPolar(polar)，实际=${route?.module ?? "none"}` }
      }
      const res = analyzePolarCurve2D(route.rExpr ?? "1 + cos(theta)", [0, Math.PI * 2], 0)
      return {
        ok: res.points.length > 50 && Math.abs(res.sectorArea - 1.5 * Math.PI) < 0.05,
        detail: `rExpr=${route.rExpr}, points=${res.points.length}, area=${res.sectorArea.toFixed(4)}`
      }
    }
  },
  {
    id: "CALC-PDE-07",
    category: "高等数学：二维热传导 PDE 模拟（新增 pde 工具）",
    startWorkspace: "conics",
    expectedDomain: "calculus",
    prompt: "启动二维热传导偏微分方程模拟，并解释热斑如何随时间扩散趋于平衡。",
    expectedAnswerChecks: [
      { label: "热传导/扩散解释", pattern: /热传导|扩散|平衡|拉普拉斯/ }
    ],
    verifyCalculusRoute: (route) => ({
      ok: route?.module === "pde" && route.kind === "heat2d",
      detail: route ? `module=${route.module}, summary=${route.summary}` : "no route"
    })
  },
  {
    id: "CALC-CLT-08",
    category: "高等数学：中心极限定理 CLT 模拟（新增 clt 工具）",
    startWorkspace: "conics",
    expectedDomain: "calculus",
    prompt: "用中心极限定理模拟 n = 20 的指数分布样本均值抽样，并解释为什么分布会逼近正态分布。",
    expectedAnswerChecks: [
      { label: "正态逼近解释", pattern: /正态/ }
    ],
    verifyCalculusRoute: (route) => ({
      ok: route?.module === "probability" && route.subMode === "clt",
      detail: route ? `module=${route.module}, summary=${route.summary}` : "no route"
    })
  },
  {
    id: "DIG-MAJ3-09",
    category: "数字电路：三人多数表决器全与非门实现与冒险分析",
    startWorkspace: "conics",
    expectedDomain: "digital",
    prompt: "用数字电路设计一个三人多数表决器（A、B、C 至少两人赞成时输出 Y=1），请用全与非门实现并解释最简与或式及是否存在静态竞争冒险。",
    expectedAnswerChecks: [
      { label: "包含最简与或式 AB+AC+BC（不限项序）", pattern: /(?=[\s\S]*\bAB\b)(?=[\s\S]*\bAC\b)(?=[\s\S]*\bBC\b)/i },
      { label: "包含静态冒险结论", pattern: /静态.*冒险|无静态\s*1\s*冒险|竞争冒险/ }
    ],
    verifyDigitalGraph: (graph) => {
      if (!graph) return { ok: false, detail: "未生成 CircuitGraph" }
      const analysis = analyzeCircuitGraph(graph)
      const out = analysis.outputAnalyses[0]
      if (!out || out.column.length !== 8) {
        return { ok: false, detail: `输入数/真值表长度异常：inputs=${analysis.inputLabels.length}, col=${out?.column.length ?? 0}` }
      }
      const expected = [0, 0, 0, 1, 0, 1, 1, 1]
      const matches = expected.every((v, idx) => out.column[idx] === v)
      return {
        ok: matches && !analysis.hasCycle,
        detail: `inputs=[${analysis.inputLabels.join(",")}], sop=${out.sopDisplay}, col=[${out.column.join("")}], cycle=${analysis.hasCycle}`
      }
    }
  },
  {
    id: "DIG-DIV3-10",
    category: "数字电路：4 变量非零被 3 整除检测器（复杂真值表综合）",
    startWorkspace: "digital",
    expectedDomain: "digital",
    prompt: "设计一个四输入逻辑电路（输入 A、B、C、D 组成 4 位二进制数 ABCD）：当十进制值能被 3 整除且不为 0（即 3、6、9、12、15）时输出 Y=1，请综合电路并说明卡诺图化简结果。",
    expectedAnswerChecks: [
      { label: "包含化简/最小项说明", pattern: /m\s*\(|最小项|卡诺图|最简/ }
    ],
    verifyDigitalGraph: (graph) => {
      if (!graph) return { ok: false, detail: "未生成 CircuitGraph" }
      const analysis = analyzeCircuitGraph(graph)
      const out = analysis.outputAnalyses[0]
      if (!out || out.column.length !== 16) {
        return { ok: false, detail: `期望 4 输入(16 行)，实际 inputs=${analysis.inputLabels.length}, col=${out?.column.length ?? 0}` }
      }
      const expected = Array.from({ length: 16 }, (_, i) => (i > 0 && i % 3 === 0 ? 1 : 0))
      const matches = expected.every((v, idx) => out.column[idx] === v)
      return {
        ok: matches && !analysis.hasCycle,
        detail: `inputs=[${analysis.inputLabels.join(",")}], sop=${out.sopDisplay}, col=[${out.column.join("")}]`
      }
    }
  },
  {
    id: "FIN-OPT-11",
    category: "量化金融：买入跨式期权策略 BSM 定价与希腊字母",
    startWorkspace: "conics",
    expectedDomain: "finance",
    prompt: "构建标的现价 100、执行价 100、波动率 25%、无风险利率 3%、期限 0.5 年的买入跨式期权策略，并解释 Delta 中性与 Vega/Theta 权衡。",
    expectedAnswerChecks: [
      { label: "包含 Delta / Vega / Theta 解释", pattern: /Delta[\s\S]{0,120}(?:Vega|Theta)|跨式/i }
    ],
    verifyFinanceModel: (model) => {
      if (!model || model.activeChart !== "options") {
        return { ok: false, detail: `期望 activeChart=options，实际=${model?.activeChart ?? "none"}` }
      }
      const res = computeOptionStrategy(model.options)
      const ok = model.options.legs.length >= 2 && Number.isFinite(res.netPremiumCost) && Number.isFinite(res.greeks.delta)
      return {
        ok,
        detail: `spotPrice=${model.options.spotPrice}, legs=${model.options.legs.length}, netPremiumCost=${res.netPremiumCost.toFixed(2)}, delta=${res.greeks.delta.toFixed(3)}, vega=${res.greeks.vega.toFixed(2)}`
      }
    }
  },
  {
    id: "FIN-UNIFIED-12",
    category: "量化金融：利润桥 + 杜邦分析一问多图联动与 ROE 核算",
    startWorkspace: "conics",
    expectedDomain: "finance",
    prompt: "某公司本年营收 1200 万、营业成本 660 万、研发与销售费用 240 万、利息与税费 90 万、总资产 1500 万、净资产 800 万，请生成财务利润桥与杜邦分析联动图并解读 ROE 驱动因素。",
    expectedAnswerChecks: [
      { label: "净利润 210 或 ROE 26.25%", pattern: /210|26\.25/ }
    ],
    verifyFinanceModel: (model) => {
      if (!model) return { ok: false, detail: "未生成 FinanceModelState" }
      const wf = computeWaterfall(model.waterfall)
      const dp = computeDupont(model.dupont)
      const netOk = Math.abs(wf.finalValue - 210) < 5 && Math.abs(model.dupont.netIncome - 210) < 5
      const roeOk = Math.abs(dp.roe * 100 - 26.25) < 0.5
      return {
        ok: netOk && roeOk,
        detail: `activeChart=${model.activeChart}, wfFinal=${wf.finalValue.toFixed(1)}, dupontNet=${model.dupont.netIncome}, roe=${(dp.roe * 100).toFixed(2)}%`
      }
    }
  }
]

export async function runAllDomainsDsLiveEval(target: string): Promise<Record<string, unknown>> {
  const startedAt = new Date().toISOString()
  const resolution = await resolveActiveProvider()
  if (!resolution.ok) {
    return {
      mode: "all-domains-ds-live",
      startedAt,
      reportTarget: target,
      providerResolution: { ok: false, code: resolution.code, detail: resolution.detail },
      cases: []
    }
  }

  let totalProviderCalls = 0
  const caseResults: Array<Record<string, unknown>> = []

  for (const spec of ALL_DOMAINS_CASES) {
    const caseStart = Date.now()
    const runId = `all-dom-${spec.id}-${Date.now().toString(36)}`
    const routedDomain = routeAgentDomain(spec.prompt, spec.startWorkspace)
    const routingOk = routedDomain === spec.expectedDomain

    let providerCalls = 0
    const trackedStartModelRun = async (req: ModelRunRequest) => {
      providerCalls += 1
      totalProviderCalls += 1
      return startModelRun(req, { invoke: invokeDesktop })
    }

    let replyText = ""
    let runError: string | null = null
    let domainCheck: { ok: boolean; detail: string } = { ok: false, detail: "未执行域验证" }
    let traceSteps: Array<{ phase: string; summary: string; toolId?: string }> = []

    try {
      if (routedDomain === "calculus") {
        const outcome = await runCalculusAgentTurn(spec.prompt, null, {
          runId,
          resolveProvider: async () => resolution,
          startModelRun: trackedStartModelRun
        })
        replyText = outcome.replyText
        traceSteps = outcome.traceSteps
        domainCheck = spec.verifyCalculusRoute ? spec.verifyCalculusRoute(outcome.nextRoute) : { ok: outcome.handled, detail: "handled" }
      } else if (routedDomain === "digital") {
        const initialGraph = CIRCUIT_TEMPLATES[0]!.build()
        const outcome = await runDigitalAgentTurn(
          spec.prompt,
          { graph: initialGraph, symbolStandard: "ansi" },
          {
            runId,
            resolveProvider: async () => resolution,
            startModelRun: trackedStartModelRun
          }
        )
        replyText = outcome.replyText
        traceSteps = outcome.traceSteps
        domainCheck = spec.verifyDigitalGraph ? spec.verifyDigitalGraph(outcome.nextGraph) : { ok: outcome.handled, detail: "handled" }
      } else if (routedDomain === "finance") {
        const initialModel = structuredClone(useFinanceStore.getState().model)
        const outcome = await runFinanceAgentTurn(spec.prompt, initialModel, {
          runId,
          resolveProvider: async () => resolution,
          startModelRun: trackedStartModelRun
        })
        replyText = outcome.replyText
        traceSteps = outcome.traceSteps
        domainCheck = spec.verifyFinanceModel ? spec.verifyFinanceModel(outcome.nextModel) : { ok: outcome.handled, detail: "handled" }
      } else {
        domainCheck = { ok: false, detail: `被误路由至 ${routedDomain}` }
      }
    } catch (err) {
      runError = err instanceof Error ? err.message : String(err)
    }

    const matchedAnswers: string[] = []
    const missingAnswers: string[] = []
    for (const chk of spec.expectedAnswerChecks) {
      if (chk.pattern.test(replyText)) matchedAnswers.push(chk.label)
      else missingAnswers.push(chk.label)
    }
    const answerOk = missingAnswers.length === 0 && replyText.trim().length > 0
    const passedAll = routingOk && domainCheck.ok && answerOk && runError === null

    caseResults.push({
      id: spec.id,
      category: spec.category,
      startWorkspace: spec.startWorkspace,
      expectedDomain: spec.expectedDomain,
      routedDomain,
      routingOk,
      domainCheckOk: domainCheck.ok,
      domainCheckDetail: domainCheck.detail,
      answerOk,
      passedAll,
      providerCalls,
      traceSteps,
      matchedAnswers,
      missingAnswers,
      replySnippet: replyText.slice(0, 600),
      ...(runError ? { runError } : {}),
      latencyMs: Date.now() - caseStart
    })
  }

  const passedCount = caseResults.filter((c) => c.passedAll === true).length
  const calcCases = caseResults.filter((c) => c.expectedDomain === "calculus")
  const digCases = caseResults.filter((c) => c.expectedDomain === "digital")
  const finCases = caseResults.filter((c) => c.expectedDomain === "finance")

  return {
    mode: "all-domains-ds-live",
    startedAt,
    completedAt: new Date().toISOString(),
    reportTarget: target,
    providerResolution: {
      ok: true,
      id: resolution.provider.id,
      modelId: resolution.provider.modelId,
      dialect: resolution.provider.dialect,
      capabilities: resolution.provider.capabilities
    },
    summary: {
      totalCases: ALL_DOMAINS_CASES.length,
      passedAllCases: passedCount,
      passRate: `${passedCount}/${ALL_DOMAINS_CASES.length}`,
      calculusPassRate: `${calcCases.filter((c) => c.passedAll === true).length}/${calcCases.length}`,
      digitalPassRate: `${digCases.filter((c) => c.passedAll === true).length}/${digCases.length}`,
      financePassRate: `${finCases.filter((c) => c.passedAll === true).length}/${finCases.length}`,
      totalProviderCalls
    },
    cases: caseResults
  }
}
