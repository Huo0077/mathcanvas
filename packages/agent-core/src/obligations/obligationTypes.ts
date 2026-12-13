import { type ProblemPart } from "../numberedProblem"

/** 题设来自用户原话而不是模型的 relations 声明。只读有确定点名的窄句型。 */
export type DiagramObligationKind =
  | "fixedLength" | "equilateral" | "equalLength" | "midpoint" | "segmentRatio"
  /**
   * **四边形是矩形**（A3，2026-10-26）：`targets` 是**环上的四个点**。
   *
   * 判据不能只看"相邻边垂直"：三维里三个直角**不足以**说明它是矩形（斜四边形也能凑出来）。
   * 必须一起查**非退化 / 顶点闭合（平行四边形）/ 共面 / 四个角**，见 `diagramVerification`。
   */
  | "rectangle"
  | "planePerpendicular" | "dihedral" | "dihedralSine" | "vectorDot" | "perpendicular" | "parallel" | "pointCoordinate" | "solidVolume"
  | "acuteTriangle" | "rightTriangle" | "obtuseTriangle" | "pointInsideTriangle"
  /**
   * **角平分线**（2026-10-20）：`AD 平分 ∠BAC` ⇒ `targets: ["D", "A", "B", "C"]`
   * （点在先、顶点其次、两边端点在后，与 `midpoint` 同一条约定）。
   *
   * 判据判**两件事，必须一起**：① `∠BAD = ∠DAC`（两个角相等）；② `∠BAD + ∠DAC = ∠BAC`
   * （点在角**内部**）。少了第②条，`D` 落在平分线的**反方向**上时两个角照样相等 ——
   * 而那条射线根本不在角里（实测反例见 `angleBisector.test.ts`）。
   */
  | "angleBisector"
  /**
   * **弦心距**（2026-10-20）：`弦 AB 的弦心距为 2` ⇒ `targets: ["A", "B"]`、`value` 是距离。
   *
   * 判据问的是**图上那个圆**：圆心到弦 `AB` 那条直线的距离。圆心与半径都在圆图元里
   *（`planar.create_circle` 物化成 `circle`），所以这条义务**不带圆心名** —— 带了就等于
   * 要求模型把 ⊙O 的 O 也建成点名，而那件事题面并没有要求。
   */
  | "chordCenterDistance"
  /**
   * **弧长**（2026-10-20）：`弧 AB 的长为 π` ⇒ `targets: ["A", "B"]`、`value` 是弧长。
   *
   * **只按劣弧算**（夹角取 `[0, π]`）：题面写「优弧」时今天**不读** —— 那是另一条弧，
   * 默认取劣的就是替题面选了一条。
   */
  | "arcLength"
  /**
   * **内心**（2026-10-20）：`O 是 △ABC 的内心` ⇒ `targets: ["O", "A", "B", "C"]`。
   *
   * 判据是"到三条边**等距**"，但注意量的是**线段**不是直线 —— `A`-旁心到三条**直线**的距离
   * 也相等（都是旁切圆半径），只有量线段才分得开（它的垂足有两条落在延长线上）。
   */
  | "incenter"
  /**
   * **三角形的另外三个心**（2026-10-20）：`重心` / `垂心` / `旁心`，`targets` 都是 [O, A, B, C]。
   *
   * - `centroid`（重心）：`O = (A + B + C) / 3`；
   * - `orthocenter`（垂心）：`O` 落在**三条高线**上；
   * - `excenter`（旁心）：`O` 是**三个旁心之一** —— 题面说"某一个旁心"，没说哪一个，
   *   所以判据取"到最近那个旁心"，**不挑一个猜**。
   */
  | "centroid" | "orthocenter" | "excenter"
  /**
   * **外心**（2026-10-20）：`O 是 △ABC 的外心` ⇔ **到三个顶点等距**（都等于外接圆半径）。
   *
   * 与 `incenter` / `angleBisector` / 三个心同一条纪律：判据从**最终坐标**自己算。
   * **注意它与"外心救援"的分工**：那条救援吃的是两条点积条件（`2AB·AO=|AB|²` 那一族）
   * 并自己把点重建出来；这里判的是**题面明写"外心"**的那种说法。
   */
  | "circumcenter"
  /**
   * **中位线**（2026-10-20）：`DE 是 △ABC 的中位线` ⇒ `targets: ["D", "E", "A", "B", "C"]`
   * （两个端点在前，三角形三顶点在后）。
   *
   * 判据是**存在性**的：三条边各有一个中点，`D`、`E` 是不是**恰好落在其中两个不同的中点**上。
   * 中位线定理的另外两条（`DE ∥ 第三边`、`DE = 第三边的一半`）**不必单独判** —— 两端都是中点时
   * 它们自动成立，多判一条只是把同一件事说三遍。
   */
  | "midline"
  /**
   * **平面上的数值角**（§3-F，2026-10-10）：`∠ABC=60°` ⇒ `targets: ["A","B","C"]`（中间是顶点）、
   * `value` 是度数。它与 `dihedral`（二面角）是两件事：这一档说的是**同一个平面内**两条边的内部角。
   */
  | "planarAngle"
  | "equalAngle"
  /**
   * **面积**（Task 11，2026-10-12）：`△ABC的面积为6` ⇒ `targets: ["A","B","C"]`、`value` 是面积。
   *
   * 调研 §2.1 的硬要求："只满足正弦定理而**不核面积**的图是**错误图**" —— 所以面积必须
   * 从"读不懂的残留"变成一条**有读取器、有核验**的条件。
   */
  | "area"
  | "conicAxes"
  /**
   * **实体的标量尺寸**（2026-10-20，联考「无核验项」审计的 A 类）：`圆锥的底面半径为2`、
   * `母线长为3`、`底面积为π`、`侧面积为2π`、`高为4`。
   *
   * 为什么它必须是一种**义务**而不是"画的时候顺手用一下"：这一族条件的**判据与点名无关** ——
   * 它问的是"这条实体的这个度量是不是题面说的那个数"，而度量可以从实体自己的
   * `radius` / `height` 算出来（母线 / 底面积 / 侧面积都是这两个数的函数）。
   *
   * **它也是 `planHasVerifiableFigure` 之外的那条窄闸**（`planCompiler` 里 `solidDimensionGate`）：
   * 圆锥 / 圆柱**不带题面点名**，所以此前这三个字面量根本没进过核验。
   */
  | "solidDimension"
  /**
   * **球心的明确坐标**（2026-11-01）：`球心 (1,2,3)` / `球心在原点`。
   *
   * 只写半径时，球心的默认值仍然只能是原点；但**一旦题面写了球心**，那句原话就是
   * 一条独立判据 —— 半径对、位置挪了三格，仍然是另一只球。坐标存在 `coordinate`，
   * 核验时与最终 `sphere` 图元的 `center` 比较。
   */
  | "solidCenter"
  /**
   * **棱柱的形状语义**（2026-11-01 外部复核）：直 / 斜 / 正、底面边数。
   *
   * 只看底边与高不够：直棱柱被画成斜的、三棱柱被画成四棱柱、正六棱柱被画成
   * 四边形底面，都能让 `solidDimension` 通过。这条义务要求从最终实体量：
   * 底面边数、底面是否为正多边形、侧棱是否平行底面法向。
   */
  | "solidPrismShape"
  /**
   * **直线与这条圆锥曲线的交点**（Task 14）。
   *
   * 为什么单开一种、而不是并进 `conicAxes`：`conicAxes` 比的是**曲线自己的参数**，
   * 这一条比的是**交点的个数与位置** —— 两件事的判据、失败文案和错法都不一样
   *（轴反了 vs 丢了一个交点）。计划对 Task 14 点名的"相切 / 无交 / 竖直线 / 丢一交点"
   * 全都落在这条上。
   */
  | "conicChord"
  | "tangentAt"
  | "functionGraph"
  | "commonTangent"
  /**
   * **线面角**（Task 13 的边界「斜棱柱明说倾角」，2026-10-14）：`AA′与底面所成角为45°`
   * ⇒ `targets` 前两个是线段的两个点名、其余是平面的点名（与 `planePerpendicular` 同一条约定，
   * `planeLengths` 也是同一个含义）。
   *
   * 为什么它必须是一条**判据**而不是"构造时顺手读一下"：题面明说的倾角此前**完全没进链**
   *（解析器里没有"所成角"的读取器）⇒ 写 45° 与写 60° 取到的是同一个**代表值**，
   * 图上那条侧棱与底面实际成 30°。那是"题面明说的条件等于没发生"，比读不懂更糟。
   */
  | "linePlaneAngle"
  /**
   * **函数与直线的交点个数**（Task 15 的边界，2026-10-14）：`直线 y=0.5 与 f(x)=sin x 的图像有三个交点`
   * ⇒ `line` 是题面那条直线、`value` 是题面写的**个数**；`targets` 为空（这一条不带点名）。
   *
   * 边界原文：内核那一侧早就有 `functionLineRoots`（代数路径给精确根、数值路径带 `complete`），
   * 缺的是"题面写了几个交点"这条判据 ⇒ 真题里"多交点"那一型的产品入口只有作图 + 内核读数，
   * **进不了核验面板**。
   */
  | "functionLineIntersections"
  /** 独立直线方程义务（如 `绘制…和直线 y=1` / `画直线 y=2x+1` / `直线 x=-2` / `直线 3x+4y-5=0`），按图上实际直线端点到解析直线的垂距独立核验。 */
  | "lineEquation"
  /**
   * **点在圆锥曲线上**（施工单①，2026-10-15）：`P 是椭圆上任意一点` ⇒ `targets: ["P"]`、
   * `conicKind` 是题面说的那一种曲线。
   *
   * 为什么它是一条**判据**而不是"读一下就算了"：这句话此前**整句消失**（既不进给定、也不进
   * 未核验），于是"图上那个 P 到底在不在椭圆上"从来没人问过 —— 把 P 画在椭圆里面，报告照样全绿。
   * 那是与当年 `弦 AB 的长为 3` 同一种病：**一条题设等于没发生**。
   *
   * **"任意一点"那层普遍性不属于这一条**：这里核的是图上这一点（实例），普遍性由报告的
   * `proofScope` / `universalClaims` 如实承担，判据不许假装证明了它。
   */
  | "pointOnConic"
  /**
   * **点在一条线段上**（2026-10-15 用户现场，Rt△ABC 折起那道题）：`D 为 AC 上一点`
   * ⇒ `targets: ["D", "A", "C"]`（**点在先**，与 `midpoint` 同一条约定）。
   *
   * 与 `pointOnConic` **只差一个字**（`上` 后面是两个点名而不是曲线名），但它此前
   * **只有触发词、没有判据** ⇒ 落"未核验"，一句"今天还没有判据"。而它是**量得动**的：
   * ① 与这条直线共线、② 落在线段内（参数 `t ∈ [0,1]`）。两件事**都要判**，
   * 因为它们**不是同一种错**：`D 在 AC 的延长线上` 与 `D 根本不在 AC 这条线上`
   * 是两种不同的读错法（判据文案会指名是哪一种，见 `diagramVerification` 那一支）。
   */
  | "pointOnSegment"
  /** T04：参数定义域不等式（如 `a>b>0` / `m>0`）与欠定符号圆锥曲线。 */
  | "parameterDomain"
  | "symbolicConic"
  | "collinear"
  | "pointLineCoord"

/**
 * 题面写下的**直线**（用于 `conicChord`）。
 *
 * 只收两种写法：斜截式（`y = kx + m`，`k` 省略即 1、`m` 省略即 0）与竖直线（`x = c`）。
 * **竖直线必须单独一支**：它是斜截式表达不了的那一半，而真题里恰恰常见
 *（双曲线顶点处的切线就是竖直的）。
 */
export type DiagramStatedLine =
  | { kind: "slope"; slope: number; intercept: number }
  | { kind: "vertical"; x: number }

/**
 * 题面写下的圆锥曲线参数。
 *
 * 只收**方程直接给出的**那一组：`x²/9+y²/4=1` ⇒ 沿 x 的半轴 3、沿 y 的半轴 2。
 * 焦点位置**不单独存** —— 它由这两个半轴决定（`c = √(a² − b²)`），
 * 存第二份就会多出一个可能与第一份打架的来源。
 */
export type DiagramConicStated =
  | { kind: "ellipse"; radiusX: number; radiusY: number }
  /**
   * 双曲线：**轴是曲线的一部分**，不是摆设 —— `x²/a² − y²/b² = 1` 与它的轴对调版
   * 是两条互为镜像的曲线，半轴一模一样也一样不是同一条。
   */
  | { kind: "hyperbola"; radiusX: number; radiusY: number; axis: "x" | "y" }
  /** 抛物线：焦准距 `p`（`y² = 2px` 里的 `p`，所以 `y² = 4x` 的 `p = 2`）与对称轴。 */
  | { kind: "parabola"; focalParameter: number; axis: "x" | "y" }
  /**
   * **圆**：它需要**圆心**，所以不能并进椭圆 —— 椭圆那一档假定曲线以原点为中心，
   * 把一个平移过的圆塞进去只会得到一条"位置错了的椭圆"。
   *
   * 从一般方程 `x²+y²+Dx+Ey+F=0` 读：圆心 `(−D/2, −E/2)`、半径 `√((D²+E²)/4 − F)`；
   * 半径平方不为正（一个点 / 虚圆）就**不是圆**，读取器返回 `null`。
   */
  | { kind: "circle"; centerX: number; centerY: number; radius: number }

export interface DiagramObligation {
  kind: DiagramObligationKind
  sourceText: string
  start: number
  end: number
  targets: string[]
  value?: number
  planeLengths?: [number, number]
  coordinate?: { x: number; y: number; z: number }
  conic?: DiagramConicStated
  /**
   * `pointOnConic` 专用：题面那句里写的**是哪一种**圆锥曲线（`P 是椭圆上一点` ⇒ `"ellipse"`）。
   * 只记种类，不记半轴 —— 那句话里没有半轴，记了就是给半轴造出第二个来源。
   */
  conicKind?: "ellipse" | "hyperbola" | "parabola" | "circle"
  /** `conicChord` 专用：题面写下的那条直线。 */
  line?: DiagramStatedLine
  axisAlignment?: "horizontal" | "vertical"
  /** `conicChord` 专用：题面声称的交点情形（**代数重数**那一套，与 `intersectLineWithConic` 的档位同名）。 */
  expectation?: "secant" | "tangent" | "single" | "none"
  /** 题面写下的函数表达式（**已规范化**：上标转 `^`、隐式乘号补 `*`）。 */
  expression?: string
  /** `commonTangent` 专用：题面写下的两条函数表达式。 */
  expressions?: [string, string]
  /**
   * `solidDimension` 专用：**哪一个实体的哪一个度量**（`value` 是题面写下的那个数）。
   *
   * 只记形状与度量名，不记实体 id —— 这条义务说的是"图上那条圆锥"，而具体是哪一条，
   * 由核验层在**候选图**里认（与 `conicAxes` 认曲线同一条纪律：不在计划里猜）。
   */
  solid?: {
    shape: "cone" | "cylinder" | "pyramid" | "sphere" | "cuboid" | "polyhedron" | "prism"
    metric: "radius" | "height" | "slantHeight" | "baseArea" | "lateralArea" | "baseEdge" | "lateralEdge" | "basePerimeter" | "surfaceArea" | "volume" | "circumradius" | "inradius"
  }
  /** `solidPrismShape` 专用：题面写下的形状语义（未写的字段不设限）。 */
  prismShape?: { sides?: number; regular?: boolean; straight?: boolean }
  /**
   * `segmentRatio` 专用：**这条比例是不是在给那个共享点定位**（2026-10-27，§4.7）。
   *
   * `DE=2EA`（定比分点：`E` 在 `DA` 上）与 `AB=2BC=4`（矩形两条边的长度比）在 targets 上
   * 一模一样（`[D,E,E,A]` / `[A,B,B,C]`，中间点名重复），靠形状分不开。所以由**读取器**
   * 显式写上，核验器只读这个标志：
   * - `true` ⇒ 比值对 **且** 共享点落在外两点之间（两件事一起判）；
   * - `false` ⇒ 只比长度比（不替题面断言共线）；
   * - 缺省 ⇒ 沿用旧形状推断（只为兼容手工构造的旧义务，见 `diagramVerification`）。
   */
  splitPoint?: boolean
  chainIndex?: number
  domain?: {
    expression: string
    operators: string[]
    variables: string[]
    entityLabel?: string
    conicKind?: "ellipse" | "hyperbola"
  }
  symbolicConic?: {
    kind: "ellipse" | "hyperbola"
    entityLabel?: string
    equation: string
    axis: "x" | "y" | "undetermined"
    status: "solved" | "underdetermined"
    domains: string[]
    parameters?: Record<string, number>
    asymptotes?: string[]
    tangencyPoints?: { x: number; y: number }[]
  }
  entityLabel?: string
}

export interface DiagramSourceSpan {
  sourceText: string
  start: number
  end: number
}

export interface DiagramSourceDiagnostic {
  sourceText: string
  reason: string
  reasonCode?: string
  unrecognizedSpans?: { text: string; start: number; end: number }[]
  recognizedEntities?: string[]
}

export interface DiagramObligationSet {
  givens: DiagramObligation[]
  goals: string[]
  /** Optional for legacy/manual sets; parsed prompts carry exact original text and offsets. */
  goalSources?: DiagramSourceSpan[]
  freeChoices: string[]
  freeChoiceSources?: (DiagramSourceSpan & { name: string })[]
  unverified: DiagramSourceDiagnostic[]
  parts?: (ProblemPart & { obligations: DiagramObligationSet })[]
  selectedScopeId?: string
}

/** 读取器的产物：一条判据，或**多条**（一个句型蕴含多条判据时用 —— 例如"底面 ABCD 是菱形" ⇒ 三条等长）。 */
export type ObligationDraft = Pick<DiagramObligation, "kind" | "targets" | "value" | "planeLengths" | "coordinate" | "conic" | "conicKind" | "line" | "axisAlignment" | "expectation" | "expression" | "expressions" | "splitPoint" | "chainIndex" | "entityLabel" | "domain" | "symbolicConic">

export interface Matcher {
  pattern: RegExp
  read: (match: RegExpExecArray) => ObligationDraft | ObligationDraft[] | null
  /**
   * 允许这一条在**标签冒号**之后匹配（`椭圆C：x²/16+y²/4=1`）。
   *
   * 默认的"后缀守卫"要挡住比例写法（`AE:AD=2:5` 里的 `AD=2` 不是一条长度）与
   * `∠ABC=60°` 的后缀，所以匹配前面是 `[A-Z∠:：]` 时一律跳过。但**曲线方程**是例外：
   * 题面常写成「曲线名 + 标签 + 全角冒号 + 标准方程」，冒号前面那个字母是曲线的名字，
   * 不是点名的尾巴。只有把开关打开的这几条（椭圆/双曲线/抛物线）能穿过守卫，
   * 别的读取器照旧被挡住 —— 拆掉整条守卫会让比例写法立刻读错。
   */
  allowAfterLabelColon?: boolean
  /**
   * 允许这一条的匹配**跨过别的读取器已经吃掉的字符**（默认不允许）。
   *
   * 目前只有"曲线过点"需要它：`椭圆 x²/9+y²/4=1 过点 P、Q` 这一句里，方程那一段已经被
   * 椭圆读取器用掉，而"过点"条件必须**带着前面的曲线名**才读得出种类 —— 两段天然重叠。
   * 标记仍然照做（幂等），所以残留扫描不会把这一句再报成未核验。
   */
  allowOverlap?: boolean
}

export interface DiagramParseOptions {
  spatialPointConditions?: boolean
  selectedPart?: number
  selectedScopeId?: string
}
