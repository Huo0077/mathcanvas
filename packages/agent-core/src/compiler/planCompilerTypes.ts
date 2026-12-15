/**
 * 六层计划编译器共享上下文、诊断条目、修复请求与编译结果类型契约。
 */
import { type GeometryDocument, type Workspace } from "@draw/dsl"
import { type DomainOperation, type DraftAction, type IdAllocator } from "@draw/scene-graph"
import { type FoldSystemOptions } from "@draw/geometry-kernel"
import {
  type ClarificationQuestion,
  type PlanDiagnostic,
  type PlanEnvelope,
  type PlanVerification,
  type RepairRequest,
  type StructuredAssumption
} from "../contracts"
import { auditDescriptionFor } from "../defaultPolicies"
import { type FieldCompletion } from "../parameterAudit"
import { parseObligationWithLegacy } from "../obligationIR"
import { type DiagramVerificationReport } from "../diagramVerification"
import { parseDiagramObligations } from "../diagramObligations"
import { type NormalisationReport } from "../promptNormalization"

/**
 * 哪些动作能让"题面点名的顶点"在候选图里有坐标：原文题设只有在这些动作在场时才谈得上逐条核验 —— 否则核验器拿不到点名表，
 * 所谓"核验"就退化成"动作编译成功即视为图正确"。
 */
export const VERIFIABLE_FIGURE_ACTION_IDS: ReadonlySet<string> = new Set([
  "solid.create_polyhedron",
  /**
   * 平面面片：`solid.create_face` 同样产出带点名的自由坐标
   * （顶点 + 一只 `face3`），而"平面四边形 + 翻折片"这类开放曲面只能用它表达 ——
   * 不含它等于"用面片画的图一律不核验"，与上面那条平面图形的洞是同一类。
   */
  "solid.create_face",
  "planar.create_point",
  // 圆锥曲线**没有点名** —— 那条曲线自己就是被核验的对象（见 `candidateConic`）。
  "planar.create_conic",
  /**
   * 函数族**两笔都要**：曲线自己要被判（是不是题面那条函数），切线也要（斜率与切点）。
   * 只放其中一笔，另一笔的判据就会因为"图里没有对应物"而**永远报未核验** ——
   * 那不是保守，是把一条本来能判的题设变成永远判不了。
   */
  "function.create_graph",
  "function.create_tangent"
])

/**
 * **这份计划里有没有"能让题面点名的顶点拿到坐标"的动作** —— 这个问题只有这一处判断。
 *
 * 为什么必须收成一个函数：`planCompiler` 的**编译期**核验与 `draftStore` 的**草稿层再核验**
 * 各要问一次同一个问题。此前两处各写了一份 `action.actionId === "solid.create_polyhedron"`，
 * 于是 V0b 只改了编译器那一份：编译期核验确实跑了，而**用户在面板上什么也看不到** ——
 * 因为面板那份报告来自草稿层，那里仍然认死多面体。这正是本仓"同一个判断写两遍必然分叉"的现场样本，
 * 而且是**单元测试抓不到**的那种：`compilePlan` 的用例只走编译期那一条。
 */
export function planHasVerifiableFigure(actions: readonly { actionId: string; inputs?: unknown }[]): boolean {
  return actions.some((action) =>
    VERIFIABLE_FIGURE_ACTION_IDS.has(action.actionId)
    /**
     * 棱柱要单独判：带了点名才算：实测洞：棱柱的顶点原先叫 `P1…P6`（模板自己的顺序编号，与题面点名不是一回事），于是题面里 `AB=2`
     * 一条都拿不到坐标 —— 而这一轮 `ok=true`、核验一条都没跑（静默通过）。
     */
    || (action.actionId === "solid.create_prism" && prismCarriesVertexNames(action.inputs))
  )
}

/** 棱柱这一笔有没有带点名（`vertexNames`，底面 n 个 + 顶面 n 个）。 */
export function prismCarriesVertexNames(inputs: unknown): boolean {
  if (inputs === null || typeof inputs !== "object") return false
  const names = (inputs as { vertexNames?: unknown }).vertexNames
  return Array.isArray(names) && names.length >= 6
}

/** 实体尺寸也能核：上面那张白名单回答的是"题面点名的顶点有没有坐标可核"。 */
export function solidDimensionGate(parserPrompt: string, actions: readonly { actionId: string; inputs?: unknown }[]): boolean {
  if (!actions.some((action) => action.actionId === "solid.create_template" || action.actionId === "solid.create_regular_pyramid" || action.actionId === "solid.create_sphere" || action.actionId === "solid.create_prism")) return false
  return parseDiagramObligations(parserPrompt).givens.some((entry) => entry.kind === "solidDimension" || entry.kind === "solidCenter" || entry.kind === "solidPrismShape")
}

/**
 * **自己写坐标的动作**：这两笔的 `vertices` 是**模型给的自由坐标**（不是模板 / 内核算出来的）。
 *
 * 设计 §6 的"坐标来源标注"只对它们有意义 —— 别的动作根本没有坐标可以被"构造"替换，
 * 对它们说"这份坐标未经条件构造"是**假话**（它们没有可构造的坐标）。
 * 与上面那张表的分工：那张表回答"题面点名的顶点有没有坐标可核验"，这张表回答
 * "这组坐标是不是模型自己写的" —— 平面工作区的 `planar.create_point` 在前者里、不在这里。
 */
export const FREE_COORDINATE_ACTION_IDS: ReadonlySet<string> = new Set(["solid.create_polyhedron", "solid.create_face"])

export function planHasFreeCoordinates(plan: Extract<PlanEnvelope, { kind: "plan" }>): boolean {
  return plan.actions.some((action) => FREE_COORDINATE_ACTION_IDS.has(action.actionId))
}


/** 把一份计划编译成动作。 */

export interface PlanCompileContext {
  /** Bounded joint-search controls; worker callers use the finite defaults. */
  foldSystemOptions?: FoldSystemOptions
  /** 基准（真实）文档。编译**不会**改它。 */
  document: GeometryDocument
  workspace?: Workspace
  capabilityRevision?: string
  /** 用户原话：默认值推断与"任意/恒定"判定要看它。 */
  prompt?: string
  facts?: readonly { id: string; text: string }[]
  conversationId?: string
  documentGeneration?: number
  /** id 占用集（缺省取基准文档的图元 id）。 */
  takenIds?: readonly string[]
  /** 草稿级分配器（`draftStore` 会传它自己的那一份，保证跨 `stage` 幂等）。 */
  idAllocator?: IdAllocator
  orderedSelection?: readonly string[]
  /** Phase N1 的能力开关（`apps/web/src/agent/featureFlags.ts` 的 `obligationIR`）。 */
  diagramObligationIR?: boolean
  /**
   * Phase N2 的能力开关：与 `diagramObligationIR` 同一条口径：由应用层持有、作为普通布尔传进来（这个包是纯函数库，
   * 不读进程环境），而且显式为 `true` 才开 —— 缺省 / `undefined` / `false` 一律走旧路径，与改动之前逐字相同。
   */
  diagramWitnessSearch?: boolean
  /** Explicit subquestion selection for scoped verification (`R01-B` / `T02`). */
  selectedSubquestion?: number
  selectedScopeId?: string
  /** Typed construction DAG & materialized object audit (`T06`). */
  drawingIntentCheck?: boolean
}

export interface PlanCompileResult {
  ok: boolean
  /** 六层都过之后可执行的动作：draft 别名已换成真 id。 */
  actions: DraftAction[]
  /** 补全后的计划（`assumptions` 已经并入，界面直接显示这一份）。 */
  plan: PlanEnvelope | null
  assumptions: StructuredAssumption[]
  questions: ClarificationQuestion[]
  /**
   * **逐字段的处理记录**（给了 / 回填了 / 要问的）。
   *
   * 它是"参数遗漏率"唯一的数据来源（见 `agentDslMetrics.test.ts`）：没有它，
   * "有多少字段是系统替用户定的"就只能是事后估的，而估出来的数字不能用来判断
   * "默认策略是不是太激进了"。
   */
  completions: FieldCompletion[]
  diagnostics: PlanDiagnostic[]
  /** 别名 → 真 id（预览与后续批次引用它）。 */
  aliases: Record<string, string>
  /** 已编译的操作，顺序即执行顺序。 */
  operations: DomainOperation[]
  /** 隔离草稿：应用完这批动作之后的候选文档（失败时为 null）。 */
  draftDocument: GeometryDocument | null
  /** 这份计划是怎么被验证的（精确构造 / 数值采样），见 `PlanVerification`。 */
  verification: PlanVerification | null
  /** 题设逐条核验：欠定不是失败，无法可靠解析才是未核验。 */
  diagramVerification?: DiagramVerificationReport
  /**
   * 模型给的题面改写：界面要把「原件 → 我这样读」摆给用户看。
   * 没有改写时不存在这个键（不是 `undefined`）—— 与 `materialisedActions` 同一条纪律。
   */
  promptNormalisation?: NormalisationReport
  /**
   * 被物化出 `draftDocument` 的那份动作：只有救回路径会带它：见证搜索成功时，编译器把候选的坐标与点名替换进计划，于是"这份
   * `draftDocument` 是从哪份动作算出来的"与调用方交进来的那份不再相同。
   */
  materialisedActions?: DraftAction[]
  /** 一次性修复请求（有可修的字段错误时才给）。 */
  repair?: RepairRequest
}

/** 引用字段：登记表（`ActionAuditDescription.references`）说它是引用，解析阶段据此解析。 */
export interface ReferenceField {
  field: string
  /** `scoped` = 带 documentId 的对象引用；`id` = 同文档内的对象 id；`parameter` = 文档参数 id。 */
  kind: "scoped" | "id" | "parameter"
  /** 一批 id（`object.delete_many.targets`）。 */
  list: boolean
  /**
   * **嵌套在对象里的引用**（例如切线的 `anchor.pointId`）。
   *
   * 它同样是"可以指向同一份计划里新建的对象"的引用，所以必须与平铺的引用走同一条解析。
   * 漏掉它的症状很具体：椭圆与动点都建出来了，切线却报 `target_not_found: draft:P`。
   */
  nested?: { outer: string; inner: string; when: { field: string; equals: string } }
}

/** 引用字段只有一份真源：传输层的动作登记表（Fix round 1 / M4、I12、I16）。 */
export function referenceFieldsFor(actionId: string): ReferenceField[] {
  const description = auditDescriptionFor(actionId)
  if (description === null) return []
  return description.references.map((reference) => ({
    field: reference.field,
    kind: reference.kind,
    list: reference.list === true,
    ...(reference.nested === undefined ? {} : { nested: reference.nested })
  }))
}

/** 草稿别名写成 `draft:<alias>`（这是唯一的别名写法，来源是 `{scope:"draft"}` 引用）。 */
export { DRAFT_ID_PREFIX } from "../schemaReaders"

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function pathFor(index: number, field?: string): string {
  return field === undefined ? `envelope.actions[${index}]` : `envelope.actions[${index}].inputs.${field}`
}

/** 把审计/解析/编译器给出的原因码整理成一条带层与路径的诊断。 */
export function planDiagnostic(stage: PlanDiagnostic["stage"], code: string, path: string, detail: string, severity: PlanDiagnostic["severity"] = "error"): PlanDiagnostic {
  return { stage, code, path, detail, severity }
}

export function describeError(error: unknown): string {
  return (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 512)
}

/**
 * `compileOnce` 的**内部**产出：除了给调用方看的那份结果，还有救回路径需要的两样东西
 * （解析后的计划、原话解析产出）。它们**不进** `PlanCompileResult`：那是对外契约，
 * 多一个字段就多一份"看起来可以依赖"的形状。
 */
export interface CompileOnceOutcome {
  /** Internal geometry for construction only; failed candidates never become public drafts. */
  workingDocument?: GeometryDocument
  result: PlanCompileResult
  /** 解析后的计划（只有 `kind: "plan"` 才有）；救回路径要在它上面替换多面体坐标。 */
  plan: Extract<PlanEnvelope, { kind: "plan" }> | null
  /** `parseObligationWithLegacy` 的产出（题设 IR + 旧结构）；救回路径必须喂**同一份**。 */
  obligations: ReturnType<typeof parseObligationWithLegacy> | null
}
