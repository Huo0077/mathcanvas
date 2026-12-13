import { canonicalPointName } from "@draw/geometry-kernel"
import { STATED_VERTEX_ANGLE } from "../relationChains"
import { type Matcher } from "./obligationTypes"
import {
  names,
  POINT_NAME,
  SEGMENT_NAME,
  PLANE_NAME,
  STATED_BASE,
  finitePositive,
  RADICAL_NUMBER_SOURCE,
  ellipseAxes,
  hyperbolaAxes,
  parabolaAxis,
  circleFromGeneralEquation,
  signedRadicalOrFraction,
  positiveRadicalOrFraction,
  isSingleVariableXExpression,
  normalizeStatedExpression,
  CHORD_CLAIM,
  LINE_FIRST_BRIDGE,
  statedSlope,
  lineFromGeneralForm,
  isMinus,
  INTERSECTION_COUNT_CLAIM,
  statedIntersectionCount,
  intersectionCountDraft,
  chordDraft,
  radicalValue
} from "./obligationParsingHelpers"

export const CONIC_AND_FUNCTION_MATCHERS: readonly Matcher[] = [
  /**
   * **椭圆的方程**：`x²/9 + y²/4 = 1`（`x^2` 那种写法也收）。
   *
   * 为什么必须认它、而不是留给"未核验"：方程里带 `=`，而下面的残留扫描把**带 `=` 的整句**
   * 一律标成未核验 —— 不认它，用户每次都会看到一句"尚未被可靠解析"。认了它，判据才有东西可量。
   *
   * 两条分开写、而不是一条带分支：`x²/a² + y²/b² = 1` 与 `y²/b² + x²/a² = 1` 说的是**同一条曲线**，
   * 但半轴分别落在哪个轴上不同。合成一条会让"读哪一组"变成第二个判断。
   */
  {
    pattern: /x\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*\+\s*y\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*=\s*1/g,
    allowAfterLabelColon: true,
    read: (m) => {
      if (m[1] === undefined && m[2] === undefined) return null
      return ellipseAxes(m[1] === undefined ? 1 : Number(m[1]), m[2] === undefined ? 1 : Number(m[2]))
    }
  },
  {
    pattern: /y\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*\+\s*x\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*=\s*1/g,
    allowAfterLabelColon: true,
    read: (m) => {
      if (m[1] === undefined && m[2] === undefined) return null
      return ellipseAxes(m[2] === undefined ? 1 : Number(m[2]), m[1] === undefined ? 1 : Number(m[1]))
    }
  },
  /**
   * **双曲线**：`x²/9 − y²/4 = 1`（减号与 y 在前的写法都收）。
   *
   * 与椭圆分开写、而不是把它并进一个"±"的通配里：那样"读到的到底是椭圆还是双曲线"
   * 会变成登记之外的第二个判断，而这两条曲线的判据**本来就不一样**（双曲线要额外比轴）。
   */
  {
    pattern: /x\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*[-−–]\s*y\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*=\s*1/g,
    allowAfterLabelColon: true,
    read: (m) => hyperbolaAxes(m[1] === undefined ? 1 : Number(m[1]), m[2] === undefined ? 1 : Number(m[2]), "x")
  },
  {
    pattern: /y\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*[-−–]\s*x\s*(?:\^2|²)(?:\s*\/\s*(\d+(?:\.\d+)?))?\s*=\s*1/g,
    allowAfterLabelColon: true,
    read: (m) => hyperbolaAxes(m[2] === undefined ? 1 : Number(m[2]), m[1] === undefined ? 1 : Number(m[1]), "y")
  },
  /**
   * **抛物线**：`y² = 4x`（对称轴 x）与 `x² = 4y`（对称轴 y）。
   *
   * 系数是 `2p`，不是 `p` —— 见 `parabolaAxis` 的注释。
   */
  {
    pattern: /y\s*(?:\^2|²)\s*=\s*(-?\d+(?:\.\d+)?)\s*x(?![a-zA-Z])/g,
    allowAfterLabelColon: true,
    read: (m) => parabolaAxis(Number(m[1]), "x")
  },
  {
    pattern: /x\s*(?:\^2|²)\s*=\s*(-?\d+(?:\.\d+)?)\s*y(?![a-zA-Z])/g,
    allowAfterLabelColon: true,
    read: (m) => parabolaAxis(Number(m[1]), "y")
  },
  /**
   * **函数式写法的抛物线**：`y = x²/4` 与 `y = 2x²`（2026-10-19 联考 `joint-28` 那一类）。
   *
   * 标准式是 `x² = 2py`，题面常把 y 解出来写成 `y = kx²` 或 `y = x²/k`：
   * - `y = x²/4` ⇔ `x² = 4y` ⇒ `2p = 4` ⇒ `p = 2`；
   * - `y = 2x²` ⇔ `x² = y/2` ⇒ `2p = 0.5` ⇒ `p = 0.25`。
   *
   * **只收顶点在原点、对称轴是坐标轴的那一类**：`y = x²/4 + 1` / `− 1` 是被平移过的，
   * 焦点与准线都变了 —— 按标准式核验会得到一条错的判据，所以那两种写法一律不认
   *（尾部 `(?!\s*[-+−])` 就是干这个的），留给未核验。
   */
  {
    pattern: /y\s*=\s*x\s*(?:\^2|²)\s*\/\s*(\d+(?:\.\d+)?)(?!\s*[-+−])(?![\dxX])/g,
    allowAfterLabelColon: true,
    read: (m) => parabolaAxis(Number(m[1]), "y")
  },
  {
    pattern: /y\s*=\s*(\d+(?:\.\d+)?)\s*\*?\s*x\s*(?:\^2|²)(?!\s*[-+−])(?![\dxX])/g,
    allowAfterLabelColon: true,
    read: (m) => parabolaAxis(1 / Number(m[1]), "y")
  },
  {
    pattern: /x\s*=\s*y\s*(?:\^2|²)\s*\/\s*(\d+(?:\.\d+)?)(?!\s*[-+−])(?![\dxY])/g,
    allowAfterLabelColon: true,
    read: (m) => parabolaAxis(Number(m[1]), "x")
  },
  {
    pattern: /x\s*=\s*(\d+(?:\.\d+)?)\s*\*?\s*y\s*(?:\^2|²)(?!\s*[-+−])(?![\dxY])/g,
    allowAfterLabelColon: true,
    read: (m) => parabolaAxis(1 / Number(m[1]), "x")
  },
  /**
   * **圆的一般方程**：`圆M：x²+y²−4x+2y−4=0`（2026-10-19 联考 `joint-27`）。
   *
   * 与"三类标准圆锥曲线"分开，是因为它多一维**圆心**（那三档都以原点为中心）。
   * 右端写成 `=4` 也收（`x²+y²=4` 就是半径 2 的圆），常数项按 `多出来的数` 扣掉。
   */
  {
    /** 标准圆方程：`(x - a)² + (y - b)² = r²` / `(x - a)² + y² = r²` / `x² + (y - b)² = r²`。 */
    pattern: /(?:\(\s*x\s*([-−–+])\s*(\d+(?:\.\d+)?)\s*\)|x)\s*(?:\^2|²)\s*\+\s*(?:\(\s*y\s*([-−–+])\s*(\d+(?:\.\d+)?)\s*\)|y)\s*(?:\^2|²)\s*=\s*(\d+(?:\.\d+)?)(?![\d.])/g,
    allowAfterLabelColon: true,
    read: (m) => {
      const rSq = finitePositive(m[5])
      if (rSq === null) return null
      const cx = m[2] === undefined ? 0 : (isMinus(m[1]) ? 1 : -1) * Number(m[2])
      const cy = m[4] === undefined ? 0 : (isMinus(m[3]) ? 1 : -1) * Number(m[4])
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null
      return { kind: "conicAxes", targets: [], conic: { kind: "circle", centerX: cx, centerY: cy, radius: Math.sqrt(rSq) } }
    }
  },
  {
    pattern: /x\s*(?:\^2|²)\s*\+\s*y\s*(?:\^2|²)\s*([^=]*)=\s*(-?\d+(?:\.\d+)?)(?![\d.])/g,
    allowAfterLabelColon: true,
    read: (m) => circleFromGeneralEquation(m[1] ?? "", Number(m[2]))
  },
  {
    /** 圆心 + 半径文字写法：`圆 C 的圆心为 (1, -2)，半径为 3` / `以 (1, 2) 为圆心，半径为 3 的圆` / `圆心在原点，半径为 2 的圆`。 */
    pattern: new RegExp(
      `(?:圆\\s*([A-Z])?\\s*的?\\s*圆心\\s*(?:为|是|在)?\\s*(?:(?:点\\s*[A-Z]?\\s*)?\\(\\s*([^,，()]+?)\\s*[,，]\\s*([^,，()]+?)\\s*\\)|(原点))\\s*[，,且]?\\s*(?:其)?半径\\s*(?:为|是|=)?\\s*${RADICAL_NUMBER_SOURCE}|以\\s*(?:(?:点\\s*[A-Z]?\\s*)?\\(\\s*([^,，()]+?)\\s*[,，]\\s*([^,，()]+?)\\s*\\)|(原点))\\s*为圆心\\s*[，,、]?\\s*半径\\s*(?:为|是|=)?\\s*${RADICAL_NUMBER_SOURCE}\\s*的?\\s*圆\\s*([A-Z])?)`,
      "g"
    ),
    read: (m) => {
      const label = m[1] ?? m[10]
      const atOrigin = m[4] !== undefined || m[8] !== undefined
      const cx = atOrigin ? 0 : signedRadicalOrFraction((m[2] ?? m[6] ?? "").trim())
      const cy = atOrigin ? 0 : signedRadicalOrFraction((m[3] ?? m[7] ?? "").trim())
      const r = radicalValue((m[5] ?? m[9] ?? "").trim())
      if (cx === null || cy === null || r === null) return null
      return {
        kind: "conicAxes" as const,
        targets: [],
        conic: { kind: "circle" as const, centerX: cx, centerY: cy, radius: r },
        ...(label ? { entityLabel: label } : {})
      }
    }
  },
  {
    /**
     * **曲线过点**（2026-10-19 联考 `joint-30`：`双曲线过点 A、B`）。
     *
     * 这不是曲线**方程**的写法，而是一条**条件**：那几个点必须落在这条曲线上。判据层
     * 已经有"点到圆锥曲线的残差"（`pointOnConic`，内核 `conicResidualAt`），所以这里只需要
     * 一个读取器，**不为它新造判据**。
     *
     * 一条义务对一个点：`pointOnConic` 的判据只处理 `targets[0]`（读一半比读不出更坏），
     * 所以两个点名就产出两条义务 —— 哪一点不在曲线上，报告里就红哪一条。
     *
     * **不收**"过点 A 作直线"：那句的主语是直线，不是曲线。正则要求**曲线名在前**，
     * 所以没有主语的祈使句不会被误读成"曲线过点"。
     */
    pattern: new RegExp(`(椭圆|双曲线|抛物线|圆)\\s*(?:([A-Z])\\s*)?(?:[^，。；,;]{0,40}?[=＝][^，。；,;]{0,12}?)?(?:经过|过)\\s*(?:点\\s*)?(${POINT_NAME})(?:\\s*[、,，和与]\\s*(?:点\\s*)?(${POINT_NAME}))?`, "g"),
    allowOverlap: true,
    read: (m) => {
      const first = names(m[3] ?? "")
      const second = m[4] === undefined ? [] : names(m[4])
      if (first.length !== 1 || second.length > 1) return null
      const kind: "ellipse" | "hyperbola" | "parabola" | "circle" =
        m[1] === "椭圆" ? "ellipse" : m[1] === "双曲线" ? "hyperbola" : m[1] === "抛物线" ? "parabola" : "circle"
      const entityLabel = m[2]
      return [...first, ...second].map((name) => ({
        kind: "pointOnConic" as const,
        targets: [name],
        conicKind: kind,
        ...(entityLabel === undefined ? {} : { entityLabel })
      }))
    }
  },
  {
    pattern: new RegExp(`(${POINT_NAME})\\s*(?:是|为|在)\\s*(椭圆|双曲线|抛物线|圆)(?:\\s*([A-Z]))?\\s*(?:左支|右支|上支|下支)?上(?:\\s*(?:任意|任取)\\s*一点|\\s*任意点|\\s*一点|\\s*的点|\\s*动点)?`, "g"),
    read: (m) => {
      const targets = names(m[1])
      // 恰好一个点名：`PA 是椭圆上…` 那种连写读不出（读一半比读不出更坏）。
      if (targets.length !== 1) return null
      const entityLabel = m[3]
      return {
        kind: "pointOnConic",
        targets,
        conicKind: m[2] === "椭圆" ? "ellipse" : m[2] === "双曲线" ? "hyperbola" : m[2] === "抛物线" ? "parabola" : "circle",
        ...(entityLabel === undefined ? {} : { entityLabel })
      }
    }
  },
  {
    /**
     * **点在一条线段上**（2026-10-15 用户现场，Rt△ABC 折起那道题）：`D 为 AC 上一点`。
     *
     * 它与上面那条 `pointOnConic`（`P 是椭圆上一点`）**只差一个字**：`上` 后面是**两个点名**
     * （一条线段）而不是曲线名。此前它**只有触发词、没有判据** ⇒ 落"未核验"，用户看到的是
     * "今天还没有判据"。而这条条件是**读得懂、也量得动**的：① 与这条直线共线、
     * ② 落在线段内（参数 `t ∈ [0,1]`）—— 于是"D 到底在不在 AC 上"第一次有人问。
     *
     * ## 三种系词、一条尾巴纪律
     *
     * `是 / 为 / 在` 都收（与 `pointOnConic` 同一族的连接词）。尾巴**只收封闭的几种说法**
     * （`一点 / 的点 / 任意一点 / 的一点 / 动点`），**不往后吃字**：那样会把紧挨着的真条件
     * 一起吞进 `sourceText`，而按字符占位的去重会让被吞掉的那条**再也不被扫描**。
     *
     * **光写"在 AC 上"不收**：那既可能是线段、也可能是直线，猜不得（残留扫描器照旧接住它，
     * 而且它的理由里会明说"没点名到位"）。
     *
     * **`AC 上一点 E`（点写在线段后面）2026-10-20 起也能读了** —— 见下面那条读取器。
     */
    pattern: new RegExp(`(${POINT_NAME})\\s*(?:是|为|在)\\s*(${SEGMENT_NAME})\\s*上\\s*(?:任意一点|的一点|一点|的点|动点)`, "g"),
    read: (m) => {
      const point = names(m[1])
      const segment = names(m[2])
      // 恰好"一个点 + 一条线段"才收（读一半比读不出更坏）。
      if (point.length !== 1 || segment.length !== 2) return null
      return { kind: "pointOnSegment", targets: [...point, ...segment] }
    }
  },
  {
    /**
     * **点写在线段后面**（2026-10-20）：`AC 上一点 D` / `在线段 AC 上取一点 D` / `在 AC 上取点 D`。
     *
     * 判据早就有（`pointOnSegment`），缺的一直是**语序**：上面那条要求"点 + 是/为/在 + 线段 + 上 + 尾巴"，
     * 点写在线段**后面**的写法只能落未核验（这一族在卷面上很常见）。补它比新造判据便宜得多 ——
     * `targets` 的约定完全一样（点在先、线段两端在后）。
     *
     * **三条守卫，一条都不能少**（读成 `pointOnSegment` 就是为一句题面里没有的条件报"不满足"）：
     * - `直线 AC 上一点 D`：说的是**整条直线**，D 可以在延长线上；
     * - `射线 AC 上一点 D`：同理；
     * - `AC 的延长线上一点 D`：明说了在延长线上（这条靠"线段后面必须紧跟 `上`"自然挡住）。
     *
     * 守卫用**定宽后顾**写在段名之前：`直线` / `射线`（各带一个可选的空格）恰好都是 2~3 个字，
     * 所以不需要把前缀吃进匹配范围（吃进匹配范围会把前一个字符也标成"已用"）。
     */
    pattern: new RegExp(`(?:在\\s*)?(?:线段\\s*)?(?<!直线)(?<!直线\\s)(?<!射线)(?<!射线\\s)(${SEGMENT_NAME})\\s*上\\s*(?:任取|取|作)?\\s*(?:任意一点|的一点|一点|的点|动点|点)\\s*(${POINT_NAME})`, "g"),
    read: (m) => {
      const segment = names(m[1])
      const point = names(m[2])
      if (point.length !== 1 || segment.length !== 2) return null
      return { kind: "pointOnSegment", targets: [...point, ...segment] }
    }
  },
  {
    /**
     * **`点 E 在棱 AB 上`**（2026-10-20 立体系探针）。
     *
     * 与上一条的差别只有一个词：这里的「棱 / 边」**已经排除了"直线"的歧义** ——
     * 棱是线段，所以这一句**不必**靠"一点"那截尾巴也能读。没有量词的 `E 在 AB 上`
     * 仍然交给未核验（那可能是线段、也可能是直线，猜不得）。
     *
     * **「线段」也算同一个量词**（2026-10-20 续）：`点 D 在线段 AC 上` 与 `点 E 在棱 AB 上`
     * 是同一件事 —— 量词已经把"直线"排除了，所以不需要再靠尾巴消歧。
     */
    pattern: new RegExp(`(?:点\\s*)?(${POINT_NAME})\\s*(?:在|是|为)\\s*(?:(?:棱|边|线段)\\s*(${SEGMENT_NAME})\\s*(?:上|内)|(${SEGMENT_NAME})\\s*线段内)`, "g"),
    read: (m) => {
      const point = names(m[1])
      const segment = names(m[2] ?? m[3])
      if (point.length !== 1 || segment.length !== 2) return null
      return { kind: "pointOnSegment", targets: [...point, ...segment] }
    }
  },
  /**
   * **直线与圆锥曲线的交点**（Task 14）：`…与直线 y = x + 1 相交于 A、B 两点` / `…与直线 x = 3 相切`。
   *
   * 两条讲究：
   *
   * 1. **匹配范围只到"直线 + 情形"那一段，绝不把曲线方程圈进来**。解析器是按**字符占位**去重的
   *   （`used`），把方程也圈进来的话，曲线自己那条义务（`conicAxes`，比半轴/轴的那条）会被整条吃掉。
   *    所以支持的题面写法是**曲线在前、直线在后**：`椭圆 x²/9+y²/4=1 与直线 y=x 相交于 A、B 两点`。
   *    直线写在前面时这一条认不出来，会照旧落进"未核验"的残留里（**不猜**）。
   * 2. **竖直线（`x = c`）与水平线（`y = m`）各自一条模式**：斜截式那一条表达不了它们，
   *    而"竖直切线"在真题里是常态（双曲线顶点处的切线就是竖直的）。
   *
   * 它记的是**代数重数**那一套档位（`secant` / `tangent` / `single` / `none`），
   * 与内核 `intersectLineWithConic` 的返回同名 —— 判据才有东西可对。
   */
  {
    pattern: new RegExp(`直线\\s*y\\s*=\\s*([+-]?\\s*\\d*(?:\\.\\d+)?)\\s*\\*?\\s*x\\s*(?:([+-])\\s*(\\d+(?:\\.\\d+)?))?${LINE_FIRST_BRIDGE}\\s*${CHORD_CLAIM}`, "g"),
    allowOverlap: true,
    read: (m) => {
      const slope = statedSlope(m[1])
      if (slope === null) return null
      const intercept = m[3] === undefined ? 0 : Number(m[3]) * (m[2] === "-" ? -1 : 1)
      return chordDraft({ kind: "slope", slope, intercept }, m[4] ?? "", m[5] ?? m[6])
    }
  },
  {
    // 水平线：数字后面**不能**再跟 `x`（否则 `y = 2x + 1` 会被读成 `y = 2`）。
    pattern: new RegExp(`直线\\s*y\\s*=\\s*([+-]?\\d+(?:\\.\\d+)?)(?!\\s*\\*?\\s*x)${LINE_FIRST_BRIDGE}\\s*${CHORD_CLAIM}`, "g"),
    allowOverlap: true,
    read: (m) => {
      const intercept = Number(m[1])
      if (!Number.isFinite(intercept)) return null
      return chordDraft({ kind: "slope", slope: 0, intercept }, m[2] ?? "", m[3] ?? m[4])
    }
  },
  {
    pattern: new RegExp(`直线\\s*x\\s*=\\s*([+-]?\\d+(?:\\.\\d+)?)${LINE_FIRST_BRIDGE}\\s*${CHORD_CLAIM}`, "g"),
    allowOverlap: true,
    read: (m) => {
      const x = Number(m[1])
      if (!Number.isFinite(x)) return null
      return chordDraft({ kind: "vertical", x }, m[2] ?? "", m[3] ?? m[4])
    }
  },
  {
    /**
     * **直线的一般式**（2026-10-19 联考 `joint-21`：`直线l：3x+4y+15=0`）。
     *
     * 只收 `= 0` 这一种写法：`3x+4y+15=1` 当然是另一条直线，但它不是一般式的形态，
     * 读取器**不替题面移项**（移错一项就是另一条线，而模型只有一次修复机会）。
     * 标签（`直线l：` / `直线 L:`）可有可无。
     */
    pattern: new RegExp(`直线\\s*(?:[a-z]\\s*[:：]\\s*)?([-−–+]?)\\s*(\\d+(?:\\.\\d+)?)?\\s*\\*?\\s*x\\s*([-−–+])\\s*(\\d+(?:\\.\\d+)?)?\\s*\\*?\\s*y\\s*(?:([-−–+])\\s*(\\d+(?:\\.\\d+)?))?\\s*=\\s*0${LINE_FIRST_BRIDGE}\\s*${CHORD_CLAIM}`, "g"),
    allowOverlap: true,
    read: (m) => {
      const a = (isMinus(m[1]) ? -1 : 1) * (m[2] === undefined ? 1 : Number(m[2]))
      const b = (isMinus(m[3]) ? -1 : 1) * (m[4] === undefined ? 1 : Number(m[4]))
      const c = m[5] === undefined ? 0 : (isMinus(m[5]) ? -1 : 1) * Number(m[6])
      const line = lineFromGeneralForm(a, b, c)
      return line === null ? null : chordDraft(line, m[7] ?? "", m[8] ?? m[9])
    }
  },
  /**
   * **两条函数的公切线**：`f(x)=x² 与 g(x)=−(x−2)²+1 的两条公切线`。
   *
   * 必须先消费整段两个函数定义，再让普通 `functionGraph` matcher 处理单条函数；
   * 否则第二条表达式会变成未核验残留，题面数量也会丢失。
   */
  {
    pattern: /[fgh]\s*\(\s*x\s*\)\s*=\s*([^，,。；;\u4e00-\u9fff]+?)\s*(?:与|和)\s*[fgh]\s*\(\s*x\s*\)\s*=\s*([^，,。；;\u4e00-\u9fff]+?)\s*(?:的)?\s*(?:([一二三四五六七八九十两\d]+)\s*条)?公切线/g,
    read: (m) => {
      const first = normalizeStatedExpression(m[1])
      const second = normalizeStatedExpression(m[2])
      if (first === null || second === null) return null
      const count = m[3] === undefined ? 1 : statedIntersectionCount(m[3])
      return count !== null && Number.isInteger(count) && count > 0
        ? { kind: "commonTangent", targets: [], expressions: [first, second], value: count }
        : null
    }
  },
  /**
   * **在某点处的切线**：`在 x=1 处的切线`。
   *
   * 这条 obligation 只记**横坐标**，斜率一个字都不记 —— 因为它不由题面给出，而由函数决定。
   * 判据也不读图元里存的那个 `slope`（那是内核自己填的，拿它当判据就是拿系统自证），
   * 而是由核验器**自己对该函数数值求导**再比。详见 `diagramVerification` 的 `tangentAt` 分支。
   */
  {
    pattern: /(?:(?:(?<![A-Za-z0-9_])[fgh]\s*\(\s*x\s*\)\s*(?:在|的)\s*)?x\s*=\s*(-?\d+(?:\.\d+)?)\s*处[^，,。；;\n]{0,4}的?切线|在点\s*\(\s*(-?\d+(?:\.\d+)?)\s*,\s*[fgh]\s*\(\s*-?\d+(?:\.\d+)?\s*\)\s*\)\s*处的?切线)/g,
    read: (m) => {
      const x = Number(m[1] ?? m[2])
      return Number.isFinite(x) ? { kind: "tangentAt", targets: [], value: x } : null
    }
  },
  /**
   * **函数定义**：`f(x)=x³−3x`。
   *
   * 为什么必须认它，而不是留给"未核验"：题面里这一句带 `=`，而残留扫描把**带 `=` 的整句**
   * 一律标成未核验 —— 不认它，用户每次都会看到一句"尚未被可靠解析"，
   * 而他真正想知道的是"画出来的曲线是不是这条函数"。
   *
   * 捕获到的是**非中文、非标点**的一段，再交给 `normalizeStatedExpression` 整理字形。
   * 这样 `f(x) = x^3 - 3x`（带空格）与 `f(x)=x³−3x`（上标紧凑）都能收。
   */
  {
    // 末位要求"非空白**且非中文**"：`\S` 不够 —— 中文的"的"也不是空白，会被它吃掉。
    // 否则 `match[0]`（也就是报告里的 `sourceText`）会变成 `f(x)=x³−3x 的`，
    // 而题面引文多一个字，用户在报告里看不出来，只会让断言莫名其妙地失败。
    pattern: /[fgh]\s*\(\s*x\s*\)\s*=\s*([^，,。；;\u4e00-\u9fff]*[^，,。；;\u4e00-\u9fff\s])/g,
    allowAfterLabelColon: true,
    read: (m) => {
      const expression = normalizeStatedExpression(m[1])
      return expression === null ? null : { kind: "functionGraph", targets: [], expression }
    }
  },
  /**
   * **显式 `y = ...` 函数定义**：例如 `绘制函数 y = 0.1x³ − 0.7x`、`y = sin(x) + 1`。
   *
   * 排在标准圆锥曲线（`y = kx²`、`y = x²/k`）与带交点条件的 `直线 y = kx+m` 之后；
   * 拒绝 `直线/切线/渐近线/准线 y = ...`、选择题选项 `A. y = ...` 与含待定系数的符号式 `y = kx + b`。
   */
  {
    pattern: /(?<![A-Za-z0-9_])y\s*=\s*([^，,。；;？?！!∈\u4e00-\u9fff]*[^，,。；;？?！!∈\u4e00-\u9fff\s])/g,
    allowAfterLabelColon: true,
    read: (m) => {
      const start = m.index ?? 0
      const prefix = (m.input ?? "").slice(Math.max(0, start - 24), start)
      if (/(?:(?:直|切|渐近|准|对称)线(?:\s*[A-Za-z]\s*[:：])?|[A-D]\s*[.．、]|\([A-D]\))\s*$/.test(prefix)) {
        return null
      }
      const rawExpr = m[1]
      if (/[yY=±]/.test(rawExpr)) return null
      const expression = normalizeStatedExpression(rawExpr)
      if (expression === null || !isSingleVariableXExpression(expression)) return null
      return { kind: "functionGraph", targets: [], expression }
    }
  },
  {
    pattern: /△?\s*([A-Z])([A-Z])([A-Z])\s*(?:是|为)\s*锐角三角形/g,
    read: (m) => ({ kind: "acuteTriangle", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /锐角三角形\s*△?\s*([A-Z])([A-Z])([A-Z])(?![A-Z])/g,
    read: (m) => ({ kind: "acuteTriangle", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /△?\s*([A-Z])([A-Z])([A-Z])\s*(?:是|为)\s*直角三角形/g,
    read: (m) => ({ kind: "rightTriangle", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /(?:(?:Rt|直角)\s*△|(?:等腰)?直角三角形)\s*([A-Z])([A-Z])([A-Z])(?![A-Z])/g,
    read: (m) => ({ kind: "rightTriangle", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /△?\s*([A-Z])([A-Z])([A-Z])\s*(?:是|为)\s*钝角三角形/g,
    read: (m) => ({ kind: "obtuseTriangle", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /钝角三角形\s*△?\s*([A-Z])([A-Z])([A-Z])(?![A-Z])/g,
    read: (m) => ({ kind: "obtuseTriangle", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /(?<![A-Z])(?:正三角形|等边三角形)\s*△?\s*([A-Z])([A-Z])([A-Z])(?![A-Z])/g,
    read: (m) => ({ kind: "equilateral", targets: names(`${m[1]}${m[2]}${m[3]}`) })
  },
  {
    pattern: /点?\s*([A-Z])\s*在\s*△?\s*([A-Z])([A-Z])([A-Z])\s*(?:内部|内)/g,
    read: (m) => ({ kind: "pointInsideTriangle", targets: [m[1]!, m[2]!, m[3]!, m[4]!] })
  },
  {
    /**
     * **角平分线**（2026-10-20，探针里"没有判据的家族"中常见的一族）。
     *
     * 三种写法共用的约定：`targets = [点, 顶点, 一边端点, 另一边端点]`（与 `midpoint` /
     * `pointOnSegment` 一样"被约束的对象在先"）。判据见 `diagramVerification` 的
     * `angleBisector` 分支：**两个角相等**且**点在角内部**。
     *
     * 只收**带角名**的写法：`AD 是角平分线` 没说哪个角，`D` 可能在任何一条平分线上 ⇒ 不猜
     *（残留扫描器照旧接住它，理由里点名"角平分线"）。
     *
     * `AD 是 ∠BAC 的平分线`：线段 AD 的**首字母必须是角的顶点**（`A`），否则它说的就不是
     * 同一个角 —— 那是另一件事，读一半比读不出更坏。
     */
    pattern: /([A-Z])([A-Z])\s*(?:是|为)\s*∠\s*([A-Z])([A-Z])([A-Z])\s*的?\s*(?:角)?平分线/g,
    read: (m) => (m[1] !== m[4] ? null : { kind: "angleBisector", targets: [m[2]!, m[4]!, m[3]!, m[5]!] })
  },
  {
    /** `AD 平分 ∠BAC`（与上一条同一个判据，只是词序不同）。 */
    pattern: /([A-Z])([A-Z])\s*平分\s*∠\s*([A-Z])([A-Z])([A-Z])/g,
    read: (m) => (m[1] !== m[4] ? null : { kind: "angleBisector", targets: [m[2]!, m[4]!, m[3]!, m[5]!] })
  },
  {
    /** `∠BAC 的平分线交 BC 于点 D`（点写在后面）：同一条义务。 */
    pattern: /∠\s*([A-Z])([A-Z])([A-Z])\s*的\s*(?:角)?平分线\s*交\s*([A-Z])([A-Z])\s*于点\s*([A-Z])/g,
    read: (m) => ({ kind: "angleBisector", targets: [m[6]!, m[2]!, m[1]!, m[3]!] })
  },
  {
    pattern: /(\d+(?:\.\d+)?)\s*([A-Z]{2})\s*[·*]\s*([A-Z]{2})\s*=\s*\|([A-Z]{2})\|²/g,
    read: (m) => {
      const scalar = finitePositive(m[1])
      if (scalar === null) return null
      return { kind: "vectorDot", targets: [...names(m[2]), ...names(m[3]), ...names(m[4])], value: scalar }
    }
  },
  {
    pattern: new RegExp(`二面角\\s*(${POINT_NAME})\\s*[-−–—]\\s*(${POINT_NAME})\\s*(${POINT_NAME})\\s*[-−–—]\\s*(${POINT_NAME})\\s*的?正弦值?\\s*(?:为|是|=)\\s*((?:(?:\\d+(?:\\.\\d+)?\\s*)?√\\s*)?\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?)(?=\\s*(?:[，,。；;]|\\.(?!\\d)|$))`, "g"),
    read: (m) => {
      const value = positiveRadicalOrFraction(m[5]!)
      return value === null || value > 1 ? null : { kind: "dihedralSine", targets: m.slice(1, 5), value }
    }
  },
  {
    pattern: new RegExp(`二面角\\s*(${POINT_NAME})\\s*[-−–—]\\s*(${POINT_NAME})\\s*(${POINT_NAME})\\s*[-−–—]\\s*(${POINT_NAME})\\s*的?余弦值?\\s*(?:为|是|=)\\s*((?:(?:\\d+(?:\\.\\d+)?\\s*)?√\\s*)?\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?)(?=\\s*(?:[，,。；;?？]|\\.(?!\\d)|$))`, "g"),
    read: (m) => {
      const cosVal = positiveRadicalOrFraction(m[5]!)
      if (cosVal === null || cosVal > 1) return null
      return { kind: "dihedral", targets: m.slice(1, 5).map(canonicalPointName), value: (Math.acos(cosVal) * 180) / Math.PI }
    }
  },
  {
    pattern: new RegExp(`二面角\\s*(${POINT_NAME})\\s*[-−]\\s*(${POINT_NAME})(${POINT_NAME})\\s*[-−]\\s*(${POINT_NAME})\\s*(?:的大小)?(?:=|[为為]|是)\\s*(?:(\\d+(?:\\.\\d+)?)\\s*°|(直二面角))`, "g"),
    read: (m) => {
      const value = m[6] ? 90 : finitePositive(m[5])
      return value === null || value >= 180 ? null : { kind: "dihedral", targets: m.slice(1, 5).map(canonicalPointName), value }
    }
  },
  {
    /** 角的余弦值唯一确定 (0°, 180°) 内的内角：`cos∠ABC = 1/2` / `cos∠BAC = -√2/2`。 */
    pattern: /cos\s*∠\s*([A-Z][A-Z0-9′'₁₂₃₄₅₆₇₈₉]*)\s*([A-Z][A-Z0-9′'₁₂₃₄₅₆₇₈₉]*)\s*([A-Z][A-Z0-9′'₁₂₃₄₅₆₇₈₉]*)\s*=\s*([-−–+]?\s*(?:(?:\d+(?:\.\d+)?\s*)?√\s*)?\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)(?=\s*(?:[，,。；;?？]|\.(?!\d)|$))/g,
    read: (m) => {
      const cosVal = signedRadicalOrFraction(m[4]!)
      if (cosVal === null || !(cosVal > -1 && cosVal < 1)) return null
      const targets = [canonicalPointName(m[1]!), canonicalPointName(m[2]!), canonicalPointName(m[3]!)]
      if (new Set(targets).size !== 3) return null
      return { kind: "planarAngle", targets, value: (Math.acos(cosVal) * 180) / Math.PI }
    }
  },
  {
    /**
     * **平面上的数值角**：`∠ABC=60°`（§3-F）。
     *
     * 三点名必须**互异**（`∠ABA` 不是角）；度数按度收，`0` 与 `≥180` **读不出来** ⇒ 落 `unverified`
     * （"认不出就如实说未核验"这条纪律不因为多认了一种写法而松动 —— 句法对、几何退化的那些，
     * 由核验器与构造器各自拒绝）。
     *
     * **它必须排在 `UNREAD_CONDITION` 能够到它之前**（读取器表本来就在前面按序试），
     * 否则这句会同时进 `givens` 与 `unverified` 两处。
     */
    pattern: /∠\s*([A-Z][A-Z0-9′'₁₂₃₄₅₆₇₈₉]*)\s*([A-Z][A-Z0-9′'₁₂₃₄₅₆₇₈₉]*)\s*([A-Z][A-Z0-9′'₁₂₃₄₅₆₇₈₉]*)\s*=\s*(\d+(?:\.\d+)?)\s*°/g,
    read: (m) => {
      const value = finitePositive(m[4])
      if (value === null || value >= 180) return null
      const targets = [m[1], m[2], m[3]]
      if (new Set(targets).size !== 3) return null
      return { kind: "planarAngle", targets, value }
    }
  },
  {
    /**
     * **单字母角**（Task 11 的边界「`∠A` 单字母角不认」，2026-10-14）：`∠A=60°`。
     *
     * 它必须排在**三个点名那条之后**：`∠ABC=60°` 里 `∠A` 后面跟的是 `B` 而不是 `=`，
     * 所以三条读取器不会互相半吃 —— 但顺序仍然固定，免得以后有人把这条挪到前面。
     *
     * 顶点用**一个点名**记下来，两条边由 `resolveStatedVertexAngle` 在整句解析完之后
     * 按**形状从句的环**取邻点（环的解析只有 `parseShapeClause` 一处，不另写一套）。
     */
    pattern: /∠\s*([A-Z])\s*=\s*(\d+(?:\.\d+)?)\s*°/g,
    read: (m) => {
      const value = finitePositive(m[2])
      // 与三点名那条同一把尺子：`0°` 不是角、`≥180°` 不是内角。
      if (value === null || value >= 180) return null
      return { kind: "planarAngle", targets: [m[1], STATED_VERTEX_ANGLE], value }
    }
  },
  {
    /**
     * **线面角**（Task 13 边界，2026-10-14）：`AA′与底面所成角为45°` / `AA′与平面ABC所成角为60°`。
     *
     * 两种写法都收：**平面点名**直接写出来的（`平面ABC`），以及只写"**底面**"的 ——
     * 后者的底环由**形状从句**给出，而形状从句的解析只有一处（`parseShapeClause`），
     * 所以这一条先原样留下"底面"这个占位，由 `resolveStatedBasePlane` 在整句解析完**之后**
     * 落成具体点名（认不出底环就如实落未核验，**不猜一个平面**）。
     *
     * 范围是 **(0°, 90°)**：`0°` 不是角（`finitePositive` 已经挡掉），`90°` 是"侧棱躺进底面"。
     */
    pattern: new RegExp(`(?:直线\\s*)?(${SEGMENT_NAME})\\s*与\\s*(?:(?:平面|底面)\\s*(${PLANE_NAME})|(底面)|(${PLANE_NAME}))\\s*所成(?:的)?角\\s*(?:的大小)?(?:为|=|是)\\s*(\\d+(?:\\.\\d+)?)\\s*°`, "g"),
    read: (m) => {
      const value = finitePositive(m[5])
      if (value === null || value >= 90) return null
      const line = names(m[1])
      if (line.length !== 2) return null
      if (m[3] === "底面") return { kind: "linePlaneAngle", targets: [...line, STATED_BASE], value, planeLengths: [2, 1] }
      const stated = m[2] ?? m[4]
      if (!stated) return null
      const plane = names(stated)
      if (plane.length < 3 || new Set(plane).size !== plane.length) return null
      return { kind: "linePlaneAngle", targets: [...line, ...plane], value, planeLengths: [2, plane.length] }
    }
  },
  /**
   * **函数与直线的交点个数**（Task 15 边界）：三条读取器与圆锥曲线那一族**同一套线形写法**
   *（斜截式 / 水平线 / 竖直线，连"水平线后面不许再跟 `x`"那条守卫都一样），差别只在
   * 末端收的是"有几个交点"而不是"相交于 A、B"。
   *
   * ## 为什么"个数"写在**前瞻**里，而不是吃掉中间那段
   *
   * 题面里那段曲线描述带着 `f(x)=…`，而它**已经**被函数定义那条读取器按字符占位收走了
   *（解析器按字符去重：任何重叠都会让后一条读取器整条跳过）。所以这三条只**占用**
   *「直线 …」那一段，个数用一个有界前瞻（`{0,30}?`，不跨标点）去看 ——
   * 两边都不抢对方的地盘。曲线写在前面、直线写在前面，两种语序都收。
   *
   * 数字后面那句 `(?![eE][+-]?\d)` 是**防半读**：`y = 1e-12` 若被读成 `y = 1`，
   * 得到的是一个**看着成立、其实换了条件**的义务 —— 宁可读不出（落未核验）。
   */
  {
    pattern: new RegExp(`直线\\s*y\\s*=\\s*([+-]?\\s*\\d*(?:\\.\\d+)?)(?![eE][+-]?\\d)\\s*\\*?\\s*x\\s*(?:([+-])\\s*(\\d+(?:\\.\\d+)?)(?![eE][+-]?\\d))?(?=[^，,。；;]{0,30}?${INTERSECTION_COUNT_CLAIM})`, "g"),
    read: (m) => {
      const slope = statedSlope(m[1])
      if (slope === null) return null
      const intercept = m[3] === undefined ? 0 : Number(m[3]) * (m[2] === "-" ? -1 : 1)
      return intersectionCountDraft({ kind: "slope", slope, intercept }, m[4] ?? "")
    }
  },
  {
    pattern: new RegExp(`直线\\s*y\\s*=\\s*([+-]?\\d+(?:\\.\\d+)?)(?![eE][+-]?\\d)(?!\\s*\\*?\\s*x)(?=[^，,。；;]{0,30}?${INTERSECTION_COUNT_CLAIM})`, "g"),
    read: (m) => {
      const intercept = Number(m[1])
      if (!Number.isFinite(intercept)) return null
      return intersectionCountDraft({ kind: "slope", slope: 0, intercept }, m[2] ?? "")
    }
  },
  {
    pattern: new RegExp(`直线\\s*x\\s*=\\s*([+-]?\\d+(?:\\.\\d+)?)(?![eE][+-]?\\d)(?=[^，,。；;]{0,30}?${INTERSECTION_COUNT_CLAIM})`, "g"),
    read: (m) => {
      const x = Number(m[1])
      if (!Number.isFinite(x)) return null
      return intersectionCountDraft({ kind: "vertical", x }, m[2] ?? "")
    }
  },
  {
    /**
     * **直线一般式**（与 `conicChord` 那一支同一个换算：`lineFromGeneralForm`）。
     * 交点个数这一支此前只认斜截式与竖直线，`2x−y+1=0` 会整条丢掉。
     */
    pattern: new RegExp(`直线\\s*(?:[a-z]\\s*[:：]\\s*)?([-−–+]?)\\s*(\\d+(?:\\.\\d+)?)?\\s*\\*?\\s*x\\s*([-−–+])\\s*(\\d+(?:\\.\\d+)?)?\\s*\\*?\\s*y\\s*(?:([-−–+])\\s*(\\d+(?:\\.\\d+)?))?\\s*=\\s*0(?=[^，,。；;]{0,30}?${INTERSECTION_COUNT_CLAIM})`, "g"),
    read: (m) => {
      const a = (isMinus(m[1]) ? -1 : 1) * (m[2] === undefined ? 1 : Number(m[2]))
      const b = (isMinus(m[3]) ? -1 : 1) * (m[4] === undefined ? 1 : Number(m[4]))
      const c = m[5] === undefined ? 0 : (isMinus(m[5]) ? -1 : 1) * Number(m[6])
      const line = lineFromGeneralForm(a, b, c)
      return line === null ? null : intersectionCountDraft(line, m[7] ?? "")
    }
  },
  /**
   * **独立直线方程**：`绘制以原点为圆心、半径为 3 的圆和直线 y=1` / `画直线 y=2x-1` / `直线 x=-2` / `直线 3x+4y-5=0`。
   *
   * 排在 `conicChord` 与 `functionLineIntersections` 之后，且用负向前瞻排除带「相交/相切/交点/相离」关系声明的句子
   * 与科学计数法 `1e-12`，只收独立作图直线，由核验器按候选图直线端点到解析直线的垂距独立核验。
   */
  {
    pattern: /(?:直|准|渐近|对称)线\s*(?:[a-zA-Z]\s*[:：]\s*)?y\s*=\s*([+-−]?\s*\d*(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)(?![eE][+-]?\d)\s*\*?\s*x(?:\s*([+-−])\s*(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)(?![eE][+-]?\d))?(?=\s*(?:[，,。；;？?！!和与及]|$))(?!\s*(?:与|和)[^，,。；;\n]{0,30}(?:相交|交于|相切|切于|有[^，,。；;\n]{0,8}交点|相离))/g,
    read: (m) => {
      const rawSlope = (m[1] ?? "").replace(/[−–—]/g, "-").replace(/\s+/g, "")
      const slope = rawSlope === "" || rawSlope === "+" ? 1 : rawSlope === "-" ? -1 : signedRadicalOrFraction(rawSlope)
      if (slope === null) return null
      const interceptMag = m[3] === undefined ? 0 : signedRadicalOrFraction(m[3])
      if (interceptMag === null) return null
      const intercept = m[2] !== undefined && isMinus(m[2]) ? -interceptMag : interceptMag
      return { kind: "lineEquation", targets: [], line: { kind: "slope", slope, intercept } }
    }
  },
  {
    pattern: /(?:直|准|渐近|对称)线\s*(?:[a-zA-Z]\s*[:：]\s*)?y\s*=\s*([+-−]?\s*\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)(?![eE][+-]?\d)(?!\s*\*?\s*x)(?=\s*(?:[，,。；;？?！!和与及]|$))(?!\s*(?:与|和)[^，,。；;\n]{0,30}(?:相交|交于|相切|切于|有[^，,。；;\n]{0,8}交点|相离))/g,
    read: (m) => {
      const intercept = signedRadicalOrFraction(m[1] ?? "")
      return intercept === null ? null : { kind: "lineEquation", targets: [], line: { kind: "slope", slope: 0, intercept } }
    }
  },
  {
    pattern: /(?:直|准|渐近|对称)线\s*(?:[a-zA-Z]\s*[:：]\s*)?x\s*=\s*([+-−]?\s*\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)?)(?![eE][+-]?\d)(?!\s*\*?\s*y)(?=\s*(?:[，,。；;？?！!和与及]|$))(?!\s*(?:与|和)[^，,。；;\n]{0,30}(?:相交|交于|相切|切于|有[^，,。；;\n]{0,8}交点|相离))/g,
    read: (m) => {
      const x = signedRadicalOrFraction(m[1] ?? "")
      return x === null ? null : { kind: "lineEquation", targets: [], line: { kind: "vertical", x } }
    }
  },
  {
    pattern: /(?:直|准|渐近|对称)线\s*(?:[a-zA-Z]\s*[:：]\s*)?([-−–+]?)\s*(\d+(?:\.\d+)?)?\s*\*?\s*x\s*([-−–+])\s*(\d+(?:\.\d+)?)?\s*\*?\s*y(?:\s*([-−–+])\s*(\d+(?:\.\d+)?))?\s*=\s*0(?=\s*(?:[，,。；;？?！!和与及]|$))(?!\s*(?:与|和)[^，,。；;\n]{0,30}(?:相交|交于|相切|切于|有[^，,。；;\n]{0,8}交点|相离))/g,
    read: (m) => {
      const a = (isMinus(m[1]) ? -1 : 1) * (m[2] === undefined ? 1 : Number(m[2]))
      const b = (isMinus(m[3]) ? -1 : 1) * (m[4] === undefined ? 1 : Number(m[4]))
      const c = m[5] === undefined ? 0 : (isMinus(m[5]) ? -1 : 1) * Number(m[6])
      const line = lineFromGeneralForm(a, b, c)
      return line === null ? null : { kind: "lineEquation", targets: [], line }
    }
  },
]
