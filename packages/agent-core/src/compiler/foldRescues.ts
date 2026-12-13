import { foldAnglesForTargetDistance, searchFoldAngles } from "@draw/geometry-kernel"
import { PLAN_SCHEMA_VERSION, type PlanEnvelope } from "../contracts"
import { foldHingeRatios } from "../solver/foldRatios"
import { readFoldTransformations } from "../figureIntent"
import { buildFoldChain } from "../foldChain"
import { solvePlanFoldSystem } from "../solver/coupledFolds"
import { normalizeGeometryPrompt, expandExamShorthand } from "../latexNormalisation"
import { repairRequestFor } from "../schemas"
import { searchWitness } from "../solver/witnessSearch"
import { type PlanCompileContext, type PlanCompileResult, type CompileOnceOutcome, planDiagnostic } from "./planCompilerTypes"
import { toParseErrors } from "./planValidation"
import { compileOnce } from "./compileOnce"
import { cutFoldedCorner, witnessSearchInput } from "./witnessCoordinates"

export function rescueWithSynthesisedFold(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  const report = first.result.diagramVerification
  if (report === undefined || report.status === "passed") return null
  const plan = first.plan
  if (plan === null || context.prompt === undefined) return null
  if (plan.actions.some((action) => action.actionId === "solid.fold")) return null

  // 翻折构造只认 `motion = fold`（T4.3）：`rotate` 是另一种语义，交给别处。
  const fold = readFoldTransformations(context.prompt).find((entry) => entry.motion !== "rotate")
  if (fold === undefined) return null

  /**
   * 折片上的三个点名 = 折痕两端 + 被带走的那个点；顺序按题面里那个三角形（`face`），**确定性**。
   * 取点走**文档的点名**（`label`），与折角反求"摘掉折叠再编译一次"是同一条口径：
   * `dynamic.create_bound_point` 建出来的 `E`、`F` 没有 `vertices` 数组，只能从文档取。
   */
  const flap = fold.face.match(/[A-Z](?:[′'’ʼ]+|[₀-₉]+)*/g) ?? []
  if (flap.length !== 3 || !flap.includes(fold.apex) || !flap.includes(fold.hinge.from) || !flap.includes(fold.hinge.to)) return null
  /**
   * **折片只能建出 `P`，所以它必须排在任何引用 `P` 的动作之前**（2026-10-17 用户现场）。
   *
   * 现场最后那版计划是「四边形 → `PC` 线段 → …」：线段先引用 `P`、折却排在后面（或根本没有），
   * 于是整份计划在 `segment_reference_missing: P` 上编不过 —— 而这一遍也正是**取 A/E/F 坐标**要用
   * 的那一遍。原先它直接读 `first.result.draftDocument`，那份是 `null`，补折救援连门都进不去。
   * 现在先摘掉“引用 P 的动作”编一次（四边形 + E/F 都在），拿到点名；插好折之后再整体编。
   */
  const referencesFoldedPoint = (action: (typeof plan.actions)[number]): boolean => {
    const inputs = action.inputs as { vertexNames?: unknown } | null | undefined
    return Array.isArray(inputs?.vertexNames) && inputs.vertexNames.includes(fold.apexAs)
  }
  const builtBefore = compileOnce({ ...plan, actions: plan.actions.filter((action) => !referencesFoldedPoint(action)) }, context)
  const preFold = builtBefore.workingDocument ?? builtBefore.result.draftDocument
  const document = preFold ?? first.result.draftDocument
  if (document === null) return null
  const labelled = new Set(
    document.primitives
      .filter((primitive) => primitive.type === "point3")
      .map((primitive) => (primitive as { label?: unknown }).label)
      .filter((label): label is string => typeof label === "string")
  )
  if (!flap.every((name) => labelled.has(name))) return null

  /**
   * **插在“第一个引用折后点（P）的动作”之前**：N 个引用点取最靠前的那个。
   */
  const firstReference = plan.actions.findIndex(referencesFoldedPoint)
  const insertAt = firstReference >= 0 ? firstReference : plan.actions.length
  const foldAction = {
    actionId: "solid.fold",
    actionKey: "synthesised-fold",
    factIds: [],
    inputs: {
      alias: "synthesised-fold",
      vertexNames: flap,
      hinge: { from: fold.hinge.from, to: fold.hinge.to },
      apex: fold.apex,
      apexAs: fold.apexAs,
      /** 先取 90°：题面没直接给折角时，由下面那条反求（或核验）说了算。 */
      angle: fold.angleDegrees ?? 90,
      label: `${fold.apex} 沿 ${fold.hinge.from}${fold.hinge.to} 折到 ${fold.apexAs}`
    }
  } as (typeof plan.actions)[number]

  const patched: Extract<PlanEnvelope, { kind: "plan" }> = {
    ...plan,
    actions: [
      ...plan.actions.slice(0, insertAt),
      foldAction,
      ...plan.actions.slice(insertAt)
    ] as typeof plan.actions
  }
  const disclosure = {
    id: `synthesised-fold.${fold.apexAs}`,
    text: `题面说的是把 ${fold.apex} 沿 ${fold.hinge.from}${fold.hinge.to} 翻折到 ${fold.apexAs}，而**计划里没有折这一笔**：系统按题面把这一笔补上（${fold.angleDegrees === undefined ? "折角先取 90°，再按题面条件反求或核验" : `折角按题面取 ${fold.angleDegrees}°`}）。`,
    kind: "witness" as const,
    value: { apex: fold.apex, apexAs: fold.apexAs, hingeFrom: fold.hinge.from, hingeTo: fold.hinge.to },
    overridable: true,
    path: `envelope.actions[${insertAt}].inputs`
  }

  const withFold = compileOnce(cutFoldedCorner(patched), context)
  const solved = rescueWithSolvedFoldAngle(context, withFold)
  if (solved !== null) return { ...solved, assumptions: [disclosure, ...solved.assumptions], materialisedActions: solved.actions }
  /** 题面若直接给了折角（不需要反求），就走普通那一关：第二遍必须 `ok` + 有草稿 + 核验通过。 */
  if (!withFold.result.ok || withFold.result.draftDocument === null || withFold.result.diagramVerification?.status !== "passed") return null
  return { ...withFold.result, assumptions: [disclosure, ...withFold.result.assumptions], materialisedActions: withFold.result.actions }
}

export function rescueWithSolvedFoldAngle(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if ((first.plan?.actions.filter(action => action.actionId === "solid.fold").length ?? 0) > 1) return rescueWithCoupledFoldAngles(context, first)
  return rescueWithAnalyticFoldAngle(context, first) ?? rescueWithSearchedFoldAngle(context, first)
}

export function rescueWithCoupledFoldAngles(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.plan === null || first.obligations === null || context.prompt === undefined) return null
  const solved = solvePlanFoldSystem(first.plan, first.obligations.ir, context.prompt,
    plan => compileOnce(plan, { ...context, idAllocator: undefined }).result, context.foldSystemOptions)
  if (solved === null) return null
  if (solved.status === "failed") {
    if (!first.result.diagnostics.some(d => d.code === solved.code)) first.result.diagnostics.push(planDiagnostic("geometry_validation", solved.code, "envelope.actions", solved.detail))
    first.result.ok = false
    first.result.draftDocument = null
    first.result.operations = []
    first.result.actions = []
    first.result.plan = null
    first.result.verification = null
    first.result.repair = repairRequestFor(toParseErrors(first.result.diagnostics), 1)
    return null
  }
  // Allocate the real draft IDs once, only after candidates passed isolated trials.
  const final = compileOnce(solved.plan, context).result
  if (!final.ok || final.draftDocument === null || final.diagramVerification?.status !== "passed") return null
  return { ...final, materialisedActions: final.actions, assumptions: [...final.assumptions, {
    id: "joint-fold-angles", kind: "witness", overridable: true, path: "envelope.actions",
    text: `同时数值求解${solved.unknownActions.length}个未知折角，并已重新编译、回代全部题设。选取 ${solved.solutions[0]!.map(v => `${v.toFixed(6)}°`).join("、")}；另有${solved.solutions.length - 1}组通过核验的候选。这是有界数值见证，不保证枚举全部解，不是形式证明。`,
    value: { method: "bounded-joint-least-squares", complete: false, actionIndices: solved.unknownActions,
      candidates: solved.solutions, evaluations: solved.search.evaluations, termination: solved.search.termination }
  }] }
}

/** Numeric fallback for supported angle relations; the final whole-diagram check remains authoritative. */
export function rescueWithSearchedFoldAngle(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification === undefined || first.result.diagramVerification.status === "passed"
    || first.plan === null || first.obligations === null || context.prompt === undefined) return null
  const plan = first.plan
  const folds = plan.actions.filter(action => action.actionId === "solid.fold")
  // Coupled multi-fold systems need a separate solver, not sequential one-angle guesses.
  if (folds.length !== 1) return null
  const fold = folds[0]!
  const apexAs = (fold.inputs as { apexAs?: unknown }).apexAs
  if (typeof apexAs !== "string") return null
  const actionIndex = plan.actions.indexOf(fold)
  const patchedAt = (angle: number): Extract<PlanEnvelope, { kind: "plan" }> => ({
    ...plan,
    actions: plan.actions.map(action => action === fold
      ? { ...action, inputs: { ...(action.inputs as Record<string, unknown>), angle } }
      : action) as typeof plan.actions
  })
  // Shared across all relations, so a long prompt cannot multiply the compile budget.
  let remaining = 192
  for (const obligation of first.obligations.ir.obligations) {
    if (remaining <= 1) break
    if (!["planarAngle", "dihedral", "linePlaneAngle"].includes(obligation.kind)
      || obligation.judgeability !== "supported" || !obligation.targets.includes(apexAs)
      || typeof obligation.expected !== "number" || !Number.isFinite(obligation.expected)) continue
    const outcome = searchFoldAngles(angle => {
      const trial = compileOnce(patchedAt(angle), context).result
      const check = trial.diagramVerification?.checks.find(check => check.kind === obligation.kind && check.sourceText === obligation.sourceText)
      return check?.actual !== undefined && check.expected !== undefined ? check.actual - check.expected : NaN
    }, { maxEvaluations: Math.min(160, remaining - 1) })
    remaining -= outcome.evaluations
    for (const degrees of outcome.degrees) {
      if (remaining <= 0) break
      remaining -= 1
      const second = compileOnce(patchedAt(degrees), context)
      if (!second.result.ok || second.result.draftDocument === null || second.result.diagramVerification?.status !== "passed") continue
      return {
        ...second.result,
        assumptions: [...second.result.assumptions, {
          id: `searched-fold-angle.${apexAs}`,
          text: `题面关系（${obligation.sourceText}）未直接给折角：在 (0°,180°] 内有界数值搜索得到 ${degrees}°，并已回代核验全部题设。这只是数值见证，不保证枚举全部分支；未搜到不等于证明无解。候选角：${outcome.degrees.join("°、")}°。`,
          kind: "witness", value: { apexAs, angleDegrees: degrees, method: "bounded-numerical", complete: false,
            evaluations: outcome.evaluations, termination: outcome.termination, candidates: outcome.degrees },
          overridable: true, path: `envelope.actions[${actionIndex}].inputs.angle`
        }]
      }
    }
  }
  return null
}

export function rescueWithAnalyticFoldAngle(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  const report = first.result.diagramVerification
  if (report === undefined || report.status === "passed") return null
  if (first.plan === null || first.obligations === null || context.prompt === undefined) return null
  /**
   * **不要求 `draftDocument` 非空**（本轮实测踩到）：核验**没通过**时草稿往往是 `null`，
   * 而"没通过"恰恰是这一支**唯一**该管的场景 —— 早先那一句 `if (document === null) return null`
   * 把整条救援挡在门外（症状：`assumptions` 是空的，看着像"没救"，其实是**门都没进**）。
   * 坐标本来就从**计划的动作**上取（`planPoint`），不需要文档。
   */

  /**
   * **点名 → 坐标**从**计划自己的 `vertices` / `vertexNames`** 上取，不从文档的 `label` 上取。
   *
   * 理由（本轮实测踩到）：文档里的点**不一定带 `label`** —— 折那一笔的点名是靠
   * `diagramVerification` 的**点名表**（由动作推出来的）认出来的，而那张表在核验器里。
   * 计划里的 `vertices[index]` 与 `vertexNames[index]` 是**同一份输入的两个平行数组**，
   * 本来就是"这个点叫什么、在哪"的唯一来源，读它既准确又不必猜标签。
   */
  const plan = first.plan
  /**
   * **还有一条更全的取点路子：把折叠那几笔摘掉、编译一次，从那份"折之前"的文档里按点名取。**
   *
   * 为什么需要它（Task 13，2026-10-12）：`E`/`F` 现在可以由**前面几笔**
   * `dynamic.create_bound_point` 按定比分点建出来 —— 那种动作**没有 `vertices` 数组**，
   * 所以 `planPoint` 在他们身上取不到坐标。而它们的坐标本来就被算出来了：
   * `compileOnce` 的成功路径一定会给出 `working` 文档（`draftDocument: null` 只属于**动作报错**那条路），
   * 摘掉折叠之后那些条件本来就还不成立，所以这里**只看文档、不看结论**。
   *
   * 复用 `compileOnce` 而不是自己再写一遍"点在棱上的位置怎么算"：那套判据只有一份
   *（宿主棱的朝向、平面路径的弧长），抄第二份必然分叉 —— 本轮刚因为"两边各翻一次"栽过。
   */
  const apexNames = new Set(plan.actions
    .filter((action) => action.actionId === "solid.fold")
    .map((action) => (action.inputs as { apexAs?: unknown }).apexAs)
    .filter((name): name is string => typeof name === "string"))
  const withoutFold: Extract<PlanEnvelope, { kind: "plan" }> = {
    ...plan,
    actions: plan.actions.filter((action) => {
      if (action.actionId === "solid.fold") return false
      /**
       * **引用 P 的动作也摘掉**（2026-10-17）：线段 `PC` 排在折之前时，
       * 这一遍“折之前”的编译会因 `segment_reference_missing: P` 变成 `null`，
       * 而 `at()` 随后只能退回到计划里的 `vertices`（见证替换后已经删掉了）——
       * 于是折角反求连 A/E/F 都拿不到。摘掉引用方，拿 A/E/F 的那一遍才是干净的。
       */
      const inputs = action.inputs as { vertexNames?: unknown } | null | undefined
      return !(Array.isArray(inputs?.vertexNames) && inputs.vertexNames.some((name) => apexNames.has(name)))
    }) as typeof plan.actions
  }
  const builtBefore = compileOnce(withoutFold, context)
  const beforeFold = builtBefore.workingDocument ?? builtBefore.result.draftDocument
  const fromDocument = (label: string): { x: number; y: number; z: number } | null => {
    if (beforeFold === null) return null
    const found = beforeFold.primitives.find((primitive) => primitive.type === "point3" && (primitive as { label?: unknown }).label === label)
    return found?.type === "point3" ? found.position : null
  }
  /** 先问"折之前"的文档（能覆盖点名建点），问不到再退回计划里那两个平行数组。 */
  const at = (label: string): { x: number; y: number; z: number } | null => fromDocument(label) ?? planPoint(label)
  const planPoint = (label: string): { x: number; y: number; z: number } | null => {
    for (const action of plan.actions) {
      const inputs = action.inputs as { vertices?: unknown; vertexNames?: unknown }
      if (!Array.isArray(inputs.vertices) || !Array.isArray(inputs.vertexNames)) continue
      const index = inputs.vertexNames.indexOf(label)
      if (index < 0) continue
      const point = inputs.vertices[index] as { x?: unknown; y?: unknown; z?: unknown } | undefined
      if (point === undefined) continue
      if (typeof point.x !== "number" || typeof point.y !== "number" || typeof point.z !== "number") continue
      return { x: point.x, y: point.y, z: point.z }
    }
    return null
  }

  for (const fold of first.plan.actions) {
    if (fold.actionId !== "solid.fold") continue
    const inputs = fold.inputs as { hinge?: { from?: unknown; to?: unknown }; apex?: unknown; apexAs?: unknown }
    const hinge = inputs.hinge
    const apex = inputs.apex
    const apexAs = inputs.apexAs
    if (typeof apex !== "string" || typeof apexAs !== "string") continue
    if (typeof hinge?.from !== "string" || typeof hinge.to !== "string") continue

    const moving = at(apex)
    const pivot = at(hinge.from)
    const alongTo = at(hinge.to)
    if (moving === null || pivot === null || alongTo === null) continue

    for (const obligation of first.obligations.ir.obligations) {
      /**
       * **`role` 不能限定成 `given`**：用户那句是"**使得** PC=4√3" —— 它是**要达成的目标**，
       * 解析器完全可能把它归成 target 而不是 given（这也正是它该有的语义）。
       * 两种角色都同样**逐字来自原话**，所以这里只要求"是原话里的定长条件 + 含折后点名"。
       */
      if (obligation.kind !== "fixedLength") continue
      if (obligation.judgeability !== "supported") continue
      if (typeof obligation.expected !== "number" || !(obligation.expected > 0)) continue
      const targets: readonly string[] = obligation.targets
      if (targets.length !== 2 || !targets.includes(apexAs)) continue
      const otherLabel: string = targets[0] === apexAs ? targets[1]! : targets[0]!
      if (otherLabel === apexAs) continue
      const target = at(otherLabel)
      if (target === null) continue

      const axisVector = { x: alongTo.x - pivot.x, y: alongTo.y - pivot.y, z: alongTo.z - pivot.z }
      const outcome = foldAnglesForTargetDistance(moving, pivot, axisVector, target, obligation.expected)
      if (outcome.status !== "solved") continue
      /**
       * **允许区间之外的那一支要说出来**（Task 12 的边界「两支角合法时另一支未披露」，2026-10-14）。
       *
       * `A·cosθ + B·sinθ = d² − K` 闭式**至多两支**角：`solved` 那一档只返回**允许区间内**的候选，
       * 另一支（`360° − θ`，也就是"朝折痕另一侧折"）被区间过滤掉了 —— 而**它同样满足题面那个距离**
       *（用户那道题：`C` 在底面内，`P(−θ)` 与 `P(θ)` 关于底面镜像，到 `C` 的距离一样）。
       * 只披露一支，用户会以为"折角只有这一个解"。
       *
       * 判据不新写：**拿同一个求解器、把区间放开**再问一次，差集就是那些"合法但没取"的支
       *（`a` 取反是同一个图形，所以放开区间不会造出假的支）。
       */
      const widened = foldAnglesForTargetDistance(moving, pivot, axisVector, target, obligation.expected, { minimumDegrees: -360, maximumDegrees: 360 })
      const extras = widened.status === "solved"
        ? widened.degrees.filter((degrees) => !outcome.degrees.some((kept) => Math.abs(kept - degrees) <= 1e-6))
        : []

      const actionIndex = first.plan.actions.indexOf(fold)
      /**
       * **没取的那一支也要说出来**（Task 12 的边界「两支角合法时另一支未披露」，2026-10-14）：
       * `A·cosθ + B·sinθ = d² − K` 闭式**至多两支**角，而 `solved` 那一档只返回**允许区间内**的候选 ——
       * 另一支（"朝折痕另一侧折"）被区间过滤掉了。它**同样满足**题面那个距离，所以必须披露，
       * 否则用户会以为"折角只有这一个解"。
       */
      for (const degrees of outcome.degrees) {

        const patched: Extract<PlanEnvelope, { kind: "plan" }> = {
          ...first.plan,
          actions: first.plan.actions.map((action) => action === fold
            ? { ...action, inputs: { ...(action.inputs as Record<string, unknown>), angle: degrees } }
            : action) as typeof first.plan.actions
        }
        const second = compileOnce(patched, context)
        if (!second.result.ok || second.result.draftDocument === null || second.result.diagramVerification?.status !== "passed") continue
        /**
         * **没取的那些支也要说出来**（Task 12 的边界「两支角合法时另一支未披露」，2026-10-14）：
         * 写上"另外还有 N 支（…）同样满足题面那个距离（差别只在朝折痕另一侧折），系统没有取它们"。
         * 不说出来，用户会以为"折角只有这一个解"。
         */
        const undisclosed = [...outcome.degrees.filter(other => Math.abs(other - degrees) > 1e-6), ...extras]
        const note = undisclosed.length === 0
          ? ""
          : `另外还有 ${undisclosed.length} 支折角（${undisclosed.join("°、")}°）同样满足题面那个距离（差别只在朝折痕另一侧折），系统没有取它们。`
        return {
          ...second.result,
          assumptions: [
            ...second.result.assumptions,
            {
              id: `solved-fold-angle.${apexAs}`,
              text: `题面给的是折完之后的距离（${obligation.sourceText}），没有直接给折角：系统按「绕 ${hinge.from}${hinge.to} 旋转、${apex} 折到 ${apexAs}」把它**反求**出来，得到折角 ${degrees}°。${note}`,
              kind: "witness",
              value: { apexAs, hingeFrom: hinge.from, hingeTo: hinge.to, angleDegrees: degrees },
              overridable: true,
              path: `envelope.actions[${actionIndex}].inputs.angle`
            }
          ]
        }
      }
    }
  }
  return null
}

/**
 * **折片题的规范重建**（2026-10-19，稳定性复跑）：不再依赖模型把“四边形 + E/F + fold”
 * 写对，而是用平面见证搜索构造 A–D，再按题面比例建 E/F、按题面补折、剪角、反求折角。
 *
 * 处理“四边形 + 单折片或有依赖的连续折片”；别的结构仍走原有救援。
 */
export function rescueWithFoldConstruction(context: PlanCompileContext, first: CompileOnceOutcome): PlanCompileResult | null {
  if (first.result.diagramVerification?.status === "passed" || first.plan === null || first.obligations === null || context.prompt === undefined) return null
  /**
   * **模型画了一条"折不起来的折"时不许重建**（2026-10-25）：
   * 这是与"题面说要折、计划里没有折"**不同**的失败 —— 前者是模型给了一张错的图，
   * 后者是模型漏了一步。把前者也重建掉，等于替模型把错误折角换成对的，
   * 而用户与核验都再也看不到"模型画错了"这件事（`planCompiler.foldNegatives` 守的就是这条）。
   */
  if (first.result.diagnostics.some((diagnostic) => diagnostic.code === "fold_not_rigid")) return null
  const prompt = normalizeGeometryPrompt(context.prompt)
  const fold = readFoldTransformations(prompt).find((entry) => entry.motion !== "rotate")
  if (fold === undefined) return null
  /**
   * **多条折叠但链不可解时不许只补第一条**（T6，2026-10-24）。
   *
   * `foldChain` 判成 `unsupported`（引用没串起来）说明不能可靠追加这条折叠链。
   * 那时只按第一条补折，会让"题面说要折两次"被静默吞成一次 —— 而核验可能仍然通过，
   * 用户看到的就是一张少折了一刀的图被判"已通过"。宁可不救，也不吞题设。
   */
  const chain = buildFoldChain(prompt)
  if (readFoldTransformations(prompt).length > 1 && chain.status !== "sequential_resolvable" && chain.status !== "coupled") return null
  const quad = /四边形\s*([A-Z])([A-Z])([A-Z])([A-Z])/.exec(prompt)
  if (quad === null) return null
  const hostNames = new Set([quad[1]!, quad[2]!, quad[3]!, quad[4]!])
  const searchIr = {
    ...first.obligations.ir,
    obligations: first.obligations.ir.obligations.filter((obligation) => obligation.targets.every((name) => hostNames.has(name)))
  }
  const found = searchWitness(witnessSearchInput(searchIr, prompt))
  if (found.status !== "verified_instance") return null
  const candidate = found.candidate
  if (candidate.names.length !== 4 || !candidate.names.includes(fold.apex)) return null

  const ratios = foldHingeRatios(first.obligations.ir, hostNames)
  const faceNames = fold.face.match(/[A-Z](?:[′'’ʼ]+|[₀-₉]+)*/g) ?? []
  const hingeNames = faceNames.filter((name) => name !== fold.apex)
  if (hingeNames.length !== 2 || hingeNames.some((name) => !ratios.has(name))) return null

  const hostAlias = "fold-host"
  const host = {
    actionId: "solid.create_face",
    actionKey: hostAlias,
    factIds: [],
    inputs: { alias: hostAlias, vertexNames: [...candidate.names], vertices: candidate.vertices }
  } as unknown as (typeof first.plan.actions)[number]
  const bounds = hingeNames.map((name) => {
    const ratio = ratios.get(name)!
    return {
      actionId: "dynamic.create_bound_point",
      actionKey: `fold-hinge-${name}`,
      factIds: [],
      inputs: {
        alias: name,
        label: name,
        host: { scope: "draft", alias: hostAlias },
        hostEdge: { from: ratio.from, to: ratio.to },
        parameter: ratio.parameter
      }
    } as unknown as (typeof first.plan.actions)[number]
  })
  /**
   * **连续折叠的依赖链**（T6，2026-10-24）。
   *
   * 明确角度的链直接构造；`coupled` 链先填试算角，稍后必须联合求解与整题复核。
   * 只有依赖关系明确的链才在第一笔折之后追加动作，多条独立折叠仍不在这里拼接。
   */
  const chainSteps = chain.status === "sequential_resolvable" || chain.status === "coupled" ? chain.steps : []
  const explicitAngle = chain.status === "single" || chain.status === "sequential_resolvable" || chain.status === "coupled" ? chain.steps[0]?.angleDegrees : undefined
  const foldAction = {
    actionId: "solid.fold",
    actionKey: "fold-flap",
    factIds: [],
    inputs: {
      alias: "fold-flap",
      vertexNames: faceNames,
      hinge: { from: fold.hinge.from, to: fold.hinge.to },
      apex: fold.apex,
      apexAs: fold.apexAs,
      // 题面给了折角就用它；没给仍走"折角反求"（下面那段救援）。
      angle: explicitAngle ?? 90
    }
  } as unknown as (typeof first.plan.actions)[number]
  const chainActions = chainSteps.slice(1).map((step) => ({
    actionId: "solid.fold",
    actionKey: `fold-chain-${step.index}`,
    factIds: [],
    inputs: {
      alias: `fold-chain-${step.index}`,
      // 第二次折的是**第一次折后**的那张面：点名（含第一次产出的 `apexAs`）由 `foldChain` 保证引用正确。
      vertexNames: step.transformation.face.match(/[A-Z](?:[′'’ʼ]+|[₀-₉]+)*/g) ?? [],
      hinge: { from: step.transformation.hinge.from, to: step.transformation.hinge.to },
      apex: step.transformation.apex,
      apexAs: step.transformation.apexAs,
      angle: step.angleDegrees ?? 90
    }
  }) as unknown as (typeof first.plan.actions)[number])
  const plan: Extract<PlanEnvelope, { kind: "plan" }> = {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: chain.status === "coupled" ? "由平面见证坐标 + 题面条件联合求解构造的连续折片" : chainSteps.length > 0 ? "由平面见证坐标 + 题面比例 + 明确折角构造的连续折片" : "由平面见证坐标 + 题面比例 + 折角反求构造的折片",
    factIds: [],
    actions: [host, ...bounds, foldAction, ...chainActions]
  }
  const prepared = cutFoldedCorner(plan)
  const verificationContext = { ...context, prompt: expandExamShorthand(prompt) }
  const compiled = compileOnce(prepared, verificationContext)
  let result = compiled.result
  /**
   * **折角是"题面给的"、"反求出来的"、还是"只是示意选的"**（T5，2026-10-24）。
   *
   * 三种情形不能混成一句话：
   * - 题面明确写了折角 ⇒ 用题面的值；
   * - 题面给了终态约束（如 `PC=4√3`）⇒ 由 `rescueWithSolvedFoldAngle` 反求；
   * - **两者都没有** ⇒ 静态示意也要有个角，但那**不是**题设结论。旧实现在这里悄悄用 90°，
   *   而 assumption 的文字还写着"折角反求"——用户会以为 90° 是题面算出来的。
   */
  let solvedFoldAngle = false
  if (chain.status === "coupled" || result.diagramVerification?.status !== "passed" || !result.ok || result.draftDocument === null) {
    const solved = rescueWithSolvedFoldAngle(context, { ...first, plan: prepared, result })
    if (solved === null) {
      first.result.diagnostics.push(...result.diagnostics.filter(d => d.code.startsWith("fold_system_") && !first.result.diagnostics.some(old => old.code === d.code)))
      first.result.repair = repairRequestFor(toParseErrors(first.result.diagnostics), 1)
      return null
    }
    result = solved
    solvedFoldAngle = true
  }
  if (!result.ok || result.draftDocument === null || result.diagramVerification?.status !== "passed") return null
  // 题面里有没有点名**折后点**的条件（例如 `PC=4√3`）：有，说明这个折角被整题核验约束住了，
  // 即使我们用的是构造时的 90°，它也不是"随手选的"。
  const foldAngleConstrained = first.obligations.ir.obligations.some((obligation) => obligation.targets.includes(fold.apexAs))
  const angleWasAssumed = explicitAngle === undefined && !solvedFoldAngle && !foldAngleConstrained
  const constructionText = chain.status === "coupled"
    ? "折片由平面见证坐标 + 题面比例 + 多折角联合数值求解重建；全部题设已重新回代，具体角度与候选见联合求解记录。"
    : explicitAngle !== undefined
    ? `折片由平面见证坐标 + 题面比例 + **题面给出的折角**（${explicitAngle}°）规范重建；最终仍按题设核验。`
    : solvedFoldAngle
      ? "折片由平面见证坐标 + 题面比例 + 折角反求规范重建；最终仍按题设核验。"
      : foldAngleConstrained
        ? "折片由平面见证坐标 + 题面比例规范重建；题面里点名了折后点的条件，本次构造的折角在**整题核验**中成立（没有再单独反求）。"
        : "折片由平面见证坐标 + 题面比例规范重建；**折角方向题面没有给出**，本次按 90° 作静态示意（未参加任何题设核验）。"
  return {
    ...result,
    assumptions: [
      ...result.assumptions,
      {
        id: "witness.foldConstruction",
        text: constructionText,
        kind: "witness",
        value: { candidate: candidate.names, hinge: fold.hinge, apex: fold.apex, apexAs: fold.apexAs, angle: explicitAngle ?? (solvedFoldAngle ? "solved" : 90) },
        overridable: true,
        path: "envelope.actions"
      },
      ...(angleWasAssumed ? [{
        id: "witness.foldAngleAssumed",
        text: "题面没有给出折角，也没有能反求它的终态约束：本图按 90° 折作**静态示意**。它不是题设结论，不参与核验；要按真实折角出图，请在题面里写明折角或一条终态约束（例如 PC=4√3）。",
        // `safe_default`：系统替用户挑了一个默认特值，用户改口（补折角）之后可以覆盖。
        kind: "safe_default" as const,
        value: { angle: 90 },
        overridable: true,
        path: "envelope.actions"
      }] : [])
    ],
    materialisedActions: result.actions
  }
}
