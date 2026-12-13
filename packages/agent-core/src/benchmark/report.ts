import { assertNoSecrets } from "./redaction"

/** benchmark 运行记录与报告。 */

export const BENCHMARK_MODES = ["deterministic_local", "real_provider"] as const
export type BenchmarkMode = (typeof BENCHMARK_MODES)[number]

/**
 * 这一轮真正跑了哪一层：加这个字段是被"写 runner"逼出来的，不是设计洁癖：原来只有一套结局词（见证层的`verified_instance` / `no_witness` / …），而"只跑原话 → 题设的抽取"那一轮根本没有见证结论—— 拿见证词去描述抽取结果是范畴错误，而一律写 `not_measured` 又会把"跑了抽取、只是没跑求解"说成"什么都没测"。
 */
export const BENCHMARK_LAYERS = ["extraction", "witness", "planning"] as const
export type BenchmarkLayer = (typeof BENCHMARK_LAYERS)[number]

/** 人工可读性的三值：口径写死在这里，因为它是这一项的全部内容，而不是实现细节。 */
export const HUMAN_READABILITY_VALUES = ["readable", "partly", "unreadable"] as const
export type HumanReadability = (typeof HUMAN_READABILITY_VALUES)[number]

/**
 * **可读性按「要读的是什么」分组**，每组自己一个分母。
 *
 * 键就是三种**有对象可读**的 planning 结局（`not_measured` / `error` 没有对象，不在表里）：
 * - `plan`：读「这条**计划**好不好读」（`planned`）；
 * - `clarification`：读「它**问**得清不清楚」（`clarification`）——
 *   这与「计划好不好」**不是同一件事**，所以**不共用分母**（把两者平均成一个数，
 *   正是本仓刚在 `planning` 词表上修过的那类方向错误）；
 * - `rejected`：读「被拒那一条的正文」（编译器诊断 / 只读回答 / 什么都没给）。
 */
export const HUMAN_READABILITY_GROUPS = ["plan", "clarification", "rejected"] as const
export type ReadabilityGroup = (typeof HUMAN_READABILITY_GROUPS)[number]

/** 全部结局词（跨层并集）。 */
export type BenchmarkRunStatus =
  | "extracted" | "partial" | "empty"
  | "verified_instance" | "unverified_instance" | "no_witness" | "clarification"
  | "planned" | "rejected"
  | "not_measured" | "error"

/** 每一层各自的词表。 */
export const BENCHMARK_STATUSES_BY_LAYER: Record<BenchmarkLayer, readonly BenchmarkRunStatus[]> = {
  extraction: ["extracted", "partial", "empty", "not_measured", "error"],
  witness: ["verified_instance", "unverified_instance", "no_witness", "clarification", "not_measured", "error"],
  planning: ["planned", "clarification", "rejected", "not_measured", "error"]
}

export const BENCHMARK_RUN_REQUIRED_FIELDS = [
  "caseId", "provider", "model", "seed", "mode", "layer", "status", "evidence", "cost", "latency", "humanReadability"
] as const

export interface BenchmarkEvidenceEntry {
  claim: string
  status: string
  evidence: string
}

export interface BenchmarkRun {
  caseId: string
  provider: string | null
  model: string | null
  seed: number
  mode: BenchmarkMode
  layer: BenchmarkLayer
  status: BenchmarkRunStatus
  evidence: BenchmarkEvidenceEntry[]
  cost: { currency: string; amount: number } | null
  latency: { totalMs: number } | null
  /**
   * **人工可读性标注**（三值；`null` = 未标注）。
   *
   * **这个键必须在**（`BENCHMARK_RUN_REQUIRED_FIELDS` 里有它），值可以是 `null` ——
   * 与 `cost` / `latency` 同一条纪律：`null` 表示「没人标过」，而**键不见了**表示「忘了写」，
   * 两者在报告里必须能分辨。**不给缺省值**：没有一处代码会把 `null` 改成 `readable`。
   *
   * 什么叫「可读」、判断者是谁、哪些轮次不进分母：见 `HUMAN_READABILITY_VALUES` 与
   * `BenchmarkReadability` 的定义处（口径不是实现细节，所以写在契约里而不是报告渲染里）。
   */
  humanReadability: HumanReadability | null
}

/**
 * 每题最多几轮：按 `(mode, caseId)` 计：两种模式是两次独立评测（一次离线回归、一次真实模型），
 * 各自上限`MAX_ROUNDS_PER_CASE`。
 */
export const MAX_ROUNDS_PER_CASE = 3

/**
 * 抽取层里 **residue（没被可靠解析的子句）** 在 `evidence[].status` 上用的记号。
 *
 * **单源**：`run.test.ts` 构造 residue 证据时用它，`report.ts` 统计覆盖率时也用它 ——
 * 不然"哪条算 residue"就会有两份判断。
 */
export const EXTRACTION_RESIDUE_STATUS = "unverified"

/**
 * **题设覆盖率**：变成给定义的子句 ÷（给定义 + residue）。
 *
 * 口径写在这里，因为**这是本仓自己的定义**，不是行业标准：
 * - 只看**抽取层**（见证层的 evidence 讲的是候选，不是子句）；
 * - `not_measured` 的轮次不进统计；
 * - 一条子句都没读到（`total === 0`）时 `rate` 是 **`null` 而不是 0** ——
 *   "没读到任何子句"与"读到的全都核验不了"是两件事。
 */
/**
 * **抽取率（题级）**：至少抽出一条给定义的题数 ÷ 总题数。
 *
 * **与 `BenchmarkPremiseCoverage` 不是一回事**，所以两个名字分开、定义各写一遍：
 * - 这一条是**题级**的 —— "这道题有没有读懂"（分子是题数）；
 * - `premiseCoverage` 是**子句级**的 —— "读出来的子句里有多少真的落成了给定义"（分子是子句数）。
 *
 * 一道题可以"读懂了但有 5 条子句没核验"，也可以"一条都没读懂" —— 两个比率会给出不同答案，
 * 混成一个数就会把"没读懂"与"读懂了但没核验"说成同一件事。
 *
 * `total === 0` 时 `rate` 是 `null`（没有题就没有率），不是 0。
 */
export interface BenchmarkExtractionRate {
  covered: number
  total: number
  rate: number | null
}
export interface BenchmarkPremiseCoverage {
  obligations: number
  residue: number
  rate: number | null
}
/**
 * **可读性标注的计数**（一组自己的分母）。
 *
 * - `total`：这一组里**有对象可读**的轮次数（= 分母）。`not_measured` / `error` **不进**：
 *   它们没有「模型给的那段东西」，拿它们当分母是在给一个不存在的对象打分；
 * - `annotated` / `unannotated`：标过的 / 没标的（「未标注」是一个**状态**，不是一个分数）；
 * - `byValue`：三值各自几条（「各自几比几」）；
 * - `readableRate`：`readable` 条数 ÷ **已标注**条数。**分母为 0（一条都没标）时是 `null`，
 *   不是 `0`** —— 若拿"有对象的条数"当分母，没人标注时会算出 `0`，而它读起来就是
 *   「可读性 0 分」。这两件事必须可分辨（本批做完的真实状态就是「已标注 = 0」）。
 */
export interface BenchmarkReadabilityGroup {
  group: ReadabilityGroup
  total: number
  annotated: number
  unannotated: number
  byValue: Record<HumanReadability, number>
  readableRate: number | null
}
/** 整批的标注计数（各组恒在，顺序固定；见 `readability()` 的注释）。 */
export interface BenchmarkReadability {
  groups: BenchmarkReadabilityGroup[]
  total: number
  annotated: number
  unannotated: number
}
export interface BenchmarkModeReport {
  runs: BenchmarkRun[]
  byStatus: Record<string, number>
  byLayer: Record<string, number>
  premiseCoverage: BenchmarkPremiseCoverage
  extractionRate: BenchmarkExtractionRate
  readability: BenchmarkReadability
}

export interface BenchmarkReport {
  deterministicLocal: BenchmarkModeReport
  realProvider: BenchmarkModeReport & { measured: number; notMeasured: number }
}

export class BenchmarkReportError extends Error {
  constructor(problems: readonly string[]) {
    super(`运行记录不合法（${problems.length} 处）：\n- ${problems.join("\n- ")}`)
    this.name = "BenchmarkReportError"
  }
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function countByStatus(runs: readonly BenchmarkRun[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const run of runs) counts[run.status] = (counts[run.status] ?? 0) + 1
  return counts
}

function countByLayer(runs: readonly BenchmarkRun[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const run of runs) counts[run.layer] = (counts[run.layer] ?? 0) + 1
  return counts
}

function extractionRate(runs: readonly BenchmarkRun[]): BenchmarkExtractionRate {
  // 只看抽取层、只算跑过的轮次；**按题去重**（同一题跑多轮不该把分母撑大）。
  const extraction = runs.filter((run) => run.layer === "extraction" && run.status !== "not_measured")
  const caseIds = [...new Set(extraction.map((run) => run.caseId))]
  const covered = new Set(extraction.filter((run) => run.status !== "empty").map((run) => run.caseId))
  return { covered: covered.size, total: caseIds.length, rate: caseIds.length === 0 ? null : covered.size / caseIds.length }
}
function premiseCoverage(runs: readonly BenchmarkRun[]): BenchmarkPremiseCoverage {
  const extraction = runs.filter((run) => run.layer === "extraction" && run.status !== "not_measured")
  let obligations = 0
  let residue = 0
  for (const run of extraction) {
    for (const entry of run.evidence) {
      if (entry.status === EXTRACTION_RESIDUE_STATUS) residue += 1
      else obligations += 1
    }
  }
  const total = obligations + residue
  return { obligations, residue, rate: total === 0 ? null : obligations / total }
}

/**
 * **这一轮有没有「要读的那段东西」**，有的话属于哪一组；没有就返回 `null`。
 *
 * 两个条件都要看，缺一个就会把分母算错：
 * - **层**：只有 `planning` 层有「模型给出的那段东西」。见证层的词表里**也有** `clarification`
 *   （`BENCHMARK_STATUSES_BY_LAYER.witness`），但那条记录没有任何正文（CLI 那一路不经过模型）
 *   —— 只按 `status` 分组会把"没有对象"的轮次算进"问法清不清楚"的分母；
 * - **结局**：`not_measured` / `error` 不在 `HUMAN_READABILITY_GROUPS` 的映射里（没跑 / 跑挂了，
 *   没有对象可读）。
 *
 * **导出它**是为了让界面用**同一份**判据决定「这一条要不要给标注按钮」：
 * 界面自己再写一遍（例如只看 `status`）会造出"有按钮但对象不存在"或"有对象却标不了"，
 * 而那种分叉在这里没有第二个判据可以对照。
 */
export function readabilityGroupFor(run: Pick<BenchmarkRun, "layer" | "status">): ReadabilityGroup | null {
  if (run.layer !== "planning") return null
  switch (run.status) {
    case "planned": return "plan"
    case "clarification": return "clarification"
    case "rejected": return "rejected"
    default: return null
  }
}

/**
 * **可读性标注的计数**（口径见 `BenchmarkReadabilityGroup`）。
 *
 * **三组恒在、顺序固定**（`HUMAN_READABILITY_GROUPS` 的顺序），空组**不折叠**：
 * 「这一组没有轮次」与「这一组还没人标」是两种不同的状态，折叠掉空组会让两者长得一样
 *（与 `premiseCoverage` 在 `total === 0` 时仍返回 `{0, 0, null}` 同一条纪律）。
 */
function readability(runs: readonly BenchmarkRun[]): BenchmarkReadability {
  const groups = HUMAN_READABILITY_GROUPS.map((group): BenchmarkReadabilityGroup => {
    const members = runs.filter((run) => readabilityGroupFor(run) === group)
    const annotated = members.filter((run) => run.humanReadability !== null)
    const byValue: Record<HumanReadability, number> = { readable: 0, partly: 0, unreadable: 0 }
    for (const run of annotated) byValue[run.humanReadability as HumanReadability] += 1
    return {
      group,
      total: members.length,
      annotated: annotated.length,
      unannotated: members.length - annotated.length,
      byValue,
      // 分母是**已标注**的条数：一条都没标 ⇒ `null`（不是 0，不是拿别人的标注算出来的数）。
      readableRate: annotated.length === 0 ? null : byValue.readable / annotated.length
    }
  })
  const total = groups.reduce((sum, entry) => sum + entry.total, 0)
  const annotated = groups.reduce((sum, entry) => sum + entry.annotated, 0)
  return { groups, total, annotated, unannotated: total - annotated }
}
/**
 * 校验一批运行记录并分组。
 *
 * @param where 出错时点名的位置。
 */
export function buildBenchmarkReport(runs: readonly unknown[], where = "运行记录"): BenchmarkReport {
  const problems: string[] = []
  const accepted: BenchmarkRun[] = []

  for (const [index, raw] of runs.entries()) {
    const label = `${where} 第 ${index + 1} 条`
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      problems.push(`${label} 必须是一个对象`)
      continue
    }
    const record = raw as Record<string, unknown>

    // ① 必需字段必须"在"（`in` 判存在性，不是判真假 —— `null` 是合法值）。
    const missing = BENCHMARK_RUN_REQUIRED_FIELDS.filter((field) => !(field in record))
    if (missing.length > 0) {
      problems.push(`${label} 缺少必需字段：${missing.join("、")}（"没测"要写显式的 null，不能删掉这个键）`)
      continue
    }
    // ② 模式必须标识。
    if (!BENCHMARK_MODES.includes(record.mode as BenchmarkMode)) {
      problems.push(`${label} 的 mode「${String(record.mode)}」未标识：只能是 ${BENCHMARK_MODES.join(" / ")} —— 两种模式混报就是拿离线回归冒充模型准确率`)
      continue
    }
    const mode = record.mode as BenchmarkMode
    // ②' 层也必须标识：每一层有自己的结局词表，跨层用词会被拒（拿见证词描述抽取层是范畴错误）。
    if (!BENCHMARK_LAYERS.includes(record.layer as BenchmarkLayer)) {
      /**
       * 这句刻意不点名"哪两层"：加层之前它写的是"见证层的结局词描述不了抽取层"，于是加进第三层之后，那句话读起来像"只有这两层"。层名清单已经由
       * `${BENCHMARK_LAYERS.
       */
      problems.push(`${label} 的 layer「${String(record.layer)}」未标识：只能是 ${BENCHMARK_LAYERS.join(" / ")} —— 每一层有自己的结局词表，跨层用词会被拒`)
      continue
    }
    const layer = record.layer as BenchmarkLayer
    if (!BENCHMARK_STATUSES_BY_LAYER[layer].includes(record.status as BenchmarkRunStatus)) {
      problems.push(`${label} 在 ${layer} 层里的 status「${String(record.status)}」不在词表里：${BENCHMARK_STATUSES_BY_LAYER[layer].join(" / ")}`)
      continue
    }
    const status = record.status as BenchmarkRunStatus
    /**
     * **人工可读性**：只能是三值之一，或**显式的 `null`（= 未标注）**。
     *
     * 这里刻意**不给缺省值**：`undefined` / 空串 / 拼错的值 / 布尔都不会被"顺手"当成某个值。
     * 漏写这个键由上面那条必需字段检查点名（「没标」与「忘了写」必须能分辨）。
     */
    const humanReadability = record.humanReadability
    if (humanReadability !== null && !HUMAN_READABILITY_VALUES.includes(humanReadability as HumanReadability)) {
      problems.push(`${label} 的 humanReadability「${String(humanReadability)}」不是合法标注：只能是 ${HUMAN_READABILITY_VALUES.join(" / ")}，或显式的 null（= 未标注，不是缺省值）`)
      continue
    }
    if (typeof record.seed !== "number" || !Number.isFinite(record.seed)) {
      problems.push(`${label} 的 seed 必须是有限数`)
      continue
    }
    /**
     * `real_provider` 要说得出 provider / model —— **除非这一轮什么都没测**。
     * 那样写 `null` 才是诚实的：没有凭据时逼出一个模型名字，等于伪造"这轮用了什么"。
     */
    if (mode === "real_provider" && status !== "not_measured" && (!nonEmptyString(record.provider) || !nonEmptyString(record.model))) {
      problems.push(`${label} 是 real_provider，provider / model 必须是非空字符串（这正是在测什么模型；确实没测就写 status: not_measured）`)
      continue
    }
    // ③ claim 必须有证据；唯一的例外是"这一轮什么都没测"。
    if (!Array.isArray(record.evidence)) {
      problems.push(`${label} 的 evidence 必须是数组`)
      continue
    }
    const evidence = record.evidence as unknown[]
    if (status !== "not_measured") {
      if (evidence.length === 0) {
        problems.push(`${label} 的 evidence 是空的：除了 not_measured，每一轮都必须给出"凭什么这么说"`)
        continue
      }
      const incomplete = evidence.filter((entry) => {
        if (entry === null || typeof entry !== "object") return true
        const candidate = entry as Record<string, unknown>
        return !nonEmptyString(candidate.claim) || !nonEmptyString(candidate.status) || !nonEmptyString(candidate.evidence)
      })
      if (incomplete.length > 0) {
        problems.push(`${label} 有 ${incomplete.length} 条 claim 缺证据：每条都要有非空的 claim / status / evidence`)
        continue
      }
    }

    try {
      assertNoSecrets(JSON.stringify(record), label)
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
      continue
    }

    accepted.push({
      caseId: record.caseId as string,
      provider: nonEmptyString(record.provider) ? record.provider : null,
      model: nonEmptyString(record.model) ? record.model : null,
      seed: record.seed,
      mode,
      layer,
      status,
      evidence: evidence as BenchmarkEvidenceEntry[],
      cost: (record.cost ?? null) as BenchmarkRun["cost"],
      latency: (record.latency ?? null) as BenchmarkRun["latency"],
      // 上面已经把这一个字段校验成"三值之一或 null"，所以这里**是**转换而不是补缺省值。
      humanReadability: humanReadability as HumanReadability | null
    })
  }

  if (problems.length > 0) throw new BenchmarkReportError(problems)

  /**
 * 每题最多 `MAX_ROUNDS_PER_CASE` 轮。放在形状校验之后：
   * 形状问题先报，读者才不会被"轮数超限"引开。
   */
  const roundsByKey = new Map<string, number>()
  for (const run of accepted) {
    const key = `${run.mode}\u0000${run.caseId}`
    roundsByKey.set(key, (roundsByKey.get(key) ?? 0) + 1)
  }
  const overCap = [...roundsByKey.entries()].filter(([, count]) => count > MAX_ROUNDS_PER_CASE)
  if (overCap.length > 0) {
    throw new BenchmarkReportError(overCap.map(([key, count]) => {
      const [mode, caseId] = key.split("\u0000")
      return `${caseId} 在 ${mode} 下记了 ${count} 轮，超过上限 ${MAX_ROUNDS_PER_CASE}（否则聚合数字失去可比性）`
    }))
  }
  const local = accepted.filter((run) => run.mode === "deterministic_local")
  const real = accepted.filter((run) => run.mode === "real_provider")
  return {
    deterministicLocal: {
      runs: local,
      byStatus: countByStatus(local),
      byLayer: countByLayer(local),
      premiseCoverage: premiseCoverage(local),
      extractionRate: extractionRate(local),
      readability: readability(local)
    },
    realProvider: {
      runs: real,
      byStatus: countByStatus(real),
      byLayer: countByLayer(real),
      premiseCoverage: premiseCoverage(real),
      extractionRate: extractionRate(real),
      readability: readability(real),
      measured: real.filter((run) => run.status !== "not_measured").length,
      notMeasured: real.filter((run) => run.status === "not_measured").length
    }
  }
}
