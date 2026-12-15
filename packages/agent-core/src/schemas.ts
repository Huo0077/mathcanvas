import { MAX_PLAN_ANSWER_LENGTH, PLAN_SCHEMA_VERSION, type DraftAction, type ParseError, type ParseNote, type ParseResult, type PlanEnvelope, type PlanRelation, type PlanRelationKind, type PlanRelationTarget, type PromptNormalisations } from "./contracts"
// 可改字段白名单只有动作层那一份：传输层不再手抄一份更窄的。

import { ACTIONS, type ActionSpec } from "./actionRegistry"
import {
  LEAF_CONSTRAINTS,
  MAX_ACTIONS,
  MAX_ARRAY,
  isPlainObject,
  boundedArray,
  boundedString,
  fail,
  optionalFiniteNumber,
  quotedName,
  readStringArray,
  readStringLeaf,
  rejectUnknownFields,
  stringArrayJsonSchema,
  stringLeafJsonSchema
} from "./schemaReaders"
import type { JsonSchema } from "./actionSchemas"

// 这两个模块的东西**继续从这里出去**：`index.ts` 是 `export * from "./schemas"`，
// 所以把它们搬走之后必须在这里转出去，否则包的公开面就变了（调用方一行都不用改）。

export { canonicalContentHash, newDraftId, newRunId, sha256Hex, sha256HexBytes } from "./hashing"
// 回显判据留在了读取层（它要读登记表），所以在这里继续对包外可见。
export { isEchoableName } from "./schemaReaders"
// 登记表与两个公开类型也照旧从本文件出去。
export { ACTIONS, type ActionAuditDescription, type FieldPolicy } from "./actionRegistry"
export { parseActionInputs } from "./actionInputs"
export { UNSUPPORTED_ACTION_IDS, auditEntryFor, describeActions, describeDefaultPolicies, isRegisteredActionId, repairRequestFor, unsupportedActionReason } from "./actionAudit"

/** 运行时 schema 校验与确定性 ID / 哈希：两条纪律来自计划与设计规格。 */

export type { PlanDefaultPolicy } from "./contracts"
export type { ActionId } from "./actionRegistry"
import type { ActionId } from "./actionRegistry"
import { parseActionInputs } from "./actionInputs"
import { unsupportedActionReason } from "./actionAudit"

/**
 * 认得出但承载不了的名字：球体与三角形五心是派生量：内核算得出来（`solveCircumsphere3` / `solveInsphere3`
 * /`triangleCenter2`），但 DSL 里还没有承载它们的图元，也没有"由实体重算出一颗球"的路径。
 */

export function parseDraftAction(input: unknown, path = "action"): ParseResult<DraftAction> {
  const errors: ParseError[] = []
  if (!isPlainObject(input)) {
    return { ok: false, errors: [fail("invalid_type", path, "expected an object")] }
  }
  rejectUnknownFields(input, ["actionId", "actionKey", "inputs", "factIds"], path, errors)

  const actionId = input.actionId
  if (typeof actionId !== "string" || !(actionId in ACTIONS)) {
    /**
     * 两类"不认"必须分得开（见 `UNSUPPORTED_ACTION_IDS` 的头注释）：
     * - `unsupported_action`：这个名字我们**认得**，只是还没有承载它的图元/动作；
     * - `unknown_action`：这个名字谁都没实现过（模型编的，或者登记表过期）。
     */
    const reason = typeof actionId === "string" ? unsupportedActionReason(actionId) : null
    return {
      ok: false,
      errors: [
        ...errors,
        reason === null
          ? fail("unknown_action", `${path}.actionId`, `unregistered action ${quotedName(String(actionId))}`)
          : fail("unsupported_action", `${path}.actionId`, reason)
      ]
    }
  }
  const spec: ActionSpec = ACTIONS[actionId as ActionId]
  const actionKey = readStringLeaf(input.actionKey, `${path}.actionKey`, errors, LEAF_CONSTRAINTS.actionKey)
  const factIds = readStringArray(input.factIds, `${path}.factIds`, errors)
  const inputs = parseActionInputs(actionId as ActionId, input.inputs, `${path}.inputs`, errors)

  if (inputs !== null) {
    const alias = inputs.alias
    if (spec.requiresAlias && typeof alias !== "string") {
      errors.push(fail("missing_field", `${path}.inputs.alias`, "a new object must declare an alias"))
    }
  }
  if (errors.length > 0) return { ok: false, errors }
  /**
   * 这里构造的是**动作层**的 `DraftAction`（联合类型，`inputs` 按动作名各有形状）。
   *
   * 载荷确实是 `parseActionInputs` 逐字段构造出来的（不是断言出来的），但**类型系统推不出来**：
   * 动作名是运行时的字符串，字段是运行时按白名单装配的。所以这一处的 `as` 是在说明
   * "形状已由上面的校验保证"，而不是绕过校验 —— 上面的每一条 error 都是先决条件。
   */
  return { ok: true, value: { actionId, actionKey: actionKey as string, inputs: inputs as never, factIds: factIds as string[] } as DraftAction }
}

/**
 * 把"喂进来的东西是什么形状"说成一句话。
 *
 * 为什么要有它：原先这里只说 `expected an object`，于是真实运行里用户看到的是
 * `the plan never matched the schema: invalid_type@envelope` —— 模型回的是数组、字符串还是 `null`，
 * **谁也不知道**，而**修复通道**同样拿不到可执行的信息（它只能把同一句话再说一遍给模型听）。
 */
function describePlanShape(input: unknown): string {
  if (Array.isArray(input)) return "an array — the envelope is an object with schemaVersion / kind / goal and one of actions / questions / answer"
  if (input === null) return "null"
  if (typeof input === "string") return "a string — the envelope must be a JSON object, not text that contains one"
  return `a ${typeof input}`
}

/**
 * 本批能核验的关系种类（设计 2026-10-03 §5.1）。与 `contracts.ts` 的 `PlanRelationKind` 对齐， 由 `const
 * RELATION_KINDS: readonly PlanRelationKind[]` 这一行注解保证：漏一个会在编译期报错。
 */
const RELATION_KINDS: readonly PlanRelationKind[] = ["perpendicular", "parallel", "coplanar", "pointOn", "equalLength", "ratio", "midpoint"]

const COMMON_ENVELOPE_FIELDS = ["schemaVersion", "kind", "goal", "factIds", "assumptions"]
const ENVELOPE_BRANCHES = {
  plan: { required: ["actions"], optional: ["relations", "normalisations", "answer"] },
  clarification: { required: ["questions"], optional: [] },
  answer: { required: ["answer", "toolResultRefs"], optional: [] }
} satisfies Record<PlanEnvelope["kind"], { required: string[]; optional: string[] }>

const ENVELOPE_KINDS = Object.keys(ENVELOPE_BRANCHES) as PlanEnvelope["kind"][]
const ALL_ENVELOPE_FIELDS = new Set([
  ...COMMON_ENVELOPE_FIELDS,
  ...Object.values(ENVELOPE_BRANCHES).flatMap(({ required, optional }) => [...required, ...optional])
])

export function planEnvelopeToolParameters(actionItems: readonly JsonSchema[]): JsonSchema {
  const text: JsonSchema = stringLeafJsonSchema(LEAF_CONSTRAINTS.text)
  const strings: JsonSchema = stringArrayJsonSchema(LEAF_CONSTRAINTS.text)
  const normalisationText: JsonSchema = stringLeafJsonSchema(LEAF_CONSTRAINTS.normalisationText)
  return {
    type: "object",
    required: ["kind"],
    additionalProperties: false,
    properties: {
      schemaVersion: { type: "string", enum: [PLAN_SCHEMA_VERSION] },
      kind: { type: "string", enum: ENVELOPE_KINDS },
      goal: text,
      factIds: strings,
      assumptions: strings,
      actions: actionItems.length === 0
        ? { type: "array", maxItems: 0 }
        : { type: "array", minItems: 1, maxItems: MAX_ACTIONS, items: { oneOf: actionItems } },
      questions: { ...strings, minItems: 1 },
      answer: { type: "string", maxLength: MAX_PLAN_ANSWER_LENGTH },
      toolResultRefs: strings,
      relations: {
        type: "array",
        maxItems: MAX_ARRAY,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "targets"],
          properties: {
            id: text,
            kind: { type: "string", enum: RELATION_KINDS },
            targets: {
              type: "array", minItems: 1, maxItems: MAX_ARRAY,
              items: { type: "object", required: ["vertex"], properties: { vertex: text }, additionalProperties: false }
            },
            value: { type: "number" }
          }
        }
      },
      normalisations: {
        type: "array", maxItems: MAX_ARRAY,
        items: {
          type: "object", additionalProperties: false, required: ["original", "normalized"],
          properties: { original: normalisationText, normalized: normalisationText }
        }
      }
    },
    oneOf: ENVELOPE_KINDS.filter(kind => kind !== "plan" || actionItems.length > 0).map(kind => {
      const { required, optional } = ENVELOPE_BRANCHES[kind]
      const allowed = new Set([...COMMON_ENVELOPE_FIELDS, ...required, ...optional])
      return {
        properties: { kind: { enum: [kind] } },
        required,
        not: { anyOf: [...ALL_ENVELOPE_FIELDS].filter(field => !allowed.has(field)).map(field => ({ required: [field] })) }
      }
    })
  }
}

/**
 * 读关系表。
 *
 * 只挡**形状**（是不是对象 / kind 认不认识 / targets 是不是非空顶点数组），
 * **几何含义**留给 `relations.ts` 的残差 —— 那条边界与 `solid.create_polyhedron` 的注释同源：
 * 传输层不抄一遍几何语义。
 */
/**
 * 模型给的题面改写的形状校验（2026-10-10 第二件）。 这里只校验"两条非空字符串"这一层；语义（指不回原文 / 编造点名 / 关系换弱 / 改写后仍读不出） 由
 * `promptNormalization.ts` 判 —— 那些判据只有一个家，这里不抄第二遍。
 */
function readNormalisations(value: unknown, path: string, errors: ParseError[]): PromptNormalisations | null {
  const items = boundedArray(value, path, errors)
  if (!items) return null
  const out: PromptNormalisations = []
  for (const [index, entry] of items.entries()) {
    const entryPath = `${path}[${index}]`
    if (!isPlainObject(entry)) {
      errors.push(fail("invalid_type", entryPath, "a normalisation must be an object"))
      continue
    }
    rejectUnknownFields(entry, ["original", "normalized"], entryPath, errors)
    const original = readStringLeaf(entry.original, `${entryPath}.original`, errors, LEAF_CONSTRAINTS.normalisationText)
    const normalized = readStringLeaf(entry.normalized, `${entryPath}.normalized`, errors, LEAF_CONSTRAINTS.normalisationText)
    if (original === null || normalized === null) continue
    out.push({ original, normalized })
  }
  return out
}

function readRelations(value: unknown, path: string, errors: ParseError[], notes: ParseNote[]): PlanRelation[] | null {
  const items = boundedArray(value, path, errors)
  if (!items) return null
  /** 空数组 = 没声明：原先这里报 `empty_relations`，理由是"声明了却一条都没有，等于什么也没回应"。 */
  if (items.length === 0) return []
  const relations: PlanRelation[] = []
  for (const [index, item] of items.entries()) {
    const itemPath = `${path}[${index}]`
    if (!isPlainObject(item)) {
      errors.push(fail("invalid_type", itemPath, "expected a relation object"))
      continue
    }
    rejectUnknownFields(item, ["id", "kind", "targets", "value"], itemPath, errors)

    const kind = item.kind
    if (typeof kind !== "string" || !RELATION_KINDS.includes(kind as PlanRelationKind)) {
      /** 只丢这一条，不作废整份计划：原来这里 push 的是 `errors`，于是一个不认识的词就能让整份计划作废。 */
      notes.push(fail(
        "unknown_relation_kind",
        `${itemPath}.kind`,
        `不认识的 relation kind ${quotedName(String(kind))}：这一条已丢弃、不参与核验。允许的是 ${RELATION_KINDS.join(" | ")}`
      ))
      continue
    }
    const relationKind = kind as PlanRelationKind

    const rawTargets = boundedArray(item.targets, `${itemPath}.targets`, errors)
    if (!rawTargets) continue
    if (rawTargets.length === 0) {
      errors.push(fail("empty_targets", `${itemPath}.targets`, "a relation needs at least one target vertex"))
      continue
    }
    const targets: PlanRelationTarget[] = []
    for (const [targetIndex, rawTarget] of rawTargets.entries()) {
      const targetPath = `${itemPath}.targets[${targetIndex}]`
      if (!isPlainObject(rawTarget)) {
        errors.push(fail("invalid_type", targetPath, "expected a target object"))
        continue
      }
      rejectUnknownFields(rawTarget, ["vertex"], targetPath, errors)
      const vertex = boundedString(rawTarget.vertex, `${targetPath}.vertex`, errors)
      if (vertex === null) continue
      targets.push({ vertex })
    }

    const id = item.id === undefined ? undefined : boundedString(item.id, `${itemPath}.id`, errors)
    const value = optionalFiniteNumber(item.value, `${itemPath}.value`, errors)
    relations.push({
      ...(id === null || id === undefined ? {} : { id }),
      kind: relationKind,
      targets,
      ...(value === null || value === undefined ? {} : { value })
    })
  }
  return relations
}

/** 解析整个 PlanEnvelope；三个分支的字段集**互不混杂**。 */
export function parsePlanEnvelope(input: unknown): ParseResult<PlanEnvelope> {
  const errors: ParseError[] = []
  /** **被丢弃但已如实报告**的条目（见 `readRelations` 的 `unknown_relation_kind`）。 */
  const notes: ParseNote[] = []
  if (!isPlainObject(input)) return { ok: false, errors: [fail("invalid_type", "envelope", `expected the plan envelope object, got ${describePlanShape(input)}`)] }

  /**
   * `kind` 可以推断：实测四次不合格的信封，模型每次缺的顶层字段都不同（`kind` / `actions` / `factIds`），
   * 而它稳定产出的是动作本身。
   */
  const kind = input.kind ?? ("actions" in input ? "plan" : "questions" in input ? "clarification" : "answer" in input ? "answer" : undefined)
  if (kind !== "plan" && kind !== "clarification" && kind !== "answer") {
    /** `kind` 读不出来时，仍要把"你不该带的字段"一起报出来。 */
    const strayFields: ParseError[] = []
    rejectUnknownFields(input, [...ALL_ENVELOPE_FIELDS], "envelope", strayFields)
    return { ok: false, errors: [fail("unknown_kind", "envelope.kind", `unexpected kind ${quotedName(String(input.kind))}`), ...strayFields] }
  }

  const { required, optional } = ENVELOPE_BRANCHES[kind]
  rejectUnknownFields(input, [...COMMON_ENVELOPE_FIELDS, ...required, ...optional], "envelope", errors)

  /** 样板字段漏了就当默认值：两处都不是"内容"，而是只有一个合理取值的样板。 */
  // 只在"给了但给错"时报错；缺失走默认值。
  if (input.schemaVersion !== undefined) {
    if (input.schemaVersion !== PLAN_SCHEMA_VERSION) {
      errors.push(fail("schema_version_mismatch", "envelope.schemaVersion", `expected '${PLAN_SCHEMA_VERSION}'`))
    }
  }
  /**
   * `goal` 也从"必填"改成"缺失就补"（2026-10-15 用户现场）。 它原先必填的唯一理由是「模型一直写得出」—— 那个前提被现场证伪了：模型第 1 轮用错了 动作形状被拒，第 2
   * 轮（唯一的修复轮）整个 `goal` 字段都没交 ⇒ `invalid_type@envelope.goal: expected a string` ⇒ 整轮停在一个字符串上。
   */
  const goal = input.goal === undefined ? "" : boundedString(input.goal, "envelope.goal", errors)
  const factIds = input.factIds === undefined ? [] : readStringArray(input.factIds, "envelope.factIds", errors)

  /**
   * `assumptions` 是**三个分支共用**的可选字段：无论"要作图 / 要问 / 只回答"，
   * 规划器都替用户定了一些东西，而那些东西都要能被看见（见 `contracts.ts` 的 `EnvelopeAssumptions`）。
   *
   * 两种写法都当"没有假设"：字段缺失、显式 `undefined`、以及空数组。
   * "没有假设"与"我检查过、确实没有"在线上只承载一种语义，所以空数组**归一为 `undefined`**，
   * 免得下游出现"`length > 0` 与 `!== undefined` 哪一个才是真"这种分叉。
   */
  const rawAssumptions = "assumptions" in input && input.assumptions !== undefined
    ? readStringArray(input.assumptions, "envelope.assumptions", errors)
    : undefined
  const assumptions = !rawAssumptions || rawAssumptions.length === 0 ? undefined : rawAssumptions

  /**
   * 关系表：题目显式给出的几何关系，供执行前逐条核验：只放行这一个具名字段，白名单不整体放宽 ——
   * 提示词里"白名单之外的字段一律被拒"那条纪律对别的字段仍然成立（实测：这个字段当初就是被 `rejectUnknownFields` 拒掉的）。
   */
  const rawRelations = "relations" in input && input.relations !== undefined
    ? readRelations(input.relations, "envelope.relations", errors, notes)
    : undefined
  const relations = !rawRelations || rawRelations.length === 0 ? undefined : rawRelations

  /**
   * 模型给的题面改写的形状校验（2026-10-10 第二件）。 这里只校验"两条非空字符串"这一层；语义（指不回原文 / 编造点名 / 关系换弱 / 改写后仍读不出） 由
   * `promptNormalization.ts` 判 —— 那些判据只有一个家，这里不抄第二遍。
   */
  const rawNormalisations = "normalisations" in input && input.normalisations !== undefined
    ? readNormalisations(input.normalisations, "envelope.normalisations", errors)
    : undefined
  const normalisations = !rawNormalisations || rawNormalisations.length === 0 ? undefined : rawNormalisations

  if (kind === "plan") {
    const answer = input.answer === undefined ? undefined : boundedString(input.answer, "envelope.answer", errors, { allowEmpty: true, maxLength: MAX_PLAN_ANSWER_LENGTH }) ?? undefined
    const rawActions = boundedArray(input.actions, "envelope.actions", errors)
    if (rawActions && rawActions.length === 0) errors.push(fail("empty_actions", "envelope.actions", "a plan needs at least one action"))
    if (rawActions && rawActions.length > MAX_ACTIONS) errors.push(fail("array_too_long", "envelope.actions", `max ${MAX_ACTIONS} actions`))
    const actions: DraftAction[] = []
    const keys = new Set<string>()
    for (const [index, raw] of (rawActions ?? []).entries()) {
      const parsed = parseDraftAction(raw, `envelope.actions[${index}]`)
      if (!parsed.ok) { errors.push(...parsed.errors); continue }
      if (keys.has(parsed.value.actionKey)) {
        errors.push(fail("duplicate_action_key", `envelope.actions[${index}].actionKey`, `action key ${quotedName(parsed.value.actionKey)} is already used in this run`))
        continue
      }
      keys.add(parsed.value.actionKey)
      actions.push(parsed.value)
    }
    if (errors.length > 0) return { ok: false, errors }
    return { ok: true, value: { schemaVersion: PLAN_SCHEMA_VERSION, kind, goal: goal as string, factIds: factIds as string[], assumptions, relations, ...(normalisations === undefined ? {} : { normalisations }), ...(answer === undefined ? {} : { answer }), actions }, ...(notes.length === 0 ? {} : { notes }) }
  }

  if (kind === "clarification") {
    const questions = readStringArray(input.questions, "envelope.questions", errors)
    if (questions && questions.length === 0) errors.push(fail("empty_questions", "envelope.questions", "ask at least one concrete question"))
    if (errors.length > 0) return { ok: false, errors }
    return { ok: true, value: { schemaVersion: PLAN_SCHEMA_VERSION, kind, goal: goal as string, factIds: factIds as string[], assumptions, questions: questions as string[] }, ...(notes.length === 0 ? {} : { notes }) }
  }

  const answer = boundedString(input.answer, "envelope.answer", errors, { allowEmpty: true, maxLength: MAX_PLAN_ANSWER_LENGTH })
  const toolResultRefs = readStringArray(input.toolResultRefs, "envelope.toolResultRefs", errors)
  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, value: { schemaVersion: PLAN_SCHEMA_VERSION, kind, goal: goal as string, factIds: factIds as string[], assumptions, answer: answer as string, toolResultRefs: toolResultRefs as string[] }, ...(notes.length === 0 ? {} : { notes }) }
}

