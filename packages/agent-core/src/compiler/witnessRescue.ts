import { type PlanEnvelope } from "../contracts"
import { parseObligationWithLegacy } from "../obligationIR"
import { materialiseFoldHinges } from "../solver/foldHinges"
import { buildFigureIntent } from "../figureIntent"
import { materialisedHostAction, planFigureMaterialisation } from "../figureMaterialisation"
import { searchWitness, specForPrompt } from "../solver/witnessSearch"
import { type PolyhedronWitness } from "../solver/solverContracts"
import {
  planHasFreeCoordinates,
  type PlanCompileContext,
  type PlanCompileResult,
  type CompileOnceOutcome,
  isRecord
} from "./planCompilerTypes"
import { compileOnce } from "./compileOnce"
import {
  witnessSearchInput,
  withWitnessCoordinates,
  cutFoldedCorner,
  moveFoldedPointReferencesAfterFold,
  adoptWitnessCoordinatesInFold,
  witnessAssumptions
} from "./witnessCoordinates"
import { rescueWithSynthesisedFold, rescueWithSolvedFoldAngle } from "./foldRescues"

/**
 * **离线见证搜索**：题面 → IR → 图形族 → 有界搜索。**不需要模型给的任何坐标。**
 *
 * ## 为什么它必须存在（以及我此前为什么以为它不存在）
 *
 * 第 36 轮我把 N4 的"求解率"记成"**要先回答离线时喂什么给见证层**，属口径决定" —— 理由是
 * "见证搜索只在救援路径里触发，它要先有一份模型给的计划失败才有东西可救"。**那个理由错了**：
 * 救援路径传进去的只有两样东西 —— `first.obligations.ir`（**解析结果**）与
 * `witnessShapeFor(context.prompt)`（**从题面推出来的图形族**）。**两样都不来自模型。**
 * 所以离线跑见证搜索从来就不缺输入，缺的只是"有人把它包成一个入口"。
 *
 * 与第 46 / 47 轮同源：**先问"是不是已经有别的机制在做"，再下"缺能力"的结论。**
 *
 * 返回的 `status` 与 benchmark 见证层的词表**逐字对应**（`verified_instance` /
 * `unverified_instance` / `no_witness`），所以那一层不需要任何新判断。
 */
export function searchWitnessForPrompt(prompt: string, options: { spatialPointConditions?: boolean } = {}): ReturnType<typeof searchWitness> {
  /**
   * **解析入口与救援路径共用同一个函数**（`parseObligationWithLegacy`），只是开关由调用方给。
   *
   * 早先这里写的是 `parseObligationIR(prompt)` —— 那等价于"永远不带 `spatialPointConditions`"，
   * 于是**离线入口与救援路径看到的题设不是同一份**：救援路径在 V0a 开关打开时会认出原话里
   * 写死的坐标（`planCompiler` 上方那句 `spatialPointConditions: context.diagramWitnessSearch`），
   * 而离线入口认不出。同一道题两条路给出不同结论，正是本仓"同一个判断不许写两遍"要挡的事。
   *
   * 缺省仍然是 `false`：`bench:agent` 的见证层读数是在"开关全关"下取的，改了缺省会让那批历史
   * 读数不可比。要坐标判据的调用方（V0a 的本地规划器）显式传 `true`。
   */
  const parsed = parseObligationWithLegacy(prompt, { spatialPointConditions: options.spatialPointConditions === true })
  return searchWitness(witnessSearchInput(parsed.ir, prompt))
}
export function rescuedByWitnessSearch(context: PlanCompileContext, first: CompileOnceOutcome): WitnessRescue {
  const report = first.result.diagramVerification
  /** 模型自己的坐标已经过核验 ⇒ 连搜索都不调用（"只救不抢"），也**没有任何来源要标注**。 */
  if (report === undefined || report.status === "passed") return { status: "not-needed" }
  if (first.plan === null || first.obligations === null || context.prompt === undefined) {
    return { status: "declined", reason: "这一轮没有拿到可用的题面或计划，无法按题面条件构造坐标。" }
  }

  /**
   * **搜索只看这份平面图形能核验的那几条题设**（2026-10-17）。
   *
   * 这道题的题面里还有 `AE=2/5 AD`（E/F）与 `PC=4√3`（P）—— 平面图形候选里**没有** E/F/P，
   * 拿全量题设去搜，候选永远因为“点名缺失”落成 `unverified_instance`，于是一条都救不回来。
   * 折片那几条由后续的 `rescueWithSolvedFoldAngle` 在**补齐 E/F、解出折角之后**用同一份
   * 全量题设核验；这里只负责把 A–D 构造对。
   */
  const hostNames = (() => {
    const host = first.plan.actions.find((action) => action.actionId === "solid.create_face" || action.actionId === "solid.create_polyhedron")
    const inputs = host?.inputs as { vertexNames?: unknown } | undefined
    if (!Array.isArray(inputs?.vertexNames) || !inputs.vertexNames.every((name) => typeof name === "string")) return null
    return new Set(inputs.vertexNames as string[])
  })()
  const searchIr = hostNames === null
    ? first.obligations.ir
    : {
        ...first.obligations.ir,
        obligations: first.obligations.ir.obligations.filter((obligation) => obligation.targets.every((name) => hostNames.has(name)))
      }
  const found = searchWitness(witnessSearchInput(searchIr, context.prompt))

  if (found.status !== "verified_instance") {
    const why = found.status === "no_witness" ? found.failures : found.reasons
    return { status: "declined", reason: `没能按题面条件构造出坐标（${found.status}）：${(why[0] ?? "").slice(0, 300)}` }
  }

  const cleanedPlan = materialiseFoldHinges(first.plan)
  let candidatePlan = withWitnessCoordinates(cleanedPlan, found.candidate)
  /**
   * **宿主缺席时补一个**（Task 7，2026-10-12）。
   *
   * 现场：题面点了 `B`、`C`、`D`，而模型交的计划**根本没有声明那个平面四边形**
   *（图上只有 `A`、`E`、`F`、`P`）。`withWitnessCoordinates` 要求**恰好一笔宿主动作在场**
   * 才谈得上替换坐标 —— 于是内核把坐标造出来了也**落不了盘**。
   *
   * 三条纪律（判据全在 `figureMaterialisation.ts` 那一层，这里只负责接线）：
   * - 只有**上一句失败之后**才试（成功时一个字都不动，"只救不抢"）；
   * - 形状从句认不出、或认出来的**不是平面图形** ⇒ 不补（不猜拓扑）；
   * - 补出来的那一笔**坐标取内核构造的那一份**，本处一个数字都不算。
   */
  if (candidatePlan === null) {
    const withHost = synthesisedHostPlan(cleanedPlan, context.prompt, first.obligations.ir, found.candidate)
    if (withHost !== null) candidatePlan = withWitnessCoordinates(withHost, found.candidate)
  }
  if (candidatePlan === null) {
    return { status: "declined", reason: "构造出了坐标，但这份计划里没有能承接它的那一笔动作（既不是唯一的多面体，也不是唯一的平面片，或顶点个数 / 点名对不上）。" }
  }

  /**
   * **两块拼图在这里接上**（2026-10-17）：见证搜索给的是四边形的坐标，折片的坐标与折角
   * 还是模型手写的那一份。先把坐标接进折片，再让**现有的**折角反求按题面距离解一次。
   * 没有这一步，"正确的四边形 + 正确的折角"永远不会同时成立，救援每次都在第二遍核验失败。
   */
  const prepared = moveFoldedPointReferencesAfterFold(cutFoldedCorner(adoptWitnessCoordinatesInFold(candidatePlan, found.candidate, context)))
  const preparedFirst: CompileOnceOutcome = { ...first, plan: prepared, result: compileOnce(prepared, context).result }
  /**
   * 计划里**根本没有折那一笔**时（模型直接手写了 P），也要在替换完坐标之后按题面补上 ——
   * `rescueWithSynthesisedFold` 自己会再调折角反求；放在这里，它拿到的就是新的四边形坐标。
   */
  const synthesisedFold = rescueWithSynthesisedFold(context, preparedFirst)
  if (synthesisedFold !== null) {
    return {
      status: "rescued",
      result: {
        ...synthesisedFold,
        assumptions: [...synthesisedFold.assumptions, ...witnessAssumptions(found)],
        materialisedActions: synthesisedFold.actions
      }
    }
  }
  const solvedFold = rescueWithSolvedFoldAngle(context, preparedFirst)
  if (solvedFold !== null) {
    return {
      status: "rescued",
      result: {
        ...solvedFold,
        assumptions: [...solvedFold.assumptions, ...witnessAssumptions(found)],
        materialisedActions: solvedFold.actions
      }
    }
  }

  const second = { result: preparedFirst.result }
  if (!second.result.ok || second.result.draftDocument === null || second.result.diagramVerification?.status !== "passed") {
    return { status: "declined", reason: "构造出的坐标替换进去之后，第二遍核验没有通过 —— 按纪律丢弃，不产出半份草稿。" }
  }

  return {
    status: "rescued",
    result: {
      ...second.result,
      assumptions: [...second.result.assumptions, ...witnessAssumptions(found)],
      /**
       * 草稿层的再核验要对着**这一份**（R37②）：被替换过坐标与点名的候选图，
       * 拿模型的原始动作去核验会得出与图不符的结论。
       */
      materialisedActions: second.result.actions
    }
  }
}

/**
 * **按题面补一个缺掉的宿主**（Task 7）。返回 `null` 表示"不该补"或"补不了"。
 *
 * 三件事按顺序：
 * 1. **形状从句**（`specForPrompt`）认得出、**且是平面图形** —— 认不出就不猜拓扑；
 * 2. `planFigureMaterialisation` 判"能不能补"（名字唯一、环合法、点名都在题面里、
 *    没有既有宿主抢名字、没有读不懂的题设）；判据全在那一层，这里不重复；
 * 3. `materialisedHostAction` 把判断变成一笔真动作，**坐标取内核构造的那一份**。
 *
 * 别名写死成 `materialised-face`：它是**系统补的**，不是模型起的名字 ——
 * 用一个固定的、看得出来源的别名，账本与面板上就能一眼认出这一笔从哪来。
 */
const MATERIALISED_HOST_ALIAS = "materialised-face"

function synthesisedHostPlan(
  plan: Extract<PlanEnvelope, { kind: "plan" }>,
  prompt: string,
  ir: Parameters<typeof searchWitness>[0]["obligations"],
  candidate: PolyhedronWitness
): Extract<PlanEnvelope, { kind: "plan" }> | null {
  const shaped = specForPrompt(prompt, ir.obligations.filter((obligation) => obligation.role === "given"))
  if (shaped.status !== "ok" || shaped.recognised.family !== "planar-figure") return null

  const decision = planFigureMaterialisation({
    intent: buildFigureIntent({ prompt, ir, family: "solid" }),
    candidates: [{ shape: shaped.recognised.phrase, names: shaped.recognised.base, closed: false, sourceClauseIds: [] }],
    /**
     * 既有动作只交出"动作名 + 点名"两样：这一层不去看动作的其余字段
     *（它要判的只是"名字有没有被占用 / 是不是已经有一只图形"）。
     *
     * **"宿主"的定义必须与 `withWitnessCoordinates` 那一份逐字一致**（就是这两族动作）——
     * 第一版这里把**所有**动作都算成宿主，于是夹具里的 `planar.create_point` 让它判成
     * `existing_host`，**判据把自己挡住了**：一个点根本不是宿主。同一个词在两处含义不同，
     * 必然出现"一边说有、一边说没有"。
     */
    existingHosts: plan.actions
      .filter((action) => action.actionId === "solid.create_polyhedron" || action.actionId === "solid.create_face")
      .map((action) => {
        const inputs = isRecord(action.inputs) ? (action.inputs as Record<string, unknown>) : {}
        const declared = Array.isArray(inputs.vertexNames) ? inputs.vertexNames.filter((name): name is string => typeof name === "string") : []
        return { actionId: action.actionId, vertexNames: declared }
      })
  })

  const adapted = materialisedHostAction(decision, { names: candidate.names, vertices: candidate.vertices }, MATERIALISED_HOST_ALIAS)
  if (!adapted.ok) return null
  return { ...plan, actions: [...plan.actions, adapted.action] }
}

/** 见证搜索这条救援的三种结局（第三种带**为什么没救成**，见 `compilePlan` 的来源标注）。 */type WitnessRescue =
  | { status: "rescued"; result: PlanCompileResult }
  /** 模型自己的坐标已经通过核验：什么都没发生，也就没有来源可标。 */
  | { status: "not-needed" }
  | { status: "declined"; reason: string }

/**
 * **退回模型坐标时如实标注来源**（设计 §6 的硬约束：**永不静默采信**）。
 *
 * 只在"这份计划真的有模型手写的坐标、而系统没能按题面条件构造出更好的那一组"时才标注 ——
 * 没有可构造的坐标（模板 / 内核生成）时说这句话是假话；已经通过核验时（`not-needed`）
 * 也没有"退回"这回事。
 */
export function labelModelCoordinates(first: CompileOnceOutcome, reason: string): PlanCompileResult {
  if (first.plan === null || !planHasFreeCoordinates(first.plan)) return first.result
  return {
    ...first.result,
    assumptions: [
      ...first.result.assumptions,
      {
        id: "witness.coordinate-source",
        text: `这份图上的坐标是**模型给的、未经条件构造**（系统尝试按题面条件构造，但没有拿到可用的坐标：${reason}）—— 这组坐标没有经过题面条件的构造，请按需核对。`,
        kind: "witness",
        /**
         * 值就是"这份坐标从哪来"这个事实本身（`source` + 为什么没构造出来）——
         * `value` 在 `StructuredAssumption` 里是必填的，而这里能填的也只有这件事。
         */
        value: { source: "model", constructed: false, reason },
        /**
         * **不可覆盖**：它是"这份坐标从哪来"的事实陈述，不是系统替用户选的一个值。
         * 允许覆盖等于让用户把来源信息改掉 —— 那正是 §6 要挡的静默。
         */
        overridable: false,
        path: "witness.coordinate-source"
      }
    ]
  }
}
