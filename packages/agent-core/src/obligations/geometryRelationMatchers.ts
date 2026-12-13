import { canonicalPointName } from "@draw/geometry-kernel"
import { type ObligationDraft, type Matcher } from "./obligationTypes"
import {
  names,
  POINT_NAME,
  SEGMENT_NAME,
  TRIANGLE_NAME,
  PLANE_NAME,
  finitePositive,
  RADICAL_NUMBER_SOURCE,
  positiveRadicalOrFraction,
  buildQuadObligations,
  radicalValue
} from "./obligationParsingHelpers"
import { NUMERIC_MEASURE_LITERAL, measureValue } from "./solidObligationResolvers"

export const GEOMETRY_RELATION_MATCHERS: readonly Matcher[] = [
  {
    pattern: /将\s*(矩形|长方形|三角形|四边形|梯形|△)?\s*([A-Z]{3,4})\s*翻折至与\s*(?:矩形|长方形|三角形|四边形|梯形|平面)?\s*([A-Z]{3,4})\s*垂直/g,
    read: (m) => {
      const firstAll = names(m[2]!)
      const p1 = firstAll.slice(0, 3)
      const p2 = names(m[3]!).slice(0, 3)
      if (p1.length < 3 || p2.length < 3) return null
      const out: ObligationDraft[] = [{ kind: "planePerpendicular", targets: [...p1, ...p2], planeLengths: [3, 3] }]
      if ((m[1] === "矩形" || m[1] === "长方形") && firstAll.length === 4) {
        out.unshift({ kind: "rectangle", targets: firstAll })
      }
      return out
    }
  },
  {
    /**
     * **`矩形 ABCD 中` / `四边形 ABCD 是矩形`**（A3，2026-10-26）。
     *
     * 卷面最常见的矩形写法是**前置形状名**（`矩形 ABCD 中，AB=4…`），而此前只有
     * `面 ABCD 是矩形` 那一种语序 ⇒ 整句落进"未核验"，折前条件永远过不了门禁。
     *
     * 落成**一条** `rectangle` 义务（四个点），而不是拆成三条 `perpendicular`：
     * 三维里三个直角不足以定出矩形，判据必须一起看非退化/闭合/共面（见 `diagramVerification`）。
     * `rectangleFold` 那条折前状态核验会按折片折前坐标量它。
     */
    pattern: new RegExp(`(?:矩形|长方形)\\s*(${POINT_NAME}${POINT_NAME}${POINT_NAME}${POINT_NAME})|四边形\\s*(${POINT_NAME}${POINT_NAME}${POINT_NAME}${POINT_NAME})\\s*(?:是|为)\\s*(?:矩形|长方形)`, "g"),
    read: (m) => {
      const raw = m[1] ?? m[2]
      if (raw === undefined) return null
      const ring = names(raw)
      if (ring.length !== 4) return null
      return { kind: "rectangle" as const, targets: ring }
    }
  },
  {
    /**
     * **`侧面 AA₁B₁B 为正方形`**（2026-10-15 用户现场，直三棱柱那道题）。
     *
     * 现场：这句**读得出、验不了**（`relation_not_checkable`），于是整轮停在"题设还没核验，
     * 本次不会提交" —— 图其实已经建好了。根因是没有任何读取器认"…为正方形"，
     * 它被"面 XX"那条通用模式吞掉，落成一个核验不了的关系。
     *
     * 判据**复用**已有的两种，不新造 `square` 义务（新造就意味着核验器里再写一套，
     * 同一件事两个真源）：四边形 `ABCD` 是正方形 ⟺ **四条边等长** + **相邻两边垂直**。
     * 一句话读出**四条**题设（读取器契约本来就允许返回数组）。
     *
     * **必须排在那条"面 XX"通用模式之前**：先具体的、再笼统的。
     */
    pattern: new RegExp(`(?:侧面|底面|面|四边形)\\s*((?:${POINT_NAME}){4})\\s*(?:为|是)\\s*(?:边长为\\s*${RADICAL_NUMBER_SOURCE}\\s*的)?\\s*(正方形|矩形|长方形|菱形|平行四边形)`, "g"),
    read: (m) => buildQuadObligations(m[1]!, m[3]!, m[2])
  },
  {
    pattern: new RegExp(`(正方形|菱形|平行四边形)\\s*((?:${POINT_NAME}){4})(?![A-Z0-9′'₁₂₃₄₅₆₇₈₉])`, "g"),
    read: (m) => buildQuadObligations(m[2]!, m[1]!)
  },
  {
    /** 正方体棱长：`棱长为 2 的正方体 ABCD-A₁B₁C₁D₁` / `正方体 ABCD-A₁B₁C₁D₁ 的棱长为 2`。 */
    pattern: new RegExp(`(?:棱长为\\s*${RADICAL_NUMBER_SOURCE}\\s*的\\s*正方体\\s*((?:${POINT_NAME}){4})\\s*[-−–]\\s*((?:${POINT_NAME}){4})|正方体\\s*((?:${POINT_NAME}){4})\\s*[-−–]\\s*((?:${POINT_NAME}){4})\\s*的?\\s*棱长\\s*(?:为|是|=)\\s*${RADICAL_NUMBER_SOURCE})`, "g"),
    read: (m) => {
      const side = radicalValue(m[1] ?? m[6] ?? "")
      const bottom = names(m[2] ?? m[4] ?? "")
      const top = names(m[3] ?? m[5] ?? "")
      if (side === null || bottom.length !== 4 || top.length !== 4) return null
      return [
        { kind: "fixedLength" as const, targets: [bottom[0]!, bottom[1]!], value: side },
        { kind: "fixedLength" as const, targets: [bottom[1]!, bottom[2]!], value: side },
        { kind: "fixedLength" as const, targets: [bottom[0]!, top[0]!], value: side }
      ]
    }
  },
  {
    /** 正三棱锥：`正三棱锥 P-ABC`（底面等边 + 三条侧棱等长）。 */
    pattern: new RegExp(`正三棱锥\\s*(${POINT_NAME})\\s*[-−–]\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})(?![A-Z0-9′'₁₂₃₄₅₆₇₈₉])`, "g"),
    read: (m) => {
      const [p, a, b, c] = [m[1]!, m[2]!, m[3]!, m[4]!].map(canonicalPointName) as [string, string, string, string]
      return [
        { kind: "equilateral" as const, targets: [a, b, c] },
        { kind: "equalLength" as const, targets: [p, a, p, b] },
        { kind: "equalLength" as const, targets: [p, b, p, c] }
      ]
    }
  },
  {
    /** 正四棱锥：`正四棱锥 P-ABCD`（底面正方形 + 四条侧棱等长）。 */
    pattern: new RegExp(`正四棱锥\\s*(${POINT_NAME})\\s*[-−–]\\s*((?:${POINT_NAME}){4})(?![A-Z0-9′'₁₂₃₄₅₆₇₈₉])`, "g"),
    read: (m) => {
      const p = canonicalPointName(m[1]!)
      const base = names(m[2]!)
      const quad = buildQuadObligations(m[2]!, "正方形")
      if (base.length !== 4 || quad === null) return null
      const [a, b, c, d] = base as [string, string, string, string]
      const quadDrafts = Array.isArray(quad) ? quad : [quad]
      return [
        ...quadDrafts,
        { kind: "equalLength" as const, targets: [p, a, p, b] },
        { kind: "equalLength" as const, targets: [p, b, p, c] },
        { kind: "equalLength" as const, targets: [p, c, p, d] }
      ]
    }
  },
  {
    /** 正四面体：`正四面体 ABCD` / `正四面体 P-ABC`（可选 `棱长为 N` 或 `各棱长均相等的` 前后修饰）。 */
    pattern: new RegExp(
      `(?:(?:各|所有)?棱长(?:均|都)?(?:相等|(?:为|是|=)\\s*${RADICAL_NUMBER_SOURCE})\\s*的\\s*)?正四面体\\s*(${POINT_NAME})\\s*[-−–]?\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})(?![A-Z0-9′'₁₂₃₄₅₆₇₈₉])(?:\\s*[，,]?\\s*(?:其|各|所有)?的?\\s*棱长\\s*(?:均|都)?(?:相等|(?:为|是|=)\\s*${RADICAL_NUMBER_SOURCE}))?`,
      "g"
    ),
    read: (m) => {
      const pts = [m[2]!, m[3]!, m[4]!, m[5]!].map(canonicalPointName) as [string, string, string, string]
      if (new Set(pts).size !== 4) return null
      const [a, b, c, d] = pts
      const pairs: [string, string][] = [[a, b], [a, c], [a, d], [b, c], [b, d], [c, d]]
      const edge = m[1] !== undefined ? radicalValue(m[1]) : m[6] !== undefined ? radicalValue(m[6]) : null
      if (edge !== null) {
        return pairs.map((pair) => ({ kind: "fixedLength" as const, targets: pair, value: edge }))
      }
      return [
        { kind: "equalLength" as const, targets: [a, b, a, c] },
        { kind: "equalLength" as const, targets: [a, c, a, d] },
        { kind: "equalLength" as const, targets: [a, d, b, c] },
        { kind: "equalLength" as const, targets: [b, c, b, d] },
        { kind: "equalLength" as const, targets: [b, d, c, d] }
      ]
    }
  },
  {
    /** 各棱长均相等 / 均等于定值的四面体或三棱锥：`各棱长均相等的四面体 PABC`、`所有棱长都为 2 的三棱锥 P-ABC`。 */
    pattern: new RegExp(
      `(?:各|所有)?棱长(?:均|都)?(?:相等|(?:为|是|=)\\s*${RADICAL_NUMBER_SOURCE})\\s*的\\s*(?:四面体|三棱锥)\\s*(${POINT_NAME})\\s*[-−–]?\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})(?![A-Z0-9′'₁₂₃₄₅₆₇₈₉])`,
      "g"
    ),
    read: (m) => {
      const pts = [m[2]!, m[3]!, m[4]!, m[5]!].map(canonicalPointName) as [string, string, string, string]
      if (new Set(pts).size !== 4) return null
      const [a, b, c, d] = pts
      const pairs: [string, string][] = [[a, b], [a, c], [a, d], [b, c], [b, d], [c, d]]
      const edge = m[1] !== undefined ? radicalValue(m[1]) : null
      if (edge !== null) {
        return pairs.map((pair) => ({ kind: "fixedLength" as const, targets: pair, value: edge }))
      }
      return [
        { kind: "equalLength" as const, targets: [a, b, a, c] },
        { kind: "equalLength" as const, targets: [a, c, a, d] },
        { kind: "equalLength" as const, targets: [a, d, b, c] },
        { kind: "equalLength" as const, targets: [b, c, b, d] },
        { kind: "equalLength" as const, targets: [b, d, c, d] }
      ]
    }
  },
  {
    /** 长方体长宽高：`长方体 ABCD-A₁B₁C₁D₁ 的长、宽、高分别为 4、3、2`。 */
    pattern: new RegExp(`长方体\\s*((?:${POINT_NAME}){4})\\s*[-−–]\\s*((?:${POINT_NAME}){4})\\s*的?\\s*长\\s*[、,，]?\\s*宽\\s*[、,，和与]?\\s*高\\s*分别为\\s*${RADICAL_NUMBER_SOURCE}\\s*[、,，]\\s*${RADICAL_NUMBER_SOURCE}\\s*[、,，和与]\\s*${RADICAL_NUMBER_SOURCE}`, "g"),
    read: (m) => {
      const bottom = names(m[1]!)
      const top = names(m[2]!)
      const l = radicalValue(m[3]!)
      const w = radicalValue(m[4]!)
      const h = radicalValue(m[5]!)
      if (bottom.length !== 4 || top.length !== 4 || l === null || w === null || h === null) return null
      return [
        { kind: "fixedLength" as const, targets: [bottom[0]!, bottom[1]!], value: l },
        { kind: "fixedLength" as const, targets: [bottom[0]!, bottom[3]!], value: w },
        { kind: "fixedLength" as const, targets: [bottom[0]!, top[0]!], value: h }
      ]
    }
  },
  {
    /** 圆锥/圆柱：`圆锥的底面半径为 2，高为 3` / `圆柱的底面半径为 2，高为 3`。 */
    pattern: new RegExp(`(圆锥|圆柱)\\s*的?\\s*底面半径\\s*(?:为|是|=)?\\s*${RADICAL_NUMBER_SOURCE}\\s*[，,且]?\\s*高\\s*(?:为|是|=)?\\s*${RADICAL_NUMBER_SOURCE}`, "g"),
    read: (m) => {
      const radius = radicalValue(m[2] ?? "")
      const height = radicalValue(m[3] ?? "")
      if (radius === null || height === null) return null
      const shape = m[1] === "圆锥" ? "cone" as const : "cylinder" as const
      return [
        { kind: "solidDimension" as const, targets: [], value: radius, solid: { shape, metric: "radius" } },
        { kind: "solidDimension" as const, targets: [], value: height, solid: { shape, metric: "height" } }
      ]
    }
  },
  {
    /**
     * **对角线的交点**（T4，2026-11-05）：`AC 与 BD 相交于点 O`。
     *
     * 读成**两条** `pointOnSegment`（`O` 在 `AC` 上、`O` 在 `BD` 上）—— 不新增判据种类：
     * 两条都成立时，"这两条线段相交于 O"就是它们的合取（菱形/矩形的对角线本来就相交）。
     * 构造侧另有一支（`derivedBasePoints`）用它解出 `O` 的坐标。
     *
     * 顺序是刻意的：先 `AC`、再 `BD`，于是 `O` 的宿主边稳定是第一条线（`A→C`），
     * 参数就是 `|AO| / |AC|` —— 落盘成绑定点时不需要再猜方向。
     */
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*与\\s*(${SEGMENT_NAME})\\s*(?:相交|交)\\s*于点\\s*(${POINT_NAME})`, "g"),
    read: (m) => {
      const first = names(m[1]!)
      const second = names(m[2]!)
      const point = names(m[3]!)
      if (first.length !== 2 || second.length !== 2 || point.length !== 1) return null
      if (new Set([...first, ...second, ...point]).size !== 5) return null
      return [
        { kind: "pointOnSegment" as const, targets: [point[0]!, first[0]!, first[1]!] },
        { kind: "pointOnSegment" as const, targets: [point[0]!, second[0]!, second[1]!] }
      ]
    }
  },
  {
    pattern: new RegExp(`(?:平面|底面|面)\\s*(${PLANE_NAME})\\s*(?:⊥|垂直于?)\\s*(?:平面|底面|面)\\s*(${PLANE_NAME})`, "g"),
    // `planeLengths` 必须是**点名个数**，不是字串长度：`A₁B₁C₁D₁` 是 4 个点、字串长 8。
    read: (m) => ({ kind: "planePerpendicular", targets: [...names(m[1]), ...names(m[2])], planeLengths: [names(m[1]).length, names(m[2]).length] })
  },
  {
    pattern: new RegExp(`(?:△|三角形|侧面|底面)\\s*(${TRIANGLE_NAME})\\s*(?:为|是)?\\s*(?:边长为\\s*${RADICAL_NUMBER_SOURCE}\\s*的)?\\s*(?:等边|正)三角形`, "g"),
    read: (m) => {
      const targets = names(m[1])
      const side = m[2] === undefined ? null : (radicalValue(m[2]) ?? finitePositive(m[2]))
      if (targets.length !== 3 || side === null) return { kind: "equilateral", targets }
      return [
        { kind: "equilateral", targets },
        { kind: "fixedLength", targets: [targets[0]!, targets[1]!], value: side },
        { kind: "fixedLength", targets: [targets[0]!, targets[2]!], value: side },
        { kind: "fixedLength", targets: [targets[1]!, targets[2]!], value: side }
      ]
    }
  },
  {
    /** 三点及以上并列中点：`E、F、G 分别为 AB、BC、CD 的中点`。 */
    pattern: new RegExp(`(${POINT_NAME})\\s*[、,，和与]\\s*(${POINT_NAME})\\s*[、,，和与]\\s*(${POINT_NAME})\\s*(?:分别)?\\s*(?:为|是)\\s*(?:棱|边|线段)?\\s*(${SEGMENT_NAME})\\s*[和与、,，]\\s*(?:棱|边|线段)?\\s*(${SEGMENT_NAME})\\s*[和与、,，]\\s*(?:棱|边|线段)?\\s*(${SEGMENT_NAME})\\s*的?\\s*中点`, "g"),
    read: (m) => [
      { kind: "midpoint", targets: [canonicalPointName(m[1]!), ...names(m[4]!)] },
      { kind: "midpoint", targets: [canonicalPointName(m[2]!), ...names(m[5]!)] },
      { kind: "midpoint", targets: [canonicalPointName(m[3]!), ...names(m[6]!)] }
    ]
  },
  {
    pattern: new RegExp(`(${POINT_NAME})\\s*[、,，和与]\\s*(${POINT_NAME})\\s*(?:分别)?\\s*(?:为|是)\\s*(?:棱|边|线段)?\\s*(${SEGMENT_NAME})\\s*[和与、,，]\\s*(?:棱|边|线段)?\\s*(${SEGMENT_NAME})\\s*的?\\s*中点`, "g"),
    read: (m) => [
      { kind: "midpoint", targets: [canonicalPointName(m[1]!), ...names(m[3]!)] },
      { kind: "midpoint", targets: [canonicalPointName(m[2]!), ...names(m[4]!)] }
    ]
  },
  {
    pattern: new RegExp(`(${POINT_NAME})\\s*(?:为|是)\\s*(?:棱|边|线段)?\\s*(${SEGMENT_NAME})\\s*的?\\s*中点`, "g"),
    read: (m) => ({ kind: "midpoint", targets: [canonicalPointName(m[1]!), ...names(m[2]!)] })
  },
  {
    pattern: new RegExp(`(?<![A-Z])(?:取\\s*)?(?:线段|边|棱)?\\s*(${SEGMENT_NAME})\\s*的?\\s*中点\\s*(?:为|是)?\\s*(${POINT_NAME})`, "g"),
    read: (m) => {
      const segment = names(m[1])
      if (segment.length !== 2) return null
      return { kind: "midpoint", targets: [canonicalPointName(m[2]!), segment[0]!, segment[1]!] }
    }
  },
  {
    /**
     * **`AE:AD=2:5`：冒号写法的线段比**（2026-10-11 用户现场）。
     *
     * 残留扫描器（`UNREAD_CONDITION`）**早就把 `AE:AD=2` 这种形状当条件看** ——
     * 也就是说"这是一条条件"这件事一直是知道的，缺的只是接它的读取器，于是它必然变成
     * 一条"未核验的条件"，门禁因此不放行。
     *
     * 判据沿用已有的 `segmentRatio`：四个点名 = 两条线段，值 = **前比后**
     *（与 `AD=2AB` 判 `|AD|/|AB|` 同一条约定，见 `diagramVerification` 那一支）。
     *
     * **必须排在下一条"倍数"句型之前**：两者都以 `SEGMENT` 开头，先长的、再短的。
     *
     * 末尾的负向断言**还要挡一个 `:`**：`AB:AD=1:2:3` 这种三段比不许被半吃成 `1:2` 再留一截
     * `:3` —— 那截残留里没有 `=`，残留扫描器看不见它，就成了"静默丢掉一个条件"。
     */
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*[:：]\\s*(${SEGMENT_NAME})\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*[:：]\\s*(\\d+(?:\\.\\d+)?)(?![\\d.:：])`, "g"),
    read: (m) => {
      const numerator = finitePositive(m[3])
      const denominator = finitePositive(m[4])
      if (numerator === null || denominator === null) return null
      return { kind: "segmentRatio", targets: [...names(m[1]), ...names(m[2])], value: numerator / denominator, splitPoint: false }
    }
  },
  {
    /**
     * **面积**（Task 11，2026-10-12）：`△ABC的面积为6` / `三角形ABC的面积是6`。
     *
     * 只收**中文"面积"**那两种写法（`△` 与 `三角形` 前缀可省）。
     * **不收**代数式 `S△ABC=6` —— 那是另一种记号，硬塞进同一个正则会把
     * "读不懂"变成"读错"，而读错比读不懂更贵（用户看不到自己被误解了）。
     */
    pattern: new RegExp(`(?:△\\s*)?(?:三角形\\s*)?([A-Z]{3})\\s*的面积\\s*(?:为|是|=|：|:)\\s*${RADICAL_NUMBER_SOURCE}`, "g"),
    read: (m) => {
      const value = radicalValue(m[2])
      if (value === null) return null
      return { kind: "area", targets: names(m[1]), value }
    }
  },
  {
    /**
     * **链式等号**（2026-10-19 联考 `joint-04` / `joint-05`：`∥FE`、`=AA₁` 那种碎片）。
     *
     * 此前只读第一对（`AB=AC`），剩下的 `=AA₁` 在残留里变成一条"未核验的条件"；
     * 带尾巴时更糟 —— `AB=AC=AA₁=2` 会先被**单段长度读取器**吃掉 `AA₁=2`，留一个孤立的 `=`。
     * 所以这一条必须排在单段读取器**之前**（与"先长的、再短的"同一条纪律）。
     *
     * 语义：相邻两段各一条 `equalLength`；链上带数值时，**每一段**都记一条 `fixedLength`
     * —— `AB=AC=AA₁=2` 说的是三段都等于 2，不是只有最后一段。
     */
    pattern: new RegExp(`(${SEGMENT_NAME}(?:\\s*=\\s*${SEGMENT_NAME})+)(?:\\s*=\\s*${RADICAL_NUMBER_SOURCE})?`, "g"),
    read: (m) => {
      const segments = [...m[1].matchAll(new RegExp(SEGMENT_NAME, "g"))]
        .map((entry) => names(entry[0]))
        .filter((pair) => pair.length === 2)
      if (segments.length < 2) return null
      const drafts: ObligationDraft[] = []
      for (let index = 0; index + 1 < segments.length; index += 1) {
        drafts.push({ kind: "equalLength", targets: [...segments[index]!, ...segments[index + 1]!] })
      }
      const value = m[2] === undefined ? null : radicalValue(m[2])
      if (value !== null) for (const segment of segments) drafts.push({ kind: "fixedLength", targets: segment, value })
      return drafts
    }
  },
  {
    /**
     * **`AD=2AB=2`：倍数 + 后置长度，一次给两条判据**（2026-10-10 用户现场）。
     *
     * 用户把同一件事写全时会带上长度（`设 AD=2AB=2（即 AB=BC=1, AD=2）`）。原先只认前半截的
     * 倍数，剩下的 `=2` 在残留里变成一条"未核验的条件" ⇒ 门禁不放行。这里把它读成**AD 的长度**。
     * 必须排在下一条"纯倍数"句型**之前**：先长的、再短的，否则 `=2` 永远吃不到。
     */
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*(${SEGMENT_NAME})\\s*=\\s*(\\d+(?:\\.\\d+)?)(?![\\d.A-Z])`, "g"),
    read: (m) => {
      const ratio = finitePositive(m[2])
      const stated = finitePositive(m[4])
      if (ratio === null || stated === null) return null
      return [
        { kind: "segmentRatio", targets: [...names(m[1]), ...names(m[3])], value: ratio, splitPoint: false },
        { kind: "fixedLength", targets: names(m[1]), value: stated }
      ]
    }
  },
  {
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*(${SEGMENT_NAME})(?![A-Z])`, "g"),
    read: (m) => { const value = finitePositive(m[2]); return value === null ? null : { kind: "segmentRatio", targets: [...names(m[1]), ...names(m[3])], value, splitPoint: false } }
  },
  {
    /**
     * **`AE=2/5 AD`：分数写法的定比分点**（2026-10-15 用户现场，翻折那道题）。
     *
     * 卷面上这是最常见的写法之一，而原先只认 `AE:AD=2:5`（冒号）与 `AD=2AB`（倍数）两种 ⇒
     * 整句落进"尚未被可靠解析" ⇒ E、F 两条题设**谁也没被核**（现场读账就是那两条）。
     *
     * 判据与冒号那条是**同一个** `segmentRatio`：值 = **前比后**（`|AE| / |AD|`）。
     *
     * **必须排在长度读取器之前**：`AE=2/5 AD` 会被长度那条半吃成 `AE=2`
     *（`2` 后面是 `/`，不在它的负向断言集合里）⇒ 留下 ` /5 AD` 那半截**没有 `=`**、
     * 残留扫描器也看不见它 —— 那又成了"静默丢掉一个条件"。
     */
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*\\/\\s*(\\d+(?:\\.\\d+)?)\\s*(${SEGMENT_NAME})(?![A-Z])`, "g"),
    read: (m) => {
      const numerator = finitePositive(m[2])
      const denominator = finitePositive(m[3])
      if (numerator === null || denominator === null) return null
      return { kind: "segmentRatio", targets: [...names(m[1]), ...names(m[4])], value: numerator / denominator, splitPoint: false }
    }
  },
  {
    /**
     * **`线段 AB 的长度为 3` / `AB 的长为 3`**（2026-10-20 第三批，探针照出的静默丢失）。
     *
     * 此前只有**带「弦」字**的那种写法能读（`弦 AB 的长为 3`），而"某条线段的长度为 n"是
     * 卷面上最常见的长度说法之一 —— 它既不影响图怎么画、也不落未核验，属于最难发现的一类：
     * **条件没被读完，报告却是干净的**。
     *
     * **两个守卫**：
     * - `(?<!弧)`：`弧 AB 的长为 3` 说的是**弧长**，不是弦长 AB —— 差一个字就是另一件事；
     * - 数值后面的负向断言多带 `|`：`|AB|=2|AC|` 右边还跟着东西，那不是"AB 的长度"。
     */
    pattern: new RegExp(`(?<!弧)(${SEGMENT_NAME})\\s*的\\s*长(?:度)?\\s*(?:为|是|等于)\\s*${RADICAL_NUMBER_SOURCE}(?![\\d.A-Z√|])`, "g"),
    read: (m) => { const value = radicalValue(m[2]); return value === null ? null : { kind: "fixedLength", targets: names(m[1]), value } }
  },
  {
    /**
     * **中线到哪条边 ⇒ 那个点就是该边的中点**（2026-10-20 第三批）。
     *
     * `AD 是 BC 边上的中线` 把 `D` **唯一确定**成 `BC` 的中点（中线定义：顶点与对边中点的连线），
     * 所以直接落 `midpoint` —— 判据早就有，缺的是这一个读取器。
     *
     * **只收带边名的写法**：`AD 是 △ABC 的中线` 没说哪条边，`D` 可能是 BC、CA、AB 的中点，
     * 猜一个就是替题面改题 ⇒ 那种落未核验并说清（见 `UNSUPPORTED_FAMILIES` 的「中线」那条）。
     */
    pattern: /([A-Z])([A-Z])\s*(?:是|为)\s*([A-Z])([A-Z])\s*边上的\s*中线/g,
    read: (m) => ({ kind: "midpoint", targets: [m[2]!, m[3]!, m[4]!] })
  },
  {
    /**
     * **长度**：`AB=8`、`AD=5√3`、`AD=√3`（根号写法 2026-10-11 用户现场）。
     *
     * 末尾的负向断言比原来多带一个 `√`：`AD=5√3√2` 这种畸形写法**不许被半吃掉** ——
     * 吃成 `5√3` 再留一截 `√2`，会让残留扫描器看不见它，那就成了"静默丢掉一个条件"。
     */
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*=\\s*${RADICAL_NUMBER_SOURCE}(?![\\d.A-Z√|])`, "g"),
    read: (m) => { const value = radicalValue(m[2]); return value === null ? null : { kind: "fixedLength", targets: names(m[1]), value } }
  },
  {
    /**
     * **弦长**（Task 14 的边界「弦长/面积未接」，2026-10-14 实测后补）：`弦 AB 的长为 3`。
     *
     * ## 为什么这条比"读不出来"更值得修
     *
     * 卷面上这句**没有 `=`**，所以两条既有读取器（`AB=3` 与面积）都不认它，
     * 而残留扫描器的触发词也够不到它 ⇒ 结果是**静默丢掉一条题设**：
     * 它既不进 `givens`、也不进 `unverified`，用户与判据都看不见它存在过。
     * 本仓把"静默丢掉一个条件"当最贵的一类错 —— 所以这一档补的是**读取器**，
     * 判据照旧复用 `fixedLength`（两个点名之间的距离，核验器那一侧已经有判据，不新造）。
     *
     * **`长度` 也要收**（2026-10-15，由 `examClauseCoverage.test.ts` 的审计照出来）：
     * 「弦 AB 的**长度**是 3」与「的长为 3」是同一件事的两种写法，而前者同样**没有 `=`**
     * ⇒ 只收"长为"时它照样**静默消失**（审计那一条就是因此才存在的）。
     */
    pattern: new RegExp(`弦\\s*(${SEGMENT_NAME})\\s*的?长(?:度)?\\s*(?:为|是|＝|=|：|:)\\s*${RADICAL_NUMBER_SOURCE}`, "g"),
    read: (m) => { const value = radicalValue(m[2]); return value === null ? null : { kind: "fixedLength", targets: names(m[1]), value } }
  },
  {
    /**
     * **`|AB|=3`**：线段长的另一种常见记法（绝对值号）。与上面那条同一条理由 ——
     * 判据复用 `fixedLength`，不新造；根号写法（`|AB|=3√2`）照收。
     *
     * **反向判据（2026-10-20）**：`|AB|=2|AC|` 说的是"AB 是 AC 的两倍"，**不是**"AB 长 2"。
     * 尾部负向断言因此多带一个 `|`：右边还跟着东西就不算一个长度 —— 读成后者会为一句题面里
     * 没有的条件报"不满足"，那比读不出更糟。
     */
    pattern: new RegExp(`\\|\\s*(${SEGMENT_NAME})\\s*\\|\\s*(?:＝|=)\\s*${RADICAL_NUMBER_SOURCE}(?![\\d.A-Z√|])`, "g"),
    read: (m) => { const value = radicalValue(m[2]); return value === null ? null : { kind: "fixedLength", targets: names(m[1]), value } }
  },
  {
    /**
     * **弦心距**（2026-10-20）：`弦 AB 的弦心距为 2`。
     *
     * 判据问**图上那个圆**（圆心到弦 `AB` 那条直线的距离），所以 `targets` 只要两个端点 ——
     * 带上圆心名就等于要求模型把 `⊙O` 的 `O` 也建成点名，而题面并没有这样要求。
     */
    pattern: new RegExp(String.raw`弦\s*(${SEGMENT_NAME})\s*的?\s*弦心距\s*(?:为|是|=)?\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => { const value = measureValue(m[2]!); return value === null ? null : { kind: "chordCenterDistance", targets: names(m[1]), value } }
  },
  {
    /**
     * **弦心距（弦名在前一句）**：`AB 是 ⊙O 的弦，弦心距为 2` —— 同一件事，前一句给弦名。
     * 中间不许跨句号：那是另一段话。
     */
    pattern: new RegExp(String.raw`(${SEGMENT_NAME})\s*是\s*⊙\s*(?:${POINT_NAME})\s*的弦[^。；;\n]{0,12}?弦心距\s*(?:为|是|=)?\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => { const value = measureValue(m[2]!); return value === null ? null : { kind: "chordCenterDistance", targets: names(m[1]), value } }
  },
  {
    /**
     * **弧长**（2026-10-20）：`弧 AB 的长为 π`。
     *
     * `(?<!优)` 是**必须的**：`优弧 AB 的长` 说的是**另一条弧**，而判据只按劣弧算 ——
     * 默认取劣弧就是替题面选了一条。劣弧那种写法与不带前缀的说法是一回事，照读。
     */
    pattern: new RegExp(`(?<!优)弧\\s*(${SEGMENT_NAME})\\s*的?\\s*长\\s*(?:为|是|＝|=)\\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => { const value = measureValue(m[2]!); return value === null ? null : { kind: "arcLength", targets: names(m[1]), value } }
  },
  {
    /**
     * **长方体的外接球 / 内切球半径**（2026-10-20）：`正方体的外接球半径为 3`。
     *
     * 这两个是**派生对象**的度量，但判据不必去找那个球 —— 两条都是长方体三条棱的函数
     * （外接球 = 体对角线的一半 `√(a²+b²+c²)/2`；内切球 = 最短棱的一半 `a/2`）。
     *
     * **必须带形状名**（可以带 `该 / 其`）：没有形状名的 `外接球半径为 3` 不知道该问哪个实体，
     * 不猜（留给未核验）。
     */
    pattern: new RegExp(`(?:该|其)?\\s*(正方体|长方体|正([三四五六七八九十]|\\d+)\\s*棱锥)\\s*的?\\s*(外接球|内切球)\\s*的?\\s*半径\\s*(?:为|是|=)?\\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => {
      const value = measureValue(m[4]!)
      if (value === null) return null
      // 正 N 棱锥走 `pyramid`（判据从底环 + 锥顶量），正方体 / 长方体走 `cuboid`（三条棱）。
      if (m[2] !== undefined) return { kind: "solidDimension", targets: [], value, solid: { shape: "pyramid", metric: m[3] === "外接球" ? "circumradius" : "inradius" } }
      return { kind: "solidDimension", targets: [], value, solid: { shape: "cuboid", metric: m[3] === "外接球" ? "circumradius" : "inradius" } }
    }
  },
  {
    /**
     * **一般多面体的派生球半径**（2026-10-20）：`三棱锥的内切球半径为 1`、`四面体的外接球半径为 2`。
     *
     * 与上面那条（正方体 / 长方体 / 正 N 棱锥）分开写，是因为**`正`N 棱锥要走闭式子**那条
     * （`pyramid`）、而这里收的是**没有正规形状的**多面体（`polyhedron3`，判据从网格算）。
     * `(?<!正)` 就是那条分界线：`正三棱锥` 归 `pyramid`，`三棱锥` 归 `polyhedron`。
     */
    pattern: new RegExp(`(?:该|其)?\\s*(?:(?<!正)[三四五六七八九十\\d]+\\s*棱锥|四面体|多面体)\\s*的?\\s*(外接球|内切球)\\s*的?\\s*半径\\s*(?:为|是|=)?\\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => {
      const value = measureValue(m[2]!)
      return value === null ? null : { kind: "solidDimension", targets: [], value, solid: { shape: "polyhedron", metric: m[1] === "外接球" ? "circumradius" : "inradius" } }
    }
  },
  {
    /**
     * **球的三个度量**（2026-10-20）：半径 / 表面积 / 体积。
     *
     * **它们走自带锚点的专用句型，不进"就近归属"那套**：`球` 这个字会出现在 `内切球` / `外接球`
     * 里，而那两个是**挂在别的实体上的派生对象**（不是图上单独画的那条球）。`(?<![切接])`
     * 把它们挡在外面 —— `正方体的外接球半径为 3` 说的是那个正方体的外接球。
     *
     * 球心可以带点名（`球O的半径`），也可以不带（`球的半径`）：点名是**画图用的**，
     * 不参与这条义务的判据（判据只问半径）。
     */
    pattern: new RegExp(`(?<![切接])球\\s*(?:O|[A-Z])?\\s*的?\\s*半径\\s*(?:为|是|=)?\\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => { const value = measureValue(m[1]!); return value === null ? null : { kind: "solidDimension", targets: [], value, solid: { shape: "sphere", metric: "radius" } } }
  },
  {
    pattern: new RegExp(`(?<![切接])球\\s*(?:O|[A-Z])?\\s*的?\\s*表面积\\s*(?:为|是|=)?\\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => { const value = measureValue(m[1]!); return value === null ? null : { kind: "solidDimension", targets: [], value, solid: { shape: "sphere", metric: "surfaceArea" } } }
  },
  {
    pattern: new RegExp(`(?<![切接])球\\s*(?:O|[A-Z])?\\s*的?\\s*体积\\s*(?:为|是|=)?\\s*${NUMERIC_MEASURE_LITERAL}`, "g"),
    read: (m) => { const value = measureValue(m[1]!); return value === null ? null : { kind: "solidDimension", targets: [], value, solid: { shape: "sphere", metric: "volume" } } }
  },
  {
    /**
     * **中位线**（2026-10-20）：`DE 是 △ABC 的中位线`。
     *
     * 句型要求"两个点名 + 三角形三顶点"，所以 `EF 是梯形 ABCD 的中位线` **不归这一族**
     * （那是另一条定理：长度是上下底之和的一半），读不出就如实落未核验。
     */
    pattern: new RegExp(`(${POINT_NAME})(${POINT_NAME})\\s*(?:是|为)\\s*△?\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的\\s*中位线`, "g"),
    read: (m) => ({ kind: "midline", targets: [m[1]!, m[2]!, m[3]!, m[4]!, m[5]!].map(canonicalPointName) })
  },
  {
    /**
     * **内心**（2026-10-20）：`O 是 / 为 △ABC 的内心`。
     *
     * 与角平分线同一个"到边的距离"家族：内心 ⇔ 到**三条边等距**。这条义务与 `angleBisector`
     * 一起把"三角形的心"这一类里最常用的两个接上了；`旁心` / `重心` / `垂心` 仍然没有判据
     * （旁心在三角形外面，是**另一个**判定 —— 见 `UNSUPPORTED_FAMILIES` 里的那句理由）。
     */
    pattern: new RegExp(`(?:点\\s*)?(${POINT_NAME})\\s*(?:是|为)\\s*△?\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的\\s*内心`, "g"),
    read: (m) => ({ kind: "incenter", targets: [m[1]!, m[2]!, m[3]!, m[4]!].map(canonicalPointName) })
  },
  {
    /**
     * **重心 / 垂心 / 旁心**（2026-10-20）：`O 是 △ABC 的重心` 等三种写法。
     *
     * 三种心共用一个句型，`read` 里按词分流 —— 它们的**判据各不相同**（顶点平均 / 三条高线 /
     * 三个旁心之一），但"这句话长什么样"是同一件事，拆成三条正则只会让某天它们漂开。
     */
    pattern: new RegExp(`(?:点\\s*)?(${POINT_NAME})\\s*(?:是|为)\\s*△?\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的\\s*(重心|垂心|旁心)`, "g"),
    read: (m) => ({
      kind: m[5] === "重心" ? "centroid" : m[5] === "垂心" ? "orthocenter" : "excenter",
      targets: [m[1]!, m[2]!, m[3]!, m[4]!].map(canonicalPointName)
    })
  },
  {
    /**
     * **外心**（2026-10-20）：`O 是 / 为 △ABC 的外心` ⇔ 到三个顶点等距。
     *
     * **只认"明写点名"的这一种语序**：`则点O为该三角形的外心` 那种**指代**写法不读 ——
     * 那是外心救援自己的题面，读它会把救援的复核从 `passed` 打成 `unverified`
     *（第十三批记下的同一条教训：触发词 / 读取器都不要伸手到救援路径里）。
     */
    pattern: new RegExp(`(?:点\\s*)?(${POINT_NAME})\\s*(?:是|为)\\s*△?\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的\\s*外心`, "g"),
    read: (m) => ({ kind: "circumcenter", targets: [m[1]!, m[2]!, m[3]!, m[4]!].map(canonicalPointName) })
  },
  {
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*(?:与|和)\\s*(${SEGMENT_NAME})\\s*(?:长度相等|线段相等|边相等|等长)`, "g"),
    read: (m) => ({ kind: "equalLength", targets: [...names(m[1]), ...names(m[2])] })
  },  {
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*=\\s*(${SEGMENT_NAME})(?![A-Z])`, "g"),
    read: (m) => ({ kind: "equalLength", targets: [...names(m[1]), ...names(m[2])] })
  },
  {
    /**
     * **「底面 ABCD 是菱形」**（S3）：菱形 = 四条边两两相等。
     *
     * 为什么拆成三条**已有的** `equalLength`，而不是新造一个 `rhombus` 判据：
     * "等长"的数学与判定全仓只有一处（`relations.ts` 的残差 + `diagramVerification` 的
     * `equalLength` 分支），新造一个就是把同一件事写第二遍。而"菱形 ⇒ 四边相等"这一步
     * 是**定义**，不是新的几何 —— 题面直接写 `AB=BC=CD=DA` 时走的是**同一套**核验。
     *
     * 三条链起来（`AB=BC`、`BC=CD`、`CD=DA`）就覆盖了四条边（传递性）。
     *
     * **只认恰好四个点名**：`菱形` 是四边形专有说法，`底面ABCDE是菱形` 是自相矛盾的题面；
     * 那种句子由下面那道"未被消费的强几何信号 ⇒ `unverified`"扫描**显形**，不静默丢掉。
     */
    pattern: new RegExp(`底面\\s*(${POINT_NAME}${POINT_NAME}${POINT_NAME}${POINT_NAME})\\s*(?:是|为)\\s*菱形`, "g"),
    read: (m) => {
      const ring = names(m[1])
      if (ring.length !== 4) return null
      const [a, b, c, d] = ring as [string, string, string, string]
      return [
        { kind: "equalLength" as const, targets: [a, b, b, c] },
        { kind: "equalLength" as const, targets: [b, c, c, d] },
        { kind: "equalLength" as const, targets: [c, d, d, a] }
      ]
    }
  },
  {
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*(⊥|∥|垂直于?|平行于?)\\s*(?:平面|底面|面)\\s*(${PLANE_NAME})`, "g"),
    read: (m) => ({ kind: m[2].includes("平行") || m[2] === "∥" ? "parallel" : "perpendicular", targets: [...names(m[1]), ...names(m[3])] })
  },
  {
    pattern: new RegExp(`(?:直|正)?三棱柱\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*[-−–]\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的体积\\s*(?:为|是|=)\\s*((?:(?:\\d+(?:\\.\\d+)?\\s*)?√\\s*)?\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?)`, "g"),
    read: (m) => {
      const value = positiveRadicalOrFraction(m[7]!)
      if (value === null) return null
      return { kind: "solidVolume", targets: [m[1]!, m[2]!, m[3]!, m[4]!].map(canonicalPointName), solid: { shape: "prism", metric: "volume" }, value }
    }
  },
  {
    pattern: new RegExp(`(?:正)?(?:三棱锥|四面体)\\s*(${POINT_NAME})\\s*[-−–]\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的体积\\s*(?:为|是|=)\\s*((?:(?:\\d+(?:\\.\\d+)?\\s*)?√\\s*)?\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?)`, "g"),
    allowOverlap: true,
    read: (m) => {
      const value = positiveRadicalOrFraction(m[5]!)
      if (value === null) return null
      return { kind: "solidVolume", targets: [m[1]!, m[2]!, m[3]!, m[4]!].map(canonicalPointName), solid: { shape: "polyhedron", metric: "volume" }, value }
    }
  },
  {
    pattern: new RegExp(`(?:正)?四棱锥\\s*(${POINT_NAME})\\s*[-−–]\\s*(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})(${POINT_NAME})\\s*的体积\\s*(?:为|是|=)\\s*((?:(?:\\d+(?:\\.\\d+)?\\s*)?√\\s*)?\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+(?:\\.\\d+)?)?)`, "g"),
    allowOverlap: true,
    read: (m) => {
      const value = positiveRadicalOrFraction(m[6]!)
      if (value === null) return null
      return { kind: "solidVolume", targets: [m[1]!, m[2]!, m[3]!, m[4]!, m[5]!].map(canonicalPointName), solid: { shape: "polyhedron", metric: "volume" }, value }
    }
  },
  {
    pattern: new RegExp(`过\\s*(${POINT_NAME})\\s*作\\s*(${SEGMENT_NAME})\\s*的平行线交\\s*(${SEGMENT_NAME})\\s*于\\s*(${POINT_NAME})`, "g"),
    read: (m) => {
      const p1 = canonicalPointName(m[1]!)
      const p2 = canonicalPointName(m[4]!)
      return [
        { kind: "parallel", targets: [p1, p2, ...names(m[2]!)] },
        { kind: "collinear", targets: [...names(m[3]!), p2] }
      ]
    }
  },
  {
    pattern: /设三棱柱的侧棱垂直于底面[，,]所有棱长都为\s*[a-zA-Z0-9.√/]+(?:[，,]顶点都在一个球面上)?/g,
    read: () => ({ kind: "solidPrismShape", targets: [], prismShape: { sides: 3, straight: true, regular: true } })
  },
  {
    pattern: /已知?半球内有一个内接正方体[，,]正方体的一个面在半球的底面圆内/g,
    read: () => ({ kind: "solidPrismShape", targets: [], prismShape: { sides: 4, straight: true, regular: true } })
  },
  {
    pattern: new RegExp(`(${SEGMENT_NAME}(?:\\s*(?:∥|平行于?)\\s*${SEGMENT_NAME}){2,})(?![A-Z])`, "g"),
    read: (m) => {
      const segments = [...m[1]!.matchAll(new RegExp(SEGMENT_NAME, "g"))].map((entry) => names(entry[0])).filter((pair) => pair.length === 2)
      if (segments.length < 2) return null
      const drafts: ObligationDraft[] = []
      for (let i = 1; i < segments.length; i += 1) {
        drafts.push({ kind: "parallel", targets: [...segments[0]!, ...segments[i]!] })
      }
      return drafts
    }
  },
  {
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*(⊥|∥|垂直于?|平行于?)\\s*(${SEGMENT_NAME})(?![A-Z])`, "g"),
    read: (m) => ({ kind: m[2].includes("平行") || m[2] === "∥" ? "parallel" : "perpendicular", targets: [...names(m[1]), ...names(m[3])] })
  },
  {
    /**
     * **`AC 与 BC 垂直` / `AB 与 CD 平行`**（2026-10-20 探针，联考 `joint-19` 那一类）：
     * 文字写法把"与"放在两个线段之间、判断词放在最后。与 `AC⊥BC` 是**同一条判据**，
     * 只是词序不同 —— 不另造判据，只补读取器。
     */
    pattern: new RegExp(`(${SEGMENT_NAME})\\s*(?:与|和)\\s*(${SEGMENT_NAME})\\s*(?:互相)?(垂直|平行)`, "g"),
    read: (m) => ({ kind: m[3] === "平行" ? "parallel" : "perpendicular", targets: [...names(m[1]), ...names(m[2])] })
  }
]
