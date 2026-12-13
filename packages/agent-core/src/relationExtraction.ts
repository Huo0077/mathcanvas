import { POINT_NAME_SUFFIXES, splitPointNames } from "@draw/geometry-kernel"

import type { PlanRelation, PlanRelationKind, PlanRelationTarget } from "./contracts"

/**
 * 从用户原话里抽关系：原设计（方案一）让模型声明一张 `relations` 表，系统只做覆盖度校对 + 残差核验，
 * 想法是"判据精确、模型也没法糊弄过去"。
 */

/**
 * 关系词表：**只在这里定义一次**。顺序有意义（先长后短，避免 `垂直` 抢在 `垂直于` 前面）。
 *
 * `suffix: true` 表示**两个对象都写在词的前面**（`BC与AD等长`、`BC与AD之比`）——
 * 这类词的左侧要取**倒数第二段**，不是紧邻的那一段。实测踩到过：只取紧邻一段时，
 * "BC与AD等长"被读成 `AD`(左) 与 `等`(右)，于是两侧都不是线段，那条关系就废了。
 */
const RELATION_WORDS: readonly { kind: PlanRelationKind; suffix?: boolean; words: readonly string[] }[] = [
  { kind: "perpendicular", words: ["垂直于", "垂直", "⊥"] },
  { kind: "parallel", words: ["平行于", "平行", "∥"] },
  { kind: "coplanar", words: ["共面"] },
  { kind: "equalLength", suffix: true, words: ["长度相等", "线段相等", "边相等", "等长"] },
  { kind: "midpoint", words: ["中点"] },
  { kind: "ratio", suffix: true, words: ["之比", "比值", "比例"] }
]

export interface ExtractedRelation {
  relation: PlanRelation
  /** 这句话里**为什么**抽出它 —— 给日志与调试看，也用来向用户说明"我按什么判的"。 */
  evidence: string
}

export interface RelationExtraction {
  relations: ExtractedRelation[]
  /**
   * 原话里出现了关系词、但**没能**可靠抽成一条关系的原因。
   *
   * 它必须被如实报出来（"这条没被核验"），**不能**当成"已核验通过"。
   */
  unverified: string[]
}

/** 点名块：以一个大写字母开头、由字母/数字与后缀字形组成的极大串（`PA`、`ABCD`、`AA′`、`A₁B₁`）。几何里点名就是这个形状。 */
const POINT_NAME_BLOB = `[A-Z][A-Z0-9${POINT_NAME_SUFFIXES.join("")}']*`

const POINT_NAME_BLOB_RUN = new RegExp(POINT_NAME_BLOB, "g")

/** 中点句型的两种写法（`O为 BD的中点` / `M是中点 AD`）；块字母表与上面同一份。 */
const MIDPOINT_BEFORE = new RegExp(`(${POINT_NAME_BLOB})\\s*(?:为|是|乃)?\\s*(${POINT_NAME_BLOB})\\s*的中点`)
const MIDPOINT_AFTER = new RegExp(`(${POINT_NAME_BLOB})\\s*(?:为|是|乃)?\\s*中点\\s*(${POINT_NAME_BLOB})`)
/** `平面 ABD` / `面 A′B′C′`：前缀与点名之间允许空白（实测有空格的真实题面）。 */
const PLANE_PREFIX = new RegExp(`^\\s*(?:平面|面)\\s*(${POINT_NAME_BLOB})`)

/** 全文里的点名块。 */
function pointRuns(text: string): string[] {
  return [...text.matchAll(POINT_NAME_BLOB_RUN)].map((match) => match[0])
}

/**
 * `ABCD` → `["A","B","C","D"]`；`AA′` → `["A","A′"]`；`A1B1`（ASCII 下标）→ `[]`。
 *
 * 拆分**只认** `pointNames.ts` 的语法：拆不出就返回空数组（"读不出"），
 * 调用方照既有纪律把它报成 `unverified`，而不是拿半截结果当成功。
 */
function splitRun(run: string): string[] {
  return splitPointNames(run)
}

type Shape = { kind: "point" | "line" | "plane"; names: string[] }

/** 一个连续大写串代表什么：1 个字母 = 点；2 个 = 线段；≥3 个 = 多边形（定平面）。 */
function asShape(run: string, known: (name: string) => boolean): Shape | null {
  const names = splitRun(run)
  if (names.length === 1) return known(names[0]) ? { kind: "point", names } : null
  if (names.length === 2) return names.every(known) ? { kind: "line", names } : null
  return names.length >= 3 && names.every(known) ? { kind: "plane", names } : null
}

export function extractRelations(text: string, indexOf: (name: string) => number): RelationExtraction {
  /**
   * 在「求证 / 证明」处截断：那之后是要证的结论，不是题设：实测的代价：`（1）证明：BD⊥平面 PAC；` 里的目标被当成一条必须成立的关系，
   * 而它在题面给的数值下根本不成立（`BD·AC = 1 ≠ 0`）⇒ 任何计划都过不了门禁，用户永远画不出这张图。
   */
  const boundary = /(?:求证|证明)/.exec(text)
  const prompt = boundary === null ? text : text.slice(0, boundary.index)
  const relations: ExtractedRelation[] = []
  const unverified: string[] = []
  const known = (name: string) => indexOf(name) >= 0
  const vertexTarget = (name: string): PlanRelationTarget => ({ vertex: `v${indexOf(name)}` })

  for (const entry of RELATION_WORDS) {
    for (const word of entry.words) {
      let from = 0
      while (true) {
        const at = prompt.indexOf(word, from)
        if (at < 0) break
        from = at + word.length

        /**
         * **中点先按固定句型认**（`O为 BD的中点` / `M是AD中点`）—— 必须在下面那个"两侧点名"
         * 的通用逻辑**之前**：中点的两个操作数都写在词前，通用逻辑取到的 `left` 可能是
         * 上一句残留的串（实测 `O为 BD的中点` 就取空了），于是根本走不到句型处理。
         *
         * 几何题里中点的写法高度固定，直接认句型比"猜左右更可靠"。
         *
         * 用**字符串**比较而不是直接比 `entry.kind`：`tsc` 在它前面的分支收窄之后会把这里判成
         * "两个类型不可能相等"（`TS2367`），但运行期它是**可达的** —— 实测三种中点写法全部抽得到。
         * 那个收窄是编译器对 `continue` 链的推断，不是可达性的证据；这里明确绕开它。
         */
        if ((entry.kind as string) === "midpoint") {
          const window = prompt.slice(Math.max(0, at - 20), at + word.length + 12)
          /**
           * 两种固定句型都要认，实测它们都真实出现过：
           * - `O为 BD的中点`（点在词前、线段夹在"的"两侧）
           * - `M是中点 AD`（点在词前、线段**在词后**）
           */
          const before = MIDPOINT_BEFORE.exec(window)
          const after = MIDPOINT_AFTER.exec(window)
          const match: RegExpExecArray | null = before ?? after
          if (match) {
            const pointShape = asShape(match[1], known)
            const segmentShape = asShape(match[2], known)
            if (pointShape?.kind === "point" && segmentShape?.kind === "line") {
              relations.push({
                relation: { kind: "midpoint", targets: [vertexTarget(match[1]), ...segmentShape.names.map(vertexTarget)] },
                evidence: `${match[1]} 是 ${match[2]} 的中点`
              })
              continue
            }
          }
          unverified.push("原话里的「中点」没读成「X为YZ的中点」或「X是中点 YZ」这两种句型（需要一个点 + 一条由两个已知点组成的线段），未核验。")
          continue
        }

        /**
         * 关系词两侧的点名。
         *
         * - **前缀/中缀**（`垂直`、`平行`、`共面`）：左侧取**紧邻**的那一段，
         *   右侧取词后第一段。例：`PA垂直 平面 ABCD`、`BC平行 AD`。
         * - **后缀**（`等长`、`之比`）：**两个对象都写在词前面**，词后什么都没有。
         *   例：`BC与AD等长` 在"等长"处看到的是 `leftRuns = ["BC","AD"]`、`rightText = ""`。
         *   所以这两个名字要**都从左窗口取**：第一个是左操作数、第二个是右操作数。
         *   第一版只取紧邻那段，于是 `right = undefined`，整条关系作废（实测踩到）。
         */
        const leftRuns = pointRuns(prompt.slice(Math.max(0, at - 24), at))
        const rightText = prompt.slice(at + word.length, at + word.length + 24)
        // 右侧优先认「平面 / 面 + 点名」这种带前缀的写法，否则取词后第一个点名串。
        //
        // **允许前缀与点名之间有空白**（`平面 ABD`、`面 BCD`）—— 第一版写成 `(平面|面)\s*` 之后
        // 紧跟名字，实测在真实题面上**完全失效**：`平面 ABD⊥平面 BCD` 这类写法里
        // `平面` 与 `ABD` 之间有空格，正则匹配不上，于是 `right` 为空、整条垂直关系被丢掉，
        // 而它不会报错（只进 unverified）。用户现场那一句正是这种写法。
        const planePrefix = PLANE_PREFIX.exec(rightText)
        const trailing = planePrefix ? planePrefix[1] : pointRuns(rightText).at(0)

        const left = entry.suffix ? leftRuns.at(-2) : leftRuns.at(-1)
        const right = entry.suffix ? leftRuns.at(-1) : trailing
        if (!left || !right) {
          unverified.push(`原话里的「${word}」没有读到两侧的点名，未核验。`)
          continue
        }

        const leftShape = asShape(left, known)
        const rightShape = asShape(right, known)
        if (!leftShape || !rightShape) {
          unverified.push(`原话里的「${word}」（${left} / ${right}）里有点名不在这份计划里，未核验。`)
          continue
        }
        const describe = `${left} ${word} ${right}`

        if (entry.kind === "perpendicular" || entry.kind === "parallel") {
          // 线⊥面 / 线∥面：一侧是线（2 点）、另一侧是面（≥3 点）。
          if (leftShape.kind === "line" && rightShape.kind === "plane") {
            relations.push({ relation: { kind: entry.kind, targets: [...leftShape.names, ...rightShape.names.slice(0, 3)].map(vertexTarget) }, evidence: `${describe}（线 - 平面）` })
            continue
          }
          if (leftShape.kind === "plane" && rightShape.kind === "line") {
            relations.push({ relation: { kind: entry.kind, targets: [...rightShape.names, ...leftShape.names.slice(0, 3)].map(vertexTarget) }, evidence: `${describe}（平面 - 线）` })
            continue
          }
          if (leftShape.kind === "line" && rightShape.kind === "line") {
            relations.push({ relation: { kind: entry.kind, targets: [...leftShape.names, ...rightShape.names].map(vertexTarget) }, evidence: `${describe}（线 - 线）` })
            continue
          }
          unverified.push(`原话里的「${word}」（${left} / ${right}）不是"线-线"或"线-面"，未核验。`)
          continue
        }

        if (entry.kind === "coplanar") {
          const names = [...new Set([...leftShape.names, ...rightShape.names])]
          if (names.length < 4) {
            unverified.push(`原话里的「共面」只读到 ${names.length} 个点（要 ≥4），未核验。`)
            continue
          }
          relations.push({ relation: { kind: "coplanar", targets: names.map(vertexTarget) }, evidence: describe })
          continue
        }

        if (entry.kind === "equalLength" || entry.kind === "ratio") {
          if (leftShape.kind !== "line" || rightShape.kind !== "line") {
            unverified.push(`原话里的「${word}」（${left} / ${right}）两侧不都是线段，未核验。`)
            continue
          }
          relations.push({ relation: { kind: entry.kind, targets: [...leftShape.names, ...rightShape.names].map(vertexTarget) }, evidence: describe })
          continue
        }

        if (entry.kind === "midpoint") {
          /** 先认"X 为/是 YZ 的中点"这个固定句型，认不出才退回"词左侧的名字对"。 */
          const pattern = MIDPOINT_BEFORE.exec(prompt.slice(Math.max(0, at - 20), at + word.length + 2))
          const pointName = pattern ? pattern[1] : null
          const segmentRun = pattern ? pattern[2] : null
          const pointShape = pointName ? asShape(pointName, known) : null
          const segmentShape = segmentRun ? asShape(segmentRun, known) : null
          if (pointName && segmentRun && pointShape?.kind === "point" && segmentShape?.kind === "line") {
            relations.push({
              relation: { kind: "midpoint", targets: [vertexTarget(pointName), ...segmentShape.names.map(vertexTarget)] },
              evidence: `${pointName} 是 ${segmentRun} 的中点`
            })
            continue
          }
          // 退回"左侧是点、右侧是线段"这种写法（例如 `中点 M`）。
          if (leftShape.kind === "point" && rightShape.kind === "line") {
            relations.push({
              relation: { kind: "midpoint", targets: [vertexTarget(leftShape.names[0]), ...rightShape.names.map(vertexTarget)] },
              evidence: `${describe}（${left} 是 ${right} 的中点）`
            })
            continue
          }
          unverified.push(`原话里的「中点」没读成"点 + 线段"（认的是「X为YZ的中点」这种句型），未核验。`)
          continue
        }
      }
    }
  }

  return { relations, unverified }
}
