import type { ClaimEvidenceStatus } from "../claimEvidence"
import { evidenceStatusWithProof, PROOF_ARTIFACT_VERSION, proofInputHash, type ProofArtifact, type ProofCheckStatus, type ProofExpectation, type ProofInput, type ProofVerification, type ProofVerifyOptions } from "./proofArtifact"
import type { ProofGoalKind } from "./proofGoals"

/**
 * Lean 4 证明后端适配器：这一层的唯一职责是：把一条已经分类好的几何目标，翻译成一条 Lean 命题，跑 Lean，用 axioms
 * 报告判定"它到底证明了没有"，然后产出 `ProofArtifact`。
 */

// ---------------------------------------------------------------- IR 侧的形状

/** 一条直线：**两个点名点**。方向的取法是"第二个减第一个"（与几何习惯一致）。 */
export interface Lean4NamedLine {
  first: string
  second: string
}

/**
 * `perpendicular` 目标类要的东西。
 *
 * `planePoints` 是**列进这个平面的点**（至少要三个 —— 少于此模板生成不出子空间，
 * 会**如实拒绝**，不是猜一个平面出来）。
 */
export interface Lean4PerpendicularGoal {
  lineA: Lean4NamedLine
  planePoints: readonly string[]
  lineB: Lean4NamedLine
}

/** `linePlanePerpendicular` 目标类要的东西（判定定理那一半）。 */
export interface Lean4LinePlanePerpendicularGoal {
  line: Lean4NamedLine
  planeLines: readonly [Lean4NamedLine, Lean4NamedLine]
}

/** 适配器的输入：**已经分类好**的一条几何目标 + 它的绑定信息。 */
export interface Lean4ProofGoalInput {
  /** 题设原话。**进哈希，不进命题**。 */
  prompt: string
  /** 这条 claim 的原话。**进哈希，不进命题**。 */
  claimSourceText: string
  /** 这条 goal 属于哪一类（`proofGoals.ts` 的封闭词表）。今天支持 `"perpendicular"` / `"linePlanePerpendicular"` / `"tangentSlope"`。 */
  goalKind: ProofGoalKind | string
  /** 系统替用户定的假设。**进哈希（R51），不进命题**（见文件头"哪些字段参与了翻译"）。 */
  assumptions?: readonly string[]
  /** 后端给出的证明正文（草稿）。**原样照抄进命题文件的 `:= by` 那一段**。 */
  proof: string
  perpendicular?: Lean4PerpendicularGoal
  linePlanePerpendicular?: Lean4LinePlanePerpendicularGoal
  tangentSlope?: Lean4TangentSlopeGoal
  lineInPlane?: Lean4LineInPlaneGoal
}

/**
 * `lineInPlane` 目标类要的东西：它证的是那一步 「平面内两点的连线仍在这个平面内」：`D`、`E` 都在平面 `ABC` 里
 * ⇒方向向量 `E - D` 落在由 `B - A`、`C - A` 张成的那个子空间里。
 */
export interface Lean4LineInPlaneGoal {
  /** 那条要证明"落在平面内"的线（`first` = D、`second` = E，结论是 `E - D` 在平面内）。 */
  line: Lean4NamedLine
  /** 那个平面的点名（至少三个：第一个是基点，另两点给出两个方向）。 */
  planePoints: readonly string[]
}

/** `tangentSlope` 目标类要的东西。 */
export interface Lean4TangentSlopeGoal {
  /** 题面里那条曲线的名字（`f` / `g` …）—— **进命题**（作为那个函数变量）。 */
  functionName: string
}

// ---------------------------------------------------------------- Lean 源码生成

/**
 * **允许出现在 axioms 报告里的公理**（控制器实测：真证明落在前三个上）。
 *
 * 这三个是 Lean/mathlib 的标准公理：`propext`（命题外延）、`Classical.choice`（选择公理）、
 * `Quot.sound`（商类型的相等）。
 *
 * **⚠️ 绝不要把它写成空列表**：那样连**真**证明都会被自己拒掉 ——
 * 那是一个"会静默把所有证明判失败"的坑（看起来像"后端不行"，实际是白名单写错了）。
 *
 * `sorryAx` 是"空洞证明"的标记，**不在**这里，也永远不会进来。
 */
export const LEAN4_ALLOWED_AXIOMS: readonly string[] = ["propext", "Classical.choice", "Quot.sound"]

/** 一次 Lean 调用的结局。**与产物里的 `status` 同一个词表**（不多不少四个结局）。 */
export interface Lean4RunResult {
  /** 进程退出码；被信号杀掉或根本没起来时为 `null`。 */
  exitCode: number | null
  stdout: string
  stderr: string
  /** 墙钟耗时（毫秒）。 */
  durationMs: number
  /**
   * 跑这次用的那个二进制的版本串：为什么放在运行结果里而不是 options 里：版本串只有真正起进程的那一层知道（桌面命令问一次 `lake
   * env lean --version`），而调用方在发起运行之前不可能知道它。
   */
  backendVersion?: string | null
  /** 命中了进程级墙钟上限（**不是** Lean 自己的 heartbeats 超时）。 */
  timedOut: boolean
  /** 根本没有可用的 Lean 可执行文件 ⇒ "后端不可用"，**不是**"证明失败"。 */
  unavailableReason?: string
}

export interface Lean4RunRequest {
  /** 传给 Lean 的文件内容。 */
  source: string
  /** Lean 可执行文件（绝对路径；由 `resolveLean4Toolchain` 给出）。 */
  leanPath: string
  /** `lake` 可执行文件；给了就用 `lake env lean`（让 `import Mathlib` 能被解析）。 */
  lakePath: string | null
  /** 工作目录（仓内那个小 Lean 工程；`lake` 要在工程里跑）。 */
  projectDir: string
  /** 进程级墙钟上限（毫秒）。 */
  timeoutMs: number
  /** 便于测试注入（真实实现落在一个 Node-only 的 runner 里）。 */
  signal?: AbortSignal
}

/** 怎么跑一次 Lean。**可注入** —— 这是"判据能在没有工具链的 CI 上跑"的落点。 */
export type Lean4Runner = (request: Lean4RunRequest) => Promise<Lean4RunResult>

// ---------------------------------------------------------------- axioms 判据

export interface Lean4AxiomReport {
  /** 报告里点名的定理名（应当等于我们生成的那个唯一名字）。 */
  queryName: string
  /** 解析出的公理名（按报告顺序）。 */
  axioms: readonly string[]
  /** 命中了"不依赖任何公理"那句话（此时 `axioms` 是空数组）。 */
  reportedNoAxioms: boolean
  /** 最终判定：`true` 才允许把产物写成 `verified`。 */
  passed: boolean
  /** 拒绝原因（`passed` 为 `true` 时是 `null`）。 */
  rejection: string | null
}

/** 生成的那个唯一定理名 —— 解析 `#print axioms` 的报告时要用它**精确**匹配。 */
export function lean4TheoremName(spec: Lean4GeneratedStatement): string {
  return spec.theoremName
}

const DEPENDS_ON_AXIOMS = /^'([^']+)' depends on axioms: \[(.*)\]$/
const NO_AXIOMS = /^'([^']+)' does not depend on any axioms$/

/**
 * **把 `#print axioms <本定理>` 的输出解析成结构化判定**（fail-closed）。
 *
 * 三条判据，缺一条都不够：
 *
 * 1. **必须看到那条定理的报告**（`queryName` 逐字匹配）。没看到 = 没有证据 ⇒ 拒。
 *    （这条挡的是"Lean 因为别的错没跑到 `#print`,`grep sorry 没找到" ⇒ 看起来没事"。）
 * 2. **报告里的公理必须全部在白名单里**。`sorryAx` 与任何表外名字（含**用户自定义的 `axiom`**）⇒ 拒。
 * 3. **报告必须能被解析**。多一行、少一个括号、名字不一样 ⇒ 拒。
 *
 * **绝不**用"grep 里没有 `sorry` 这个词"当判据：那是文本级否定，`sorry` 换个写法、或者用
 * `axiom` 绕过去，它就失效了 —— 而 `#print axioms` 问的是**内核真正依赖了什么**，
 * 那是 `sorry` / `axiom` 都躲不掉的一条路。
 */
export function checkAxiomsReport(stdout: string, queryName: string): Lean4AxiomReport {
  const lines = stdout.split(/\r?\n/)
  const own = lines
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`'${queryName}'`))

  if (own.length === 0) {
    return {
      queryName,
      axioms: [],
      reportedNoAxioms: false,
      passed: false,
      rejection: `Lean 的输出里没有 '${queryName}' 的 axioms 报告 —— 没有证据不等于没有公理（fail-closed）。`
    }
  }
  if (own.length > 1) {
    return {
      queryName,
      axioms: [],
      reportedNoAxioms: false,
      passed: false,
      rejection: `'${queryName}' 出现了 ${own.length} 条 axioms 报告，无法判断哪一条算数。`
    }
  }
  const line = own[0]!
  const noAxioms = NO_AXIOMS.exec(line)
  if (noAxioms !== null) {
    return { queryName, axioms: [], reportedNoAxioms: true, passed: true, rejection: null }
  }
  const depends = DEPENDS_ON_AXIOMS.exec(line)
  if (depends === null || depends[1] !== queryName) {
    return {
      queryName,
      axioms: [],
      reportedNoAxioms: false,
      passed: false,
      rejection: `'${queryName}' 的 axioms 报告不是可识别的形状：${line}`
    }
  }
  const axioms = depends[2]!
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  if (axioms.length === 0) {
    // `depends on axioms: []` —— 形状像是"没有公理"，但它**不是** Lean 的那句话。
    // 不认识的形状一律拒（fail-closed），免得将来某种输出变体把这条判据绕过去。
    return {
      queryName,
      axioms,
      reportedNoAxioms: false,
      passed: false,
      rejection: `'${queryName}' 的报告写了空公理列表，但用的不是 Lean 的标准说法 —— 不认识的形状不当作证据。`
    }
  }
  const offList = axioms.filter((axiom) => !LEAN4_ALLOWED_AXIOMS.includes(axiom))
  if (offList.length > 0) {
    return {
      queryName,
      axioms,
      reportedNoAxioms: false,
      passed: false,
      rejection: `'${queryName}' 依赖表外公理 [${offList.join(", ")}]（白名单：${LEAN4_ALLOWED_AXIOMS.join(", ")}）—— ${
        offList.includes("sorryAx") ? "`sorryAx` 意味着这条证明是空的。" : "表外公理一律拒。"
      }`
    }
  }
  return { queryName, axioms, reportedNoAxioms: false, passed: true, rejection: null }
}

/**
 * **一个目标类生成出来的东西**（`perpendicular` 与 `linePlanePerpendicular` 共用这个形状）。
 *
 * 原来是按第一个类命名（`Lean4PerpendicularSpec`）；加第二个类时**改名**而不是复制一份 ——
 * 复制会让"两类共用同一套绑定语义"这件事在类型上悄悄分叉。
 */
interface Lean4GeneratedStatement {
  theoremName: string
  /** 生成出来的完整 Lean 文件内容。 */
  source: string
  /**
   * 这条命题**原文**（进 `proofInputHash` 的 `statement` 那一栏，R56 绑的就是它）。
   * **它是"我们证了哪一条命题"这件事的唯一权威记录** —— 模板一改，它就变，哈希必然失配。
   */
  statement: string
}

/** 让生成的名字不会撞上 mathlib 里的东西，也不会撞上一次运行里的别的定理。 */
export const LEAN4_THEOREM_NAME = "draw_perpendicular_goal"

/** 生成文件里那三个名字：两个差向量的简写，以及"落在子空间里"那个假设。 */
export const LEAN4_BINDER_NAMES: readonly string[] = ["hu", "hv"]

/**
 * **第二个目标类的定理名**。与 `LEAN4_THEOREM_NAME` **必须不同**（有用例钉住）：
 * 两类如果共用一个名字，那么"第一类的一条真报告"就能让第二类的目标升到 `formally_proved` ——
 * 而它证的根本不是同一条命题。这是 `checkAxiomsReport` 里"名字逐字对上"那条判据的**前提**。
 */
export const LEAN4_LINE_PLANE_PERPENDICULAR_THEOREM_NAME = "draw_line_plane_perpendicular_goal"

/** **第三个目标类的定理名**（切线/导数）。同样**必须与另两个不同**。 */
export const LEAN4_TANGENT_SLOPE_THEOREM_NAME = "draw_tangent_slope_goal"

/** **第四个目标类的定理名**（线在平面内）。同样必须与另三个不同。 */
export const LEAN4_LINE_IN_PLANE_THEOREM_NAME = "draw_line_in_plane_goal"

/** 第二个目标类生成文件里的**两个前提名**（导出给用例交叉核对，与 `LEAN4_BINDER_NAMES` 同理）。 */
export const LEAN4_LINE_PLANE_PERPENDICULAR_BINDER_NAMES: readonly string[] = ["h1", "h2"]

function assertPointName(what: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_']*$/.test(value)) {
    throw new Error(`${what} 必须是 Lean 能接受的点名（字母/数字/下划线，且不以数字开头），实际是：${String(value)}`)
  }
}

/**
 * **IR → Lean 命题的模板**（这个函数**就是**文件头那张表）。
 *
 * 它做三件事，一件都不多：
 * 1. 校验点名能被 Lean 接受（**在拼字符串之前**，免得把病态输入变成奇怪的编译错误）；
 * 2. 把 `planePoints` 的前三个点变成子空间 `D` 的生成元（`span {p2 - p1, p3 - p1}`）；
 * 3. 把两条线的差向量写成命题的 `u` / `v`。
 *
 * **抛异常**是**有意**的：输入不合法（点名不像点名、平面点少于三个）属于**调用方的错误**，
 * 不是"证明失败"。这两件事在证据状态上完全不同（一个是 bug，一个是没证出来），
 * 所以不把它们压成同一个返回值。
 *
 * `maxHeartbeats` 写在文件最前面：它是**后端自带的确定性预算**（十栏 `timeoutPolicy` 的①）。
 */
export function buildPerpendicularStatement(input: Lean4ProofGoalInput, maxHeartbeats: number): Lean4GeneratedStatement {
  const goal = input.perpendicular
  if (goal === undefined) {
    throw new Error("perpendicular 目标类必须给出 perpendicular: { lineA, planePoints, lineB }（模板缺了它就无从生成命题）。")
  }
  const planePoints = goal.planePoints
  if (planePoints.length < 3) {
    throw new Error(`平面至少要有三个点才能生成方向子空间，实际给了 ${planePoints.length} 个。`)
  }
  assertPointName("lineA.first", goal.lineA.first)
  assertPointName("lineA.second", goal.lineA.second)
  assertPointName("lineB.first", goal.lineB.first)
  assertPointName("lineB.second", goal.lineB.second)
  for (const point of planePoints) assertPointName("planePoints 的每一项", point)

  const [p1, p2, p3] = planePoints as readonly [string, string, string]
  // 点只是占位符：它们的**坐标无关紧要**（命题是关于任意内积空间的），
  // 所以这里给每个点一个 `E` 上的变量，只用到"哪两个点是同一个点"这件事。
  const pointNames = new Set<string>([goal.lineA.first, goal.lineA.second, goal.lineB.first, goal.lineB.second, p1, p2, p3])
  const pointParams = [...pointNames].map((name) => `(${name} : E)`).join(" ")

  const u = `(${goal.lineA.second} - ${goal.lineA.first})`
  const v = `(${goal.lineB.second} - ${goal.lineB.first})`
  const dSpan = `Submodule.span ℝ ({${p2} - ${p1}, ${p3} - ${p1}} : Set E)`

  const statement = [
    `theorem ${LEAN4_THEOREM_NAME} {E : Type*} [NormedAddCommGroup E] [InnerProductSpace ℝ E]`,
    `    ${pointParams} (hu : ${u} ∈ (${dSpan})ᗮ) (hv : ${v} ∈ ${dSpan}) :`,
    `    inner ℝ ${u} ${v} = 0`
  ].join("\n")

  return { theoremName: LEAN4_THEOREM_NAME, ...assembleSource(statement, LEAN4_THEOREM_NAME, input.proof, maxHeartbeats, LEAN4_INNER_PRODUCT_IMPORT) }
}

/** 把 `statement` + 正文拼成一份可交给 Lean 的文件（三个目标类共用这一段）。 */
function assembleSource(
  statement: string,
  theoremName: string,
  proof: string,
  maxHeartbeats: number,
  importLine: string,
  prelude: readonly string[] = []
): { source: string; statement: string } {
  const source = [
    "-- 由 @draw/agent-core 的 Lean 4 适配器生成（N5b）。**每次运行都是新的临时文件**，不进仓库树。",
    importLine,
    ...prelude,
    "",
    `set_option maxHeartbeats ${Math.max(0, Math.floor(maxHeartbeats))}`,
    "",
    statement,
    `  := by`,
    // 证明正文**原样照抄**：适配器不解释、不改写、不"修一下"。
    ...proof.split(/\r?\n/).map((line) => `  ${line}`),
    "",
    `-- 结构化判据：问内核"这条定理到底依赖什么"。`,
    `-- ` + "`sorry` / `axiom` 都只是 warning + exit 0，所以退出码在这里不算数。",
    `#print axioms ${theoremName}`,
    ""
  ].join("\n")
  return { source, statement }
}

/** 前两类共用的那条窄 import（实测：整包 `Mathlib` 要慢约 4 倍）。 */
export const LEAN4_INNER_PRODUCT_IMPORT = "import Mathlib.Analysis.InnerProductSpace.Orthogonal"

/** 第三类（切线/导数）的 import —— **换了一座数学塔**，所以是另一条。 */
export const LEAN4_TANGENT_SLOPE_IMPORT = "import Mathlib.Analysis.Calculus.Deriv.Slope"

/** 两条点名线的**共用点**（用来把"相交"这件事从输入里读出来）。 */
function sharedPointNames(a: Lean4NamedLine, b: Lean4NamedLine): string[] {
  const inA = new Set([a.first, a.second])
  return [b.first, b.second].filter((name) => inA.has(name))
}

/** 第二个目标类：线 ⊥ 面（判定定理那一半）的模板：生成的就是这个形状。 */
export function buildLinePlanePerpendicularStatement(input: Lean4ProofGoalInput, maxHeartbeats: number): Lean4GeneratedStatement {
  const goal = input.linePlanePerpendicular
  if (goal === undefined) {
    throw new Error("linePlanePerpendicular 目标类必须给出 linePlanePerpendicular: { line, planeLines }（模板缺了它就无从生成命题）。")
  }
  const [lineA, lineB] = goal.planeLines
  if (lineA === undefined || lineB === undefined) {
    throw new Error("linePlanePerpendicular 需要平面内**两条**相交直线（`planeLines` 恰好两项）。")
  }
  assertPointName("line.first", goal.line.first)
  assertPointName("line.second", goal.line.second)
  for (const [index, line] of goal.planeLines.entries()) {
    assertPointName(`planeLines[${index}].first`, line.first)
    assertPointName(`planeLines[${index}].second`, line.second)
  }

  /**
   * **"相交"只能从点名读出来** —— 两条平面线必须**恰好共用一个点名点**。
   *
   * 零个共用点 ⇒ 平行/异面，张不出平面；两个共用点 ⇒ 是**同一条**线写了两遍，
   * 那时其中一个前提是多余的、而"两条相交线"这件事根本没给。两种都**抛**。
   */
  const shared = sharedPointNames(lineA, lineB)
  if (shared.length === 0) {
    throw new Error(
      `linePlanePerpendicular 的两条平面线必须**相交**（共用一个点名点）：收到 [${lineA.first}${lineA.second}] 与 [${lineB.first}${lineB.second}]，没有共点 —— 两条平行/异面的线张不出平面，判定定理的前提不成立。`
    )
  }
  if (shared.length > 1) {
    throw new Error(
      `linePlanePerpendicular 的两条平面线是同一条线（共点 ${shared.join(" / ")}）—— 那不是"两条相交直线"，其中一个前提是多余的。`
    )
  }
  // 两条平面线按"从共用点出发"的方向写：这样结论里的子空间就是由它们张成的那个平面。
  const vertex = shared[0] as string
  const tipOf = (line: Lean4NamedLine): string => (line.first === vertex ? line.second : line.first)
  const dirA = `${tipOf(lineA)} - ${vertex}`
  const dirB = `${tipOf(lineB)} - ${vertex}`

  const pointNames = new Set<string>([goal.line.first, goal.line.second, vertex, tipOf(lineA), tipOf(lineB)])
  const pointParams = [...pointNames].map((name) => `(${name} : E)`).join(" ")

  const u = `(${goal.line.second} - ${goal.line.first})`
  const dSpan = `Submodule.span ℝ ({${dirA}, ${dirB}} : Set E)`
  const [h1, h2] = LEAN4_LINE_PLANE_PERPENDICULAR_BINDER_NAMES as readonly [string, string]

  const statement = [
    `theorem ${LEAN4_LINE_PLANE_PERPENDICULAR_THEOREM_NAME} {E : Type*} [NormedAddCommGroup E] [InnerProductSpace ℝ E]`,
    `    ${pointParams} (${h1} : inner ℝ ${u} (${dirA}) = 0) (${h2} : inner ℝ ${u} (${dirB}) = 0) :`,
    `    ${u} ∈ (${dSpan})ᗮ`
  ].join("\n")

  return {
    theoremName: LEAN4_LINE_PLANE_PERPENDICULAR_THEOREM_NAME,
    ...assembleSource(statement, LEAN4_LINE_PLANE_PERPENDICULAR_THEOREM_NAME, input.proof, maxHeartbeats, LEAN4_INNER_PRODUCT_IMPORT)
  }
}

/** 第三个目标类：切线/导数的定义性质：生成的就是这个形状。 */
export function buildTangentSlopeStatement(input: Lean4ProofGoalInput, maxHeartbeats: number): Lean4GeneratedStatement {
  const goal = input.tangentSlope
  if (goal === undefined) {
    throw new Error("tangentSlope 目标类必须给出 tangentSlope: { functionName }（模板缺了它就无从生成命题）。")
  }
  // 函数名是**进命题**的那一个（作为函数变量），所以它必须像 Lean 标识符。
  if (typeof goal.functionName !== "string" || !/^[A-Za-z_][A-Za-z0-9_']*$/.test(goal.functionName)) {
    throw new Error(`函数名必须是 Lean 能接受的标识符（字母/数字/下划线，且不以数字开头），实际是：${String(goal.functionName)}`)
  }

  const statement = [
    `theorem ${LEAN4_TANGENT_SLOPE_THEOREM_NAME} {${goal.functionName} : ℝ → ℝ} {m x : ℝ} (h : HasDerivAt ${goal.functionName} m x) :`,
    `    Tendsto (slope ${goal.functionName} x) (nhdsWithin x {x}ᶜ) (𝓝 m)`
  ].join("\n")

  return {
    theoremName: LEAN4_TANGENT_SLOPE_THEOREM_NAME,
    ...assembleSource(statement, LEAN4_TANGENT_SLOPE_THEOREM_NAME, input.proof, maxHeartbeats, LEAN4_TANGENT_SLOPE_IMPORT, [
      "open Filter",
      "open scoped Topology"
    ])
  }
}

/** 第四个目标类：线在平面内：生成的就是这个形状。 */
export function buildLineInPlaneStatement(input: Lean4ProofGoalInput, maxHeartbeats: number): Lean4GeneratedStatement {
  const goal = input.lineInPlane
  if (goal === undefined) {
    throw new Error("lineInPlane 目标类必须给出 lineInPlane: { line, planePoints }（模板缺了它就无从生成命题）。")
  }
  if (goal.planePoints.length < 3) {
    throw new Error(`平面至少要有三个点才能生成方向子空间，实际给了 ${goal.planePoints.length} 个。`)
  }
  assertPointName("line.first", goal.line.first)
  assertPointName("line.second", goal.line.second)
  for (const point of goal.planePoints) assertPointName("planePoints 的每一项", point)

  const [p1, p2, p3] = goal.planePoints as readonly [string, string, string]
  const pointNames = new Set<string>([goal.line.first, goal.line.second, p1, p2, p3])
  const pointParams = [...pointNames].map((name) => `(${name} : E)`).join(" ")
  const dSpan = `Submodule.span ℝ ({${p2} - ${p1}, ${p3} - ${p1}} : Set E)`
  const first = goal.line.first
  const second = goal.line.second

  const statement = [
    `theorem ${LEAN4_LINE_IN_PLANE_THEOREM_NAME} {E : Type*} [NormedAddCommGroup E] [InnerProductSpace ℝ E]`,
    `    ${pointParams} (h1 : (${first} - ${p1}) ∈ ${dSpan}) (h2 : (${second} - ${p1}) ∈ ${dSpan}) :`,
    `    (${second} - ${first}) ∈ ${dSpan}`
  ].join("\n")

  return {
    theoremName: LEAN4_LINE_IN_PLANE_THEOREM_NAME,
    ...assembleSource(statement, LEAN4_LINE_IN_PLANE_THEOREM_NAME, input.proof, maxHeartbeats, LEAN4_INNER_PRODUCT_IMPORT)
  }
}

// ---------------------------------------------------------------- 结果 → 证据

/** Lean 一次运行的判定结果 —— **这就是"证明到底成没成"的唯一答案**。 */
export interface Lean4Judgement {
  status: ProofCheckStatus
  /** 给人看的说明（会原样进产物的 `result.detail`）。 */
  detail: string
  /** `verified` 时是 axioms 报告（空数组 = "不依赖任何公理"）；否则是 `null`。 */
  axioms: readonly string[] | null
}

/**
 * **按优先级判定一次 Lean 运行**（顺序本身是设计，不是随便排的）。
 *
 * 1. **后端不可用** ⇒ `unsupported`。这是"这台机器没装/没配上"，
 *    **不是**"证不出来" —— 两者对用户的意义完全不同，所以先用 `unavailableReason` 分流。
 * 2. **进程级墙钟超时**（`timedOut`）⇒ `timeout`。**不许**把被杀掉的那次算作通过，
 *    也不许拿半截输出当证据。
 * 3. **退出码非 0** ⇒ `failed`（编译错误等）。注意：**exit 0 完全不等于成功**，
 *    所以这里只是"快速失败"，真正的判定在第 5 步。
 * 4. **退出码 0 但没有 axioms 报告** ⇒ `failed`。这正是 `sorry`/`axiom` 会走到的路：
 *    它们 exit 0，所以**必须**靠报告缺失/表外公理把它们拦下来。
 * 5. **报告在白名单里** ⇒ `verified`（`axioms` 为空数组表示"不依赖任何公理"，同样通过）。
 * 6. 其余 ⇒ `failed`（表外公理，含 `sorryAx`）。
 *
 * `_proofText` 这个参数**刻意存在但不参与判定**：留在这里是为了让"正文本身不是判据"
 * 这件事在签名上就看得见（将来有人想加"正文里有 sorry 就拒"这种文本级判据时，
 * 会先读到这段注释：那是**弱**判据，`axiom` 绕得过去）。
 */
export function judgeLean4Run(run: Lean4RunResult, theoremName: string, _proofText: string): Lean4Judgement {
  if (run.unavailableReason !== undefined) {
    return { status: "unsupported", detail: `后端不可用：${run.unavailableReason}`, axioms: null }
  }
  if (run.timedOut) {
    return {
      status: "timeout",
      detail: `进程级墙钟超时（${run.durationMs} ms）：已杀进程，**不返回半成品证明**。`,
      axioms: null
    }
  }
  if (run.exitCode !== 0) {
    const diagnostics = [run.stderr, run.stdout].filter((text) => text.trim().length > 0).join("\n").trim()
    return {
      status: "failed",
      detail: `Lean 退出码 ${String(run.exitCode)}：编译/elaboration 失败。输出：${truncate(diagnostics, 1200)}`,
      axioms: null
    }
  }
  const report = checkAxiomsReport(run.stdout, theoremName)
  if (!report.passed) {
    return { status: "failed", detail: report.rejection ?? "axioms 报告未通过。", axioms: null }
  }
  return {
    status: "verified",
    detail:
      report.reportedNoAxioms
        ? "Lean 内核接受，且该定理不依赖任何公理。"
        : `Lean 内核接受，依赖的公理在白名单内：[${report.axioms.join(", ")}]。`,
    axioms: report.axioms
  }
}

function truncate(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…（已截断，共 ${text.length} 字符）`
}

// ---------------------------------------------------------------- 产物

export interface Lean4ProduceOptions {
  /** 怎么跑 Lean。**必填** —— 这个模块自己不起进程（理由见 `Lean4Runner`）。 */
  runner: Lean4Runner
  /** 仓内那个小 Lean 工程的位置（`lake` 要在它里面跑）。由调用方给，**不写死机器路径**。 */
  projectDir: string
  /** Lean 可执行文件；缺省（或找不到）时如实报"后端不可用"。 */
  toolchain?: { leanPath: string; lakePath: string | null } | null
  /**
   * 写进产物 `backend.version` 的**实测**版本串（调用方从 `lean --version` 拿到）。
   * **不猜**：证明的可信度挂在"哪个版本"上，所以这一栏必须来自实际那次运行的输出。
   * 缺省给一个**明显是占位**的串 —— 它绝不会出现在产物里（没有版本就没有 `verified`）。
   */
  backendVersion?: string
  /**
   * 这条 claim 的 id。**适配器不猜**：`claimId` 是调用方的事。
   * 缺省（或给空串）时**不构造产物** —— 一份不知道自己在给谁作证的产物没有意义。
   */
  claimId?: string
  /** 进程级墙钟上限（毫秒），缺省 180_000。 */
  timeoutMs?: number
  /** 写进生成文件的 `maxHeartbeats`，缺省 400_000（够证这条命题，又不是无限）。 */
  maxHeartbeats?: number
}

export interface Lean4ProduceResult {
  /** 产出的产物（**只有 `verified` 时才非 `null`**）。 */
  artifact: ProofArtifact | null
  judgement: Lean4Judgement
  /** 生成的那条命题原文（**无论成没成都有** —— 它是"我们证了什么"的记录，也是 R56 绑的东西）。 */
  statement: string
  /** 这次用的输入指纹（与 `statement` 一起构成绑定）。 */
  inputHash: string
  /** 原始运行结果（诊断用）。 */
  run: Lean4RunResult | null
}

/**
 * **适配器的主入口：一条已分类的目标 ⇒ 一份产物**（或者一次如实的失败）。
 *
 * 顺序是刻意的：
 *
 * 1. **先生成命题**（模板抛异常 = 调用方给错了东西 ⇒ 直接抛，不假装"证明失败"）。
 * 2. **算输入指纹**：`prompt + claimSourceText + goal + assumptions + statement`。
 *    **`statement` 必须在这里传** —— 少了它，R56 那条绑定就退回绑定前的强度
 *    （见文件头与报告里的"残余洞"一节）。
 * 3. **跑 Lean**（`runner` 是注入的：CI 上用假的，本地用真的）。
 * 4. **判 axioms**（`judgeLean4Run`）—— 这一步**没有**模型的份。
 * 5. `verified` 才构造产物；否则 `artifact: null` + 如实的状态。
 *
 * **`result.status` 用 `judge` 的结论**：后端说 `failed` 的产物**不是**"一份合格产物"，
 * 它的 `proof` 正文只在 `verified` 时才有意义。构造 `failed` 的产物是**错的** ——
 * 那会让一份没有证明的东西在磁盘上长得像"一份证明"。
 */
export async function produceLean4Artifact(input: Lean4ProofGoalInput, options: Lean4ProduceOptions): Promise<Lean4ProduceResult> {
  // 表外目标类在这里**抛**（"调用方搞错了"该有的反应）—— 分发表是唯一一处判这点的地方。
  const spec = specForGoalKind(input, options.maxHeartbeats ?? 400_000)
  const hashInput: ProofInput = {
    prompt: input.prompt,
    claimSourceText: input.claimSourceText,
    goal: input.goalKind,
    assumptions: input.assumptions,
    // ⚠️ **R56**：这一栏就是"我们证的是哪一条命题"。缺了它，模板一改弱，旧产物照样匹配。
    statement: spec.statement
  }
  const inputHash = proofInputHash(hashInput)

  const toolchain = options.toolchain ?? null
  const run = await options.runner({
    source: spec.source,
    leanPath: toolchain?.leanPath ?? "",
    lakePath: toolchain?.lakePath ?? null,
    projectDir: options.projectDir,
    timeoutMs: options.timeoutMs ?? 180_000
  })
  const judgement = judgeLean4Run(run, spec.theoremName, input.proof)

  const claimId = options.claimId ?? ""
  if (judgement.status !== "verified" || claimId.trim().length === 0) {
    // **没有 claimId 就不构造产物**：适配器不猜"这是在给谁作证"。
    // 这一支也覆盖掉"后端不可用/失败"那几种 —— 它们本来就不该产出产物。
    const detail = claimId.trim().length === 0 && judgement.status === "verified"
      ? "Lean 验过了，但调用方没有给 `claimId` —— 不知道这条产物是给哪一条 claim 作证的，所以不产出产物。"
      : judgement.detail
    return { artifact: null, judgement: { ...judgement, detail }, statement: spec.statement, inputHash, run }
  }

  const backendVersion = options.backendVersion ?? run.backendVersion ?? ""
  if (backendVersion.trim().length === 0) {
    return {
      artifact: null,
      judgement: { ...judgement, detail: "Lean 验过了，但调用方没有给实测的后端版本串 —— 没有版本的证明不算证明，所以不产出产物。" },
      statement: spec.statement,
      inputHash,
      run
    }
  }

  const artifact: ProofArtifact = {
    version: PROOF_ARTIFACT_VERSION,
    claimId,
    inputHash,
    backend: { name: LEAN4_BACKEND_NAME, version: backendVersion },
    proof: input.proof,
    result: { status: "verified", detail: judgement.detail }
  }
  return { artifact, judgement, statement: spec.statement, inputHash, run }
}

/** 这个适配器产出的产物里 `backend.name` 的取值（必须与十栏记录里那个名字**逐字**相同）。 */
export const LEAN4_BACKEND_NAME = "lean4"

// ---------------------------------------------------------------- 闭环

/** 一条真实目标走完整条路之后的读数。 */
export interface Lean4ClosedLoopOutcome {
  /** `evidenceStatusWithProof` 给出的证据状态 —— **验收判据看的就是这个**。 */
  status: ClaimEvidenceStatus
  verification: ProofVerification
  /** 生成的那条命题原文（R56 绑的东西，报告里要能读到）。 */
  statement: string
  inputHash: string
  judgement: Lean4Judgement
  run: Lean4RunResult | null
}

/** 这个适配器**声称覆盖**的目标类。**加一个必须显式改这里**（见文件头"覆盖范围"）。 */
export const LEAN4_SUPPORTED_GOAL_KINDS: readonly ProofGoalKind[] = ["perpendicular", "linePlanePerpendicular", "tangentSlope", "lineInPlane"]

/**
 * **目标类 → 模板**的分发表。
 *
 * 表外的类在这里**抛** —— 这是 `produceLean4Artifact` 的既有语义（"调用方搞错了"就该抛），
 * 与 `runLean4ClosedLoop` 的"表外 ⇒ 停在原地"是**两件事**（那个是"我们不支持这一类"的正常答案）。
 */
function specForGoalKind(input: Lean4ProofGoalInput, maxHeartbeats: number): Lean4GeneratedStatement {
  switch (input.goalKind) {
    case "perpendicular":
      return buildPerpendicularStatement(input, maxHeartbeats)
    case "linePlanePerpendicular":
      return buildLinePlanePerpendicularStatement(input, maxHeartbeats)
    case "tangentSlope":
      return buildTangentSlopeStatement(input, maxHeartbeats)
    case "lineInPlane":
      return buildLineInPlaneStatement(input, maxHeartbeats)
    default:
      throw new Error(
        `Lean 4 适配器今天只覆盖 ${LEAN4_SUPPORTED_GOAL_KINDS.map((kind) => `\`${kind}\``).join(" / ")} 这些目标类，收到「${String(input.goalKind)}」—— 表外目标不许悄悄走到这里。`
      )
  }
}

/**
 * **最小闭环**：题设/目标 → Lean 命题 → 跑 Lean → 检查 axioms → 产物 → `verifyProofArtifact`
 * ⇒ `evidenceStatusWithProof`。
 *
 * 三处刻意的设计：
 *
 * - **表外目标类在这里是"停在原地"，不是抛**。理由：一条 IR 目标落到这个函数上时，
 *   调用方要的是"这条路能不能把它升上去"这个答案；表外的答案是**不能**，
 *   而那是 `unsupported` 那条**已有**的状态词，不是异常。抛会把"我们不支持这一类"
 *   与"适配器有 bug"混成一件事故。`produceLean4Artifact`（更低层的入口）**仍然抛** ——
 *   那是"调用方搞错了"该有的反应。
 * - **`expectation` 由调用方给 `claimId`**（并给目标类），但 `inputHash` **由这一层算**
 *   （用与 `produceLean4Artifact` 同一个 `statement`）。这样"绑定"在一处发生，
 *   调用方没有机会传一个与命题不符的哈希 —— 那份不符**正是 R56 要防的**。
 * - **产物只能通过 `verifyProofArtifact`**（不接受"我们刚生成的所以肯定行"）。
 *   这条很重要：它保证**生成路径与校验路径是同一条**，而不是"生成时有特权"。
 *   一份被篡改的产物（改 claimId / inputHash / 正文 / 后端名 / 版本）在这里**逐条被拒**，
 *   用的都是既有的拒绝码（`claim-mismatch` / `input-mismatch` / `missing-field` /
 *   `version-mismatch` / `backend-not-wired` / `empty-proof` / `unnamed-backend`）。
 */
export async function runLean4ClosedLoop(
  base: ClaimEvidenceStatus,
  input: Lean4ProofGoalInput,
  expectationClaimId: string,
  options: Lean4ProduceOptions & { verifyOptions?: ProofVerifyOptions }
): Promise<Lean4ClosedLoopOutcome> {
  const supported = LEAN4_SUPPORTED_GOAL_KINDS.includes(input.goalKind as ProofGoalKind)
  if (!supported) {
    const statement = `（表外目标类「${String(input.goalKind)}」：适配器只覆盖 ${LEAN4_SUPPORTED_GOAL_KINDS.join(" / ")}，所以没有生成任何命题。）`
    return {
      status: base,
      verification: {
        status: "unsupported",
        reasons: [
          {
            code: "backend-verdict",
            detail: `Lean 4 适配器今天只覆盖 \`${LEAN4_SUPPORTED_GOAL_KINDS.join(" / ")}\` 这 ${LEAN4_SUPPORTED_GOAL_KINDS.length} 个目标类，收到「${String(input.goalKind)}」—— 表外目标停在原地。`
          }
        ],
        artifact: null
      },
      statement,
      inputHash: "",
      judgement: {
        status: "unsupported",
        detail: `表外目标类「${String(input.goalKind)}」：不给它生成命题、也不给它产物（覆盖范围之外的类别不许被悄悄升级）。`,
        axioms: null
      },
      run: null
    }
  }

  const produced = await produceLean4Artifact(input, { ...options, claimId: expectationClaimId })
  const expectation: ProofExpectation = {
    claimId: expectationClaimId,
    // **同一个 `statement` ⇒ 同一个哈希**：绑定在这里发生，不在调用方。
    inputHash: produced.inputHash,
    goalKind: input.goalKind as ProofGoalKind
  }
  const artifacts = produced.artifact === null ? [] : [produced.artifact]
  const outcome = evidenceStatusWithProof(base, expectation, artifacts, options.verifyOptions)
  return {
    status: outcome.status,
    verification: outcome.verification,
    statement: produced.statement,
    inputHash: produced.inputHash,
    judgement: produced.judgement,
    run: produced.run
  }
}
