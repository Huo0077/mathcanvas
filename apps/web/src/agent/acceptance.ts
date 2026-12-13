import { isDrawingRequestContract, type AcceptanceCheck } from "@draw/agent-core"

export function isDrawingPrompt(prompt: string): boolean {
  return isDrawingRequestContract(prompt)
}

/**
 * 从用户原话推出这次运行的验收条件：门禁（`verificationGate`）已经接线并生效，而`agentRunner`
 * 从来没有声明过验收条件 ——于是它在生产里是惰性的：通路在，没人喂它。
 */

/** 一个"用户点名了这个形状"的判据：原话里的关键词 → 文档里该出现的图元类型。 */
interface ShapeKeyword {
  /** 原话里出现哪些词就算点名了这个形状（**全部**命中）。 */
  all: readonly string[]
  /** 其中任意一个命中即可（可选）。 */
  any?: readonly string[]
  /**
   * 出现这些词就**不算**点名（可选）。
   *
   * 为什么需要它：**"提到"不等于"要求建出来"**。实测三个反例（都是这一层的用例逼出来的）：
   * - "把刚才的**截面**平面改一下" —— 改截面与建截面是两回事，判成"要建截面"会拦住一次正确修改；
   * - "**画布**上有几个**点**？" —— "画"出现在"画布"里、问句里也提到"点"，但那是一次只读提问；
   * - "**棱柱**的截面怎么算？" —— 在问概念，不是要作图。
   *
   * 排除词跟着形状走（`截面` 怕"改"、`点` 怕"画布"与问句），而不是做一张全局停用词表：
   * 全局表会把"改"从**其它**形状的判据里也去掉，那是另一种错。
   */
  exclude?: readonly string[]
  /** 建出来之后文档里该有的图元类型。 */
  primitive: string
}

/**
 * **形状关键词表**。
 *
 * 与 `apps/web/src/agent/localPlanner.ts` 的意图表**刻意分开**：
 * 那张表回答"这句话我能不能编出一份计划"（决定做什么），
 * 这张表回答"做完了该看到什么"（决定验什么）。
 * 合并会让"能规划"与"可验证"变成同一个判断 —— 而它们本来就不是。
 */
const SHAPE_KEYWORDS: readonly ShapeKeyword[] = [
  // 立体：都在文档里物化成 `polyhedron3`（棱柱也是它，没有独立的 `prism` 图元类型）。
  { all: ["立方体"], primitive: "polyhedron3" },
  { all: ["正方体"], exclude: ["几个", "多少", "哪些"], primitive: "polyhedron3" },
  { all: ["cube"], primitive: "polyhedron3" },
  { all: ["正四面体"], exclude: ["几个", "多少", "哪些"], primitive: "polyhedron3" },
  { all: ["tetrahedron"], primitive: "polyhedron3" },
  { all: ["棱柱"], exclude: ["怎么", "如何", "为什么", "求"], primitive: "polyhedron3" },
  { all: ["prism"], primitive: "polyhedron3" },
  { all: ["四棱锥"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["三棱锥"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["棱锥"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["四棱台"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["三棱台"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["棱台"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["圆台"], exclude: ["怎么", "如何", "为什么"], primitive: "polyhedron3" },
  { all: ["圆柱"], exclude: ["怎么", "如何", "为什么"], primitive: "cylinder" },
  { all: ["圆锥"], exclude: ["圆锥曲线", "怎么", "如何", "为什么"], primitive: "cone" },
  { all: ["椭圆"], exclude: ["怎么", "如何", "为什么"], primitive: "ellipse" },
  { all: ["双曲线"], exclude: ["怎么", "如何", "为什么"], primitive: "hyperbola" },
  { all: ["抛物线"], exclude: ["怎么", "如何", "为什么"], primitive: "parabola" },
  { all: ["准线"], exclude: ["怎么", "如何", "为什么"], primitive: "line" },
  { all: ["直线 l"], exclude: ["怎么", "如何", "为什么"], primitive: "line" },
  { all: ["直线l"], exclude: ["怎么", "如何", "为什么"], primitive: "line" },
  { all: ["⊙"], exclude: ["怎么", "如何", "为什么"], primitive: "circle" },
  /**
   * 截面：**必须是要建它**。这一条的反例最具体 —— "把刚才的截面平面改一下"
   * 里也有"截面"，而那次运行的验收条件是"改对了"，不是"多了一个截面"。
   */
  { all: ["截面"], exclude: ["改", "修改", "调整", "移动", "删", "怎么", "如何", "为什么", "截面是", "截面的", "轴截面", "所得的截面", "截面面积", "截面周长", "截面 △", "截面△", "截面三角形", "截面四边形"], primitive: "section" },
  { all: ["外接球"], exclude: ["怎么", "如何", "为什么"], primitive: "sphere" },
  { all: ["内切球"], exclude: ["怎么", "如何", "为什么"], primitive: "sphere" },
  { all: ["球"], any: ["球 o", "球o", "最大球", "同一球面上"], exclude: ["怎么", "如何", "为什么"], primitive: "sphere" },
  { all: ["渐近线"], exclude: ["怎么", "如何", "为什么"], primitive: "line" },
  { all: ["切线"], any: ["画出", "公切线", "切线方程", "作", "求"], exclude: ["怎么", "如何", "为什么"], primitive: "line" },
  /**
   * 平面点：**必须点名"点"且带一个真正的作图动词**。
   * "画布"里的"画"不算 —— 那一条反例是本层用例抓出来的。
   */
  { all: ["点"], any: ["画一个点", "画个点", "作一个点", "建一个点", "添加一个点", "画一点"], exclude: ["画布", "几个", "多少", "哪些"], primitive: "point" }
]

/**
 * 从原话推出验收条件。**可能返回空数组**（原话里没有可推的东西）——
 * 那表示"这次没有可判据的验收条件"，调用方据此**不声明**（门禁保持惰性），
 * 而不是声明一个空数组（空数组会被门禁拦下）。
 */
export function deriveAcceptance(prompt: string): AcceptanceCheck[] {
  const normalized = prompt.toLowerCase()
  const checks: AcceptanceCheck[] = []
  const seen = new Set<string>()
  for (const keyword of SHAPE_KEYWORDS) {
    if (!keyword.all.every((token) => normalized.includes(token.toLowerCase()))) continue
    if (keyword.any && !keyword.any.some((token) => normalized.includes(token.toLowerCase()))) continue
    if (keyword.exclude?.some((token) => normalized.includes(token.toLowerCase()))) continue
    if (seen.has(keyword.primitive)) continue
    seen.add(keyword.primitive)
    checks.push({ kind: "has_primitive", type: keyword.primitive })
  }
  return checks
}
