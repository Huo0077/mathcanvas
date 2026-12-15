import { buildPrismTopology } from "@draw/geometry-kernel"
import { PLAN_SCHEMA_VERSION, MIDPOINT_PARAMETER, type DraftAction, type PlanEnvelope } from "@draw/agent-core"

/**
 * 代表题的确定性计划夹具：浏览器里没有真实 provider，所以"代表题"必须由确定性规划器产出
 * ——而这两份计划与模型给出的计划走完全相同的下游：传输校验 → 六层编译 → 隔离草稿 →用户确认。
 */

/** 规格 §8.1 的那句话（本地规划器按关键词命中它）。 */
export const OBLIQUE_PRISM_PROMPT = "底面边长 2、一角 60° 的菱形斜四棱柱，侧棱向量 (1,0,4)，过三条棱的中点作截面，并让点 P 在边界上移动"

/** 规格 §8.2 的那句话。 */
export const CONIC_INVARIANT_PROMPT = "椭圆 x²/9+y²/4=1，P 是椭圆上任意一点，作 P 处的切线，求证 9/OA²+4/OB² 恒为 1"

/** 菱形底面：边长 2、一个内角 60°（规格 §8.1）。 */
export const RHOMBUS_BASE = [
  { x: 0, y: 0, z: 0 },
  { x: 2, y: 0, z: 0 },
  { x: 3, y: Math.sqrt(3), z: 0 },
  { x: 1, y: Math.sqrt(3), z: 0 }
] as const

/** 侧棱向量（规格 §8.1：`(1,0,4)`，斜棱柱）。 */
export const OBLIQUE_VECTOR = { x: 1, y: 0, z: 4 } as const

/**
 * §8.2 的默认 θ。取 0.4 与规格 §6.3 的"普通动点 `t=0.4`"同一口径
 * （对椭圆来说参数就是圆周角，0.4 弧度既非特殊角、也不接近轴交点退化处）。
 */
export const DEFAULT_CONIC_THETA = 0.4

function midpoint(first: { x: number; y: number; z: number }, second: { x: number; y: number; z: number }) {
  return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2, z: (first.z + second.z) / 2 }
}

function cross(first: { x: number; y: number; z: number }, second: { x: number; y: number; z: number }) {
  return { x: first.y * second.z - first.z * second.y, y: first.z * second.x - first.x * second.z, z: first.x * second.y - first.y * second.x }
}

function subtract(first: { x: number; y: number; z: number }, second: { x: number; y: number; z: number }) {
  return { x: first.x - second.x, y: first.y - second.y, z: first.z - second.z }
}

/**
 * 过三点（E/M/N）的平面：`normal · p + constant = 0`。
 *
 * 用系统自己的拓扑（`buildPrismTopology`）算，而不是在夹具里手抄中点坐标 ——
 * 手抄的那一份会在棱柱拓扑变化时静默失配，表现为"截面切不到实体"。
 */
function planeThrough(points: readonly { x: number; y: number; z: number }[]): { normal: { x: number; y: number; z: number }; constant: number } {
  const [first, second, third] = points
  const normal = cross(subtract(second, first), subtract(third, first))
  const length = Math.hypot(normal.x, normal.y, normal.z)
  const unit = { x: normal.x / length, y: normal.y / length, z: normal.z / length }
  return { normal: unit, constant: -(unit.x * first.x + unit.y * first.y + unit.z * first.z) }
}

/** 棱柱拓扑里"这两个顶点之间"的那条棱的下标（`solidId:e{i}` 的 `i`）。 */
export function edgeIndexBetween(edges: readonly { pointIndexes: [number, number] }[], first: number, second: number): number {
  return edges.findIndex((edge) => (edge.pointIndexes[0] === first && edge.pointIndexes[1] === second) || (edge.pointIndexes[1] === first && edge.pointIndexes[0] === second))
}

export interface FixtureEdgePlan {
  /** 三条棱的中点（E/M/N）：参数是**题目的显式约束** 0.5。 */
  midpoints: { alias: string; hostSub: number }[]
  /** 棱上动点 P（未指定位置 → 默认 0.4）。 */
  movingPoint: { alias: string; hostSub: number }
  plane: { normal: { x: number; y: number; z: number }; constant: number }
  /**
   * P 的宿主棱的**两个端点**（世界坐标）。
   *
   * 夹具刻意让这条棱成为**截面多边形的一条边**（见下面的说明），所以"P 在截面边界上"
   * 是可以用几何断言钉住的：P 落在截面边界的这一条边上（对任意参数都成立）。
   */
  movingEdge: { from: { x: number; y: number; z: number }; to: { x: number; y: number; z: number } }
}

/** 规格 §8.1 的几何骨架：三条棱的中点、过它们的平面、以及棱上动点。 */
export function obliquePrismEdges(): FixtureEdgePlan {
  const topology = buildPrismTopology([...RHOMBUS_BASE], { ...OBLIQUE_VECTOR })
  if (!topology) throw new Error("the representative rhombus prism must be constructible")
  // 顶点顺序是 `[B0…B3, T0…T3]`（见 `SolidTopology`）。
  const [b0, b1, , , t0, t1] = topology.vertices
  const midBottom = midpoint(b0, b1)
  const midLateral = midpoint(b0, t0)
  const midTop = midpoint(t0, t1)
  return {
    midpoints: [
      { alias: "E", hostSub: edgeIndexBetween(topology.edges, 0, 1) },
      { alias: "M", hostSub: edgeIndexBetween(topology.edges, 0, 4) },
      { alias: "N", hostSub: edgeIndexBetween(topology.edges, 4, 5) }
    ],
    movingPoint: { alias: "P", hostSub: edgeIndexBetween(topology.edges, 0, 1) },
    plane: planeThrough([midBottom, midLateral, midTop]),
    movingEdge: { from: { ...b0 }, to: { ...b1 } }
  }
}

/** 规格 §8.1 的完整计划：**一笔** `solid.create_prism` + 三个中点 + 截面 + 棱上动点。 */
export function obliquePrismSectionPlan(): PlanEnvelope {
  const edges = obliquePrismEdges()
  /**
   * **夹具写的是「传输形状」**（`{scope:"draft", alias}` 引用、可以省略有默认策略的字段），
   * 而 `PlanEnvelope.actions` 的类型是**动作层形状**（引用已解析成 `documentId/entityId`）。
   * 两者之间的转换由六层编译管线完成，而传输形状的**校验**由 `parsePlanEnvelope` 负责 ——
   * 所以这里的一次断言是在说明"这是编译前的形状"，不是在绕过校验
   *（`localPlanner.test.ts` 的 "every declared intent produces a schema-valid envelope" 会真的跑校验）。
   */
  const actions = [
    { actionId: "solid.create_prism", actionKey: "prism", factIds: [], inputs: { alias: "prism", basePolygon: RHOMBUS_BASE.map((point) => ({ ...point })), vector: { ...OBLIQUE_VECTOR }, label: "斜四棱柱" } },
    ...edges.midpoints.map((midpointEdge) => ({
      actionId: "dynamic.create_bound_point",
      actionKey: `midpoint-${midpointEdge.alias}`,
      factIds: [],
      inputs: { alias: midpointEdge.alias, host: { scope: "draft", alias: "prism" }, hostSub: midpointEdge.hostSub, parameter: MIDPOINT_PARAMETER, label: `${midpointEdge.alias}（中点）` }
    })),
    { actionId: "section.create", actionKey: "section", factIds: [], inputs: { alias: "section", sourceId: "draft:prism", plane: edges.plane } },
    {
      actionId: "dynamic.create_bound_point",
      actionKey: "moving-point",
      factIds: [],
      // 位置未指定 → 审计回填 0.4（规格 §6.3），并把它写进 assumptions。
      inputs: { alias: edges.movingPoint.alias, host: { scope: "draft", alias: "prism" }, hostSub: edges.movingPoint.hostSub, label: "P" }
    }
  ]
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作斜四棱柱，过三条棱的中点作截面，并让 P 在边界上移动",
    factIds: [],
    assumptions: [
      "截面取过三条棱中点的平面（法向与常数由棱柱拓扑算出）。",
      "P 绑在底棱 B0B1 上：过 E/M/N 的平面以这条棱为一条边，所以 P 始终落在截面边界上。"
    ],
    actions: actions as unknown as DraftAction[]
  }
}

/** 规格 §8.2 的完整计划：椭圆 + 符号参数 θ + 由 θ 驱动的动点 P + P 处切线 + 轴交点 A/B + 不变量表达式。 */
export function conicInvariantPlan(): PlanEnvelope {
  const theta = DEFAULT_CONIC_THETA
  const actions = [
    { actionId: "parameter.create", actionKey: "theta", factIds: [], inputs: { id: "theta", value: theta, min: 0, max: 2 * Math.PI, step: 0.01, label: "θ" } },
    // 轴截距：切线 `x·cosθ/3 + y·sinθ/2 = 1` 与 x/y 轴的交点距离。
    { actionId: "parameter.create", actionKey: "OA", factIds: [], inputs: { id: "OA", value: 3 / Math.cos(theta), label: "OA" } },
    { actionId: "parameter.set_expression", actionKey: "OA-expression", factIds: [], inputs: { id: "OA", expression: "3/cos(theta)" } },
    { actionId: "parameter.create", actionKey: "OB", factIds: [], inputs: { id: "OB", value: 2 / Math.sin(theta), label: "OB" } },
    { actionId: "parameter.set_expression", actionKey: "OB-expression", factIds: [], inputs: { id: "OB", expression: "2/sin(theta)" } },
    { actionId: "planar.create_conic", actionKey: "ellipse", factIds: [], inputs: { alias: "ellipse", kind: "ellipse", center: { x: 0, y: 0 }, radiusX: 3, radiusY: 2, label: "椭圆 x²/9+y²/4=1" } },
    // 两条坐标轴：**直线**（不是线段），所以仿射参数不被截断，A/B 能落在轴上任意距离处。
    { actionId: "planar.create_line", actionKey: "x-axis", factIds: [], inputs: { alias: "x-axis", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }], label: "x 轴" } },
    { actionId: "planar.create_line", actionKey: "y-axis", factIds: [], inputs: { alias: "y-axis", points: [{ x: 0, y: 0 }, { x: 0, y: 1 }], label: "y 轴" } },
    { actionId: "dynamic.create_bound_point", actionKey: "A", factIds: [], inputs: { alias: "A", host: { scope: "draft", alias: "x-axis" }, parameter: 3 / Math.cos(theta), parameterId: "OA", label: "A" } },
    { actionId: "dynamic.create_bound_point", actionKey: "B", factIds: [], inputs: { alias: "B", host: { scope: "draft", alias: "y-axis" }, parameter: 2 / Math.sin(theta), parameterId: "OB", label: "B" } },
    { actionId: "dynamic.create_bound_point", actionKey: "P", factIds: [], inputs: { alias: "P", host: { scope: "draft", alias: "ellipse" }, parameter: theta, parameterId: "theta", label: "P" } },
    // `function.create_tangent` 的输入白名单里**没有** `label`（动作层不接受它）：
    // 标签在传输层就是被拒的，所以夹具也不能带。
    { actionId: "function.create_tangent", actionKey: "tangent-P", factIds: [], inputs: { alias: "tangent-P", sourceId: "draft:P", anchor: { kind: "point", pointId: "draft:P" } } },
    { actionId: "parameter.create", actionKey: "invariant", factIds: [], inputs: { id: "invariant", value: 1, label: "9/OA²+4/OB²" } },
    // 不变量本身：`OA`/`OB` 是上面那两个参数（由 θ 驱动），所以这条式子在任何 θ 上都应为 1。
    { actionId: "parameter.set_expression", actionKey: "invariant-expression", factIds: [], inputs: { id: "invariant", expression: "9/OA^2 + 4/OB^2" } }
  ]
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "椭圆 x²/9+y²/4=1 上任意点 P 处的切线，核对 9/OA²+4/OB²=1",
    factIds: [],
    assumptions: [
      "不变量用数值采样核对（在若干 θ 上验证 9/OA²+4/OB²=1），**不是形式证明**。",
      "θ 是符号参数：P、切线以及轴交点 A/B 都由它驱动，不会特值化成某一点。",
      "A/B 按切线方程的轴截距解析给出（OA=3/cosθ、OB=2/sinθ）：目前没有「切线与轴求交」的动作。"
    ],
    // 与棱柱夹具同一条理由：这是**传输形状**（draft 引用、`draft:` 前缀的裸 id），
    // 交给 `parsePlanEnvelope` 校验、由六层编译管线解析。
    actions: actions as unknown as DraftAction[]
  }
}

/** 用户报障的那一句：只有关系、没有数值，过去根本画不出四棱锥 P-ABCD。 */
export const PYRAMID_PROMPT = "在四棱锥 P-ABCD 中，PA ⊥ 平面 ABCD，BC ∥ AD，AB ⊥ AD，画出这个四棱锥"

/**
 * 同一只四棱锥，外加一句可以形式化的目标：为什么需要它：浏览器里那条证明通道本来就不存在（要桌面版），
 * 而"不在也不会挡作图"这句话得有真实浏览器读数 —— 那就要一道题，它的目标句能过
 * `readProofGoal`、于是证明那一段会真的走到面板上（结局如实是"这台机器上没配工具链"）。
 */
export const PROOF_GOAL_PROMPT = "在四棱锥 P-ABCD 中，PA ⊥ 平面 ABCD，BC ∥ AD，AB ⊥ AD，画出这个四棱锥，求证 PA ⊥ BD"
/** 离线负例：同一张图外加尚未支持的角度条件，必须停在未核验。 */
/** 那把"有一条读不出来的条件"的题面：可构造的四棱锥 + 一个解析器读不懂的子句。 */
export const PYRAMID_UNVERIFIED_PROMPT = `${PYRAMID_PROMPT}，sin∠PAB=0.5`

/**
 * 一组满足全部所述关系的坐标。**顶点用下标引用**（`v0`…`v4` 依次是 P、A、B、C、D）。
 *
 * 挑值的三条理由（都对应提示词里那条"倾向于小整数、避免退化成更特殊的形状"）：
 * - 小整数，便于学生一眼看懂；
 * - `BC = 3` 与 `AD = 3` **恰好等长**，但题面只说"平行"—— 这正是要避免的那种巧合，
 *   所以底面取 2×3 的矩形而不是正方形（若取正方形，`BC ∥ AD` 与"AB ⊥ AD"会顺带把
 *   更多关系变成"意外成立"，掩盖一般性）。**注意**：这里仍满足 `AB ⊥ AD`（题面明说），
 *   只是没有额外造出"四边相等"这种题面没说的特殊性；
 * - 高取 4，与底面尺寸同量级，图形不变形。
 */
export const PYRAMID_VERTICES = [
  { x: 0, y: 0, z: 4 }, // v0 = P（在底面正上方 → PA ⊥ 底面）
  { x: 0, y: 0, z: 0 }, // v1 = A
  { x: 2, y: 0, z: 0 }, // v2 = B
  { x: 2, y: 3, z: 0 }, // v3 = C
  { x: 0, y: 3, z: 0 } // v4 = D
] as const

/**
 * 面环。**绕向是暴力搜出来的合法组合**（这个顶点的四棱锥只有 2 组合法）。
 *
 * 我第一版手推的绕向被内核判 `inconsistent-winding`（四个侧面全错），于是"关系核验不通过"
 * 的假象把排查带偏了一轮 —— 拓扑别手推。
 */
export const PYRAMID_FACES = [[1, 2, 3, 4], [0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4]] as const

/**
 * 题面给的三条关系，逐条写进信封的 `relations`。
 *
 * `PA ⊥ 平面 ABCD` 是**线⊥平面**：5 个顶点，前两个定线、后三个定平面。
 * 另外两条是线⊥线 / 线∥线，各 4 个顶点。
 */
export const PYRAMID_RELATIONS = [
  { id: "PA-perp-base", kind: "perpendicular", targets: [{ vertex: "v0" }, { vertex: "v1" }, { vertex: "v1" }, { vertex: "v2" }, { vertex: "v3" }] },
  { id: "BC-parallel-AD", kind: "parallel", targets: [{ vertex: "v2" }, { vertex: "v3" }, { vertex: "v1" }, { vertex: "v4" }] },
  { id: "AB-perp-AD", kind: "perpendicular", targets: [{ vertex: "v1" }, { vertex: "v2" }, { vertex: "v1" }, { vertex: "v4" }] }
] as const

/**
 * 完整的四棱锥计划（用户报障那一句的确定性夹具）：`assumptions` 里那句话就是设计 §1 验收判据 4/5
 * 的落点：用户必须看见"这些数是系统选的"，并且能在属性栏改。
 */
export function pyramidPlan(withRelations = false): PlanEnvelope {
  const actions = [
    {
      actionId: "solid.create_polyhedron",
      actionKey: "pyramid",
      factIds: [],
      inputs: { alias: "pyramid", vertexNames: ["P", "A", "B", "C", "D"], vertices: [...PYRAMID_VERTICES], faces: PYRAMID_FACES.map((ring) => [...ring]), label: "四棱锥 P-ABCD" }
    }
  ]
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作四棱锥 P-ABCD，满足 PA ⊥ 平面 ABCD、BC ∥ AD、AB ⊥ AD",
    factIds: [],
    assumptions: [
      "题目没有给定具体尺寸，以下为系统选取的一组示例值（满足题面全部关系，可在属性栏修改）：P(0, 0, 4)、A(0, 0, 0)、B(2, 0, 0)、C(2, 3, 0)、D(0, 3, 0)。"
    ],
    ...(withRelations ? { relations: PYRAMID_RELATIONS.map((relation) => ({ ...relation, targets: relation.targets.map((target) => ({ ...target })) })) } : {}),
    // 与其它夹具同一条理由：这是**传输形状**，交给 `parsePlanEnvelope` 校验、由六层编译管线解析。
    actions: actions as unknown as DraftAction[]
  }
}

/**
 * **代表题五：四棱锥的**外接球**（S5）。
 *
 * 与 `PYRAMID_PROMPT` 是**同一只四棱锥**，只多要一件东西：由宿主算出来的外接球。
 * 多出来的那一笔是 `derived.create_circumsphere`，宿主写成**草稿内引用**
 *（`{scope:"draft", alias:"pyramid"}`，与 `dynamic.create_bound_point` 的 `host` 同一套）——
 * 球心与半径**不在计划里**，由内核从四棱锥的五个顶点解出来。
 *
 * 这条夹具存在的意义是让"派生球"这条链在**浏览器里**可验证：球必须真的出现在画布上，
 * 而且**宿主一动它就跟着变**（设计 §4.1 明确否决"物化但不重算"）。
 */
export const PYRAMID_CIRCUMSPHERE_PROMPT = `${PYRAMID_PROMPT}的外接球`

export function pyramidCircumspherePlan(): PlanEnvelope {
  const plan = pyramidPlan()
  // `PlanEnvelope` 是判别联合：先收窄到 `plan` 那一支，才谈得上往 `actions` 里加一笔。
  if (plan.kind !== "plan") return plan
  return {
    ...plan,
    goal: "作四棱锥 P-ABCD，并作出它的外接球",
    assumptions: [
      ...(plan.assumptions ?? []),
      "外接球由内核从四棱锥的五个顶点解出来（球心到五个顶点等距），不是系统挑的一个近似球。"
    ],
    actions: [
      ...plan.actions,
      {
        actionId: "derived.create_circumsphere",
        actionKey: "circumsphere",
        factIds: [],
        inputs: { alias: "circumsphere", solidId: { scope: "draft", alias: "pyramid" }, label: "外接球" }
      } as unknown as DraftAction
    ]
  }
}

/**
 * 代表题三：平面直角三角形：题面只给关系、一个数字都没有，所以边长必须由系统挑一组并写进 `assumptions` 给用户看
 * ——与四棱锥那条夹具同一条纪律。
 */
export const PLANAR_TRIANGLE_PROMPT = "在三角形ABC中，AB⊥AC，画示意图"

/** Task 11：真题结构的三角形 —— 一边、一角、一面积。*/
export const EXAM_TRIANGLE_PROMPT = "平面三角形ABC中，AB=8，∠BAC=30°，△ABC的面积为6"

/** Task 13：原用户那道题 —— 平面四边形 + 边上定比分点 + 沿 EF 翻折。*/
export const USER_FOLD_PROMPT = [
  "平面四边形ABCD中，AB=8，AD=5√3，∠BAD=30°，∠ADC=90°，CD=3。",
  "点E在AD上，且AE:AD=2:5；点F在AB上，且AF:AB=1:2。",
  "将三角形AEF沿EF翻折至三角形PEF，使得PC=4√3。"
].join("")

export function userFoldPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "四边形 ABCD，三角形 AEF 沿 EF 翻折成 PEF，且 PC=4√3",
    factIds: [],
    actions: [
      {
        actionId: "solid.create_face",
        actionKey: "quad",
        factIds: [],
        inputs: {
          alias: "quad",
          vertexNames: ["A", "B", "C", "D"],
          vertices: [{ x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 }, { x: 9, y: Math.sqrt(3), z: 0 }, { x: 7.5, y: (5 * Math.sqrt(3)) / 2, z: 0 }],
          label: "四边形 ABCD"
        }
      },
      /**
       * `E`、`F` 的坐标一个字都不给（2026-10-12 起）：只报"哪条边上的几分点"。 坐标由系统按宿主棱算出来 —— 与 Task 10 在实体上补点的口径同一个判断
       * （朝向归一收在写绑定那一处）。
       */
      { actionId: "dynamic.create_bound_point", actionKey: "E", factIds: [], inputs: { alias: "E", host: { scope: "draft", alias: "quad" }, hostEdge: { from: "A", to: "D" }, parameter: 2 / 5, label: "E" } },
      { actionId: "dynamic.create_bound_point", actionKey: "F", factIds: [], inputs: { alias: "F", host: { scope: "draft", alias: "quad" }, hostEdge: { from: "A", to: "B" }, parameter: 1 / 2, label: "F" } },
      {
        actionId: "solid.fold",
        actionKey: "flap",
        factIds: [],
        /**
         * 连折片的坐标也不给：只有点名、折痕、顶点与错的折角（30°）。 坐标按 `vertexNames` 从文档取（`E`、`F` 是上面两笔刚建的）； 折角由 Task 12 的反求按
         * `PC=4√3` 算出来。
         */
        inputs: {
          alias: "flap",
          vertexNames: ["A", "E", "F"],
          hinge: { from: "E", to: "F" },
          apex: "A",
          apexAs: "P",
          angle: 30
        }
      }
    ]
  } as unknown as PlanEnvelope
}


/** T6：两次顺序折叠的代表题：与 `USER_FOLD_PROMPT` 同一族底图，但第二次折的是第一次折后的 △PEF（折痕 PF）。 */
export const USER_FOLD_CHAIN_PROMPT = [
  "平面四边形ABCD中，AB=8，AD=5√3，∠BAD=30°，∠ADC=90°，CD=3。",
  "点E在AD上，且AE=2/5 AD；点F在AB上，且AF=1/2 AB。",
  "先将三角形AEF沿EF翻折90°至三角形PEF，再将三角形PEF沿PF折叠60°至三角形QPF。"
].join("")

/** 只给四边形：**折痕端点与两笔折都不给**，交给连续折叠构造（T6）。 */
export function userFoldChainPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "四边形 ABCD，三角形 AEF 先沿 EF 翻折 90°、再沿 PF 折叠 60°",
    factIds: [],
    actions: [
      {
        actionId: "solid.create_face",
        actionKey: "quad",
        factIds: [],
        inputs: {
          alias: "quad",
          vertexNames: ["A", "B", "C", "D"],
          vertices: [{ x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 }, { x: 9, y: Math.sqrt(3), z: 0 }, { x: 7.5, y: (5 * Math.sqrt(3)) / 2, z: 0 }],
          label: "四边形 ABCD"
        }
      }
    ]
  } as unknown as PlanEnvelope
}


export function examTrianglePlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作三角形 ABC，满足 AB=8、∠BAC=30° 且面积为 6",
    factIds: [],
    actions: [{
      actionId: "solid.create_face",
      actionKey: "tri",
      factIds: [],
      inputs: {
        alias: "tri",
        // 模型给的一组**错的**坐标（AB=4、面积也不对）：等着被按题面构造出来的那一组替掉。
        vertices: [{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }],
        vertexNames: ["A", "B", "C"],
        label: "平面三角形 ABC"
      }
    }]
  } as unknown as PlanEnvelope
}

export function planarRightTrianglePlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作三角形 ABC，满足 AB ⊥ AC",
    factIds: [],
    assumptions: [
      "题目没有给定具体尺寸，以下为系统选取的一组示例值（满足题面的直角关系，可在属性栏修改）：A(0, 0)、B(2, 0)、C(0, 3)。",
      "AB ⊥ AC 只限定 C 落在过 A 且垂直于 AB 的那条线上；题面没有限定 C 的具体位置，这里取的是其中一个示例点。"
    ],
    actions: [
      { actionId: "planar.create_point", actionKey: "A", factIds: [], inputs: { alias: "A", points: [{ x: 0, y: 0 }], label: "A" } },
      { actionId: "planar.create_point", actionKey: "B", factIds: [], inputs: { alias: "B", points: [{ x: 2, y: 0 }], label: "B" } },
      { actionId: "planar.create_point", actionKey: "C", factIds: [], inputs: { alias: "C", points: [{ x: 0, y: 3 }], label: "C" } },
      /** 三条边也要真的画出来：计划 V0b 的措辞是"A/B/C 实际点线段"。 */
      { actionId: "planar.create_segment", actionKey: "AB", factIds: [], inputs: { alias: "AB", points: [{ x: 0, y: 0 }, { x: 2, y: 0 }] } },
      { actionId: "planar.create_segment", actionKey: "AC", factIds: [], inputs: { alias: "AC", points: [{ x: 0, y: 0 }, { x: 0, y: 3 }] } },
      { actionId: "planar.create_segment", actionKey: "BC", factIds: [], inputs: { alias: "BC", points: [{ x: 2, y: 0 }, { x: 0, y: 3 }] } }
    ] as unknown as DraftAction[]
  }
}

/**
 * 代表题四：椭圆：题面给的是方程，不是尺寸 —— 方程已经把两个半轴钉死了（分母是半轴的平方：`√9 = 3`、`√4 = 2`），
 * 所以这里没有"系统自选"的自由度。
 */
export const CONIC_ELLIPSE_PROMPT = "椭圆 x²/9+y²/4=1，画示意图"

export function ellipsePlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作椭圆 x²/9 + y²/4 = 1",
    factIds: [],
    assumptions: [
      "半轴由题面方程唯一确定（√9 = 3、√4 = 2），焦点随之确定在 (±√5, 0)。"
    ],
    actions: [
      {
        actionId: "planar.create_conic",
        actionKey: "ellipse",
        factIds: [],
        inputs: { alias: "ellipse", kind: "ellipse", center: { x: 0, y: 0 }, radiusX: 3, radiusY: 2, label: "椭圆 x²/9+y²/4=1" }
      }
    ] as unknown as DraftAction[]
  }
}

/**
 * 代表题五：函数图像与它在某点的切线：题面把函数用方程写死、切点也写死了，所以图没有自由度：唯一"系统挑的"是定义域（题面没说画多宽），它写进
 * `assumptions`。
 */
export const FUNCTION_TANGENT_PROMPT = "画出 f(x)=x³−3x 的图像与它在 x=1 处的切线"

export function functionTangentPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作 f(x) = x³ − 3x 的图像与它在 x = 1 处的切线",
    factIds: [],
    assumptions: [
      "定义域未指定：取 [-2, 2]（够看清这条三次曲线的完整形态）。函数与切点由题面方程唯一确定，不是系统自选的。"
    ],
    actions: [
      { actionId: "function.create_graph", actionKey: "f", factIds: [], inputs: { alias: "f", expression: "x^3-3*x", domain: [-2, 2] } },
      { actionId: "function.create_tangent", actionKey: "tangent-at-1", factIds: [], inputs: { alias: "tangent-at-1", sourceId: "draft:f", x: 1 } }
    ] as unknown as DraftAction[]
  }
}

/** Task 15 的两道函数题：一道考定义域/断点，一道是尖点处没有切线的反例。*/
export const FUNCTION_DOMAIN_PROMPT = "画出 f(x)=1/x 的图像"

export function functionDomainPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作 f(x) = 1/x 的图像",
    factIds: [],
    assumptions: [
      "定义域未指定：取 [-2, 2]。x = 0 处函数没有定义，图上必须是断开的两段，不许连成一条。"
    ],
    actions: [
      { actionId: "function.create_graph", actionKey: "f", factIds: [], inputs: { alias: "f", expression: "1/x", domain: [-2, 2] } }
    ] as unknown as DraftAction[]
  }
}

export const FUNCTION_CORNER_PROMPT = "画出 f(x)=|x| 的图像与它在 x=0 处的切线"

export function functionCornerPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作 f(x) = |x| 的图像与它在 x = 0 处的切线",
    factIds: [],
    assumptions: [
      "定义域未指定：取 [-2, 2]。题面要求在 x = 0 处作切线，而那是尖点 —— 系统照题面画，并把「这一点没有切线」交给核验器说。"
    ],
    actions: [
      { actionId: "function.create_graph", actionKey: "f", factIds: [], inputs: { alias: "f", expression: "abs(x)", domain: [-2, 2] } },
      { actionId: "function.create_tangent", actionKey: "tangent-at-0", factIds: [], inputs: { alias: "tangent-at-0", sourceId: "draft:f", x: 0 } }
    ] as unknown as DraftAction[]
  }
}

/** 代表题六、七：双曲线与抛物线：与椭圆同一条纪律：题面是方程，参数被方程钉死，所以没有"系统自选"的自由度。 */
export const HYPERBOLA_PROMPT = "双曲线 x²/9−y²/4=1，画示意图"
export const PARABOLA_PROMPT = "抛物线 y²=4x，画示意图"

export function hyperbolaPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作双曲线 x²/9 − y²/4 = 1",
    factIds: [],
    assumptions: [
      "半轴由题面方程唯一确定（√9 = 3、√4 = 2），实轴沿 x 轴；不是系统自选的示例值。"
    ],
    actions: [
      {
        actionId: "planar.create_conic",
        actionKey: "hyperbola",
        factIds: [],
        inputs: { alias: "hyperbola", kind: "hyperbola", center: { x: 0, y: 0 }, radiusX: 3, radiusY: 2, axis: "x", label: "双曲线 x²/9−y²/4=1" }
      }
    ] as unknown as DraftAction[]
  }
}

export function parabolaPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作抛物线 y² = 4x",
    factIds: [],
    assumptions: [
      "焦准距由题面方程唯一确定：y² = 4x 里的 4 是 2p，所以 p = 2，对称轴是 x 轴；不是系统自选的示例值。"
    ],
    actions: [
      {
        actionId: "planar.create_conic",
        actionKey: "parabola",
        factIds: [],
        inputs: { alias: "parabola", kind: "parabola", vertex: { x: 0, y: 0 }, focalParameter: 2, axis: "x", label: "抛物线 y²=4x" }
      }
    ] as unknown as DraftAction[]
  }
}

/** Task 14：直线与圆锥曲线的交点（`conicChord` 判据的浏览器证据）。*/
export const CONIC_CHORD_PROMPT = "椭圆 x²/9+y²/4=1 与直线 y=0 相交于 A、B 两点"
export const CONIC_CHORD_MISMATCH_PROMPT = "椭圆 x²/9+y²/4=1 与直线 y=1 相交于 A、B 两点"

export function conicChordPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "作椭圆 x²/9+y²/4=1 与直线 y=0 的两个交点 A、B",
    factIds: [],
    assumptions: [
      "半轴由题面方程唯一确定（√9 = 3、√4 = 2）；交点坐标由代数求解给出（判别式），不是画面采样。"
    ],
    actions: [
      {
        actionId: "planar.create_conic",
        actionKey: "ellipse",
        factIds: [],
        inputs: { alias: "ellipse", kind: "ellipse", center: { x: 0, y: 0 }, radiusX: 3, radiusY: 2, label: "椭圆 x²/9+y²/4=1" }
      },
      {
        actionId: "planar.create_line",
        actionKey: "chord",
        factIds: [],
        inputs: { alias: "chord", points: [{ x: -4, y: 0 }, { x: 4, y: 0 }], label: "直线 y=0" }
      },
      { actionId: "planar.create_point", actionKey: "pointA", factIds: [], inputs: { alias: "A", points: [{ x: -3, y: 0 }], label: "A" } },
      { actionId: "planar.create_point", actionKey: "pointB", factIds: [], inputs: { alias: "B", points: [{ x: 3, y: 0 }], label: "B" } }
    ] as unknown as DraftAction[]
  }
}

/**
 * **用户原题（`AD=AB=2CD=2`）**：浏览器闭环用。
 *
 * 只给多面体与中点，长度全部由题面解析；`AD=AB=2CD=2` 若被读成 `AD=`，
 * 这条闭环会在"等待你确认"之前就失败 —— 它能通过，说明解析真的接上了。
 */
export const USER_CHAIN_PROMPT = [
  "四棱锥 P-ABCD 中，平面 PAD ⊥ 平面 ABCD，AB∥CD，AB⊥AD，M 为 AD 中点，PA=PD=√5，AD=AB=2CD=2。",
  "（1）求证：平面 PMB ⊥ 平面 PAC； （2）求二面角 A-PC-D 的余弦值。"
].join("")

export function userChainPyramidPlan(): PlanEnvelope {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    kind: "plan",
    goal: "四棱锥 P-ABCD，M 为 AD 中点",
    factIds: [],
    actions: [
      {
        actionId: "solid.create_polyhedron", actionKey: "solid", factIds: [],
        inputs: {
          alias: "solid",
          vertexNames: ["P", "A", "B", "C", "D"],
          vertices: [{ x: 1, y: 0, z: 2 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 2, z: 0 }, { x: 2, y: 1, z: 0 }, { x: 2, y: 0, z: 0 }],
          faces: [[1, 4, 3, 2], [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1]]
        }
      },
      {
        actionId: "dynamic.create_bound_point", actionKey: "midpoint", factIds: [],
        inputs: { alias: "M", host: { scope: "draft", alias: "solid" }, hostSub: 0, parameter: 0.5, label: "M" }
      }
    ]
  } as unknown as PlanEnvelope
}