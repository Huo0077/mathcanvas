/**
 * 纯 TypeScript 确定性数字逻辑内核：
 * 1. 布尔表达式解析器（支持隐式与 AB、后缀非 A'、前缀非 !/~ /¬、异或 ^/⊕、括号、以及 Σm(...)+d(...) 最小项简写）
 * 2. 真值表求值与 2/3/4 变量卡诺图格雷码映射
 * 3. Quine-McCluskey + Petrick 精确化简（SOP 最简与或式 & POS 最简或与式，完整支持无关项 X）
 * 4. 卡诺图环面（跨边界）包围圈切片与静态 1 冒险（竞争冒险）检测
 */

export type LogicCell = 0 | 1 | "X"
export type VarCount = 2 | 3 | 4

export const VAR_NAMES_ALL = ["A", "B", "C", "D"] as const

export const KMAP_LOOP_PALETTE = [
  { stroke: "#2563eb", fill: "rgb(37 99 235 / 11%)" },
  { stroke: "#0d9488", fill: "rgb(13 148 136 / 11%)" },
  { stroke: "#d97706", fill: "rgb(217 119 6 / 11%)" },
  { stroke: "#7c3aed", fill: "rgb(124 58 237 / 11%)" },
  { stroke: "#e11d48", fill: "rgb(225 29 72 / 11%)" },
  { stroke: "#0284c7", fill: "rgb(2 132 199 / 11%)" }
] as const

export function varNamesFor(varCount: VarCount): string[] {
  return VAR_NAMES_ALL.slice(0, varCount)
}

export interface KMapSlice {
  rowStart: number
  rowSpan: number
  colStart: number
  colSpan: number
  /** 标记某条边是否因跨边界环面合并而开口（用于 SVG 绘制不封口跨边圆角框） */
  openTop?: boolean
  openBottom?: boolean
  openLeft?: boolean
  openRight?: boolean
}

export interface ImplicantGroup {
  id: string
  /** 三态编码：'0' | '1' | '-'，长度等于 varCount，索引对应 A, B, C, D */
  pattern: string
  /** 覆盖的最小项编号集合（包含被利用的无关项） */
  minterms: number[]
  /** 仅包含被覆盖的真值 1（SOP）或 0（POS）项 */
  essentialTargets: number[]
  /** ASCII 表达式片段，如 "A'B" 或 "(A+B')" */
  ascii: string
  /** 排版友好文本，如 "A'B"（渲染层可将其转成顶划线） */
  literals: { variable: string; negated: boolean }[]
  /** 对应卡诺图上的矩形切片（跨边界时会拆成 2 或 4 块开口圆角框） */
  kmapSlices: KMapSlice[]
  /** 循环色板索引 */
  colorIndex: number
}

export interface StaticHazard {
  m1: number
  m2: number
  /** 消除该静态 1 冒险所需的冗余乘积项（如 "BC"） */
  consensusTerm: string
}

export interface LogicAnalysis {
  varCount: VarCount
  variables: string[]
  cells: LogicCell[]
  ones: number[]
  zeros: number[]
  dontCares: number[]
  sopGroups: ImplicantGroup[]
  posGroups: ImplicantGroup[]
  sopExpression: string
  posExpression: string
  mintermNotation: string
  hazards: StaticHazard[]
}

export interface DigitalPreset {
  id: string
  name: string
  varCount: VarCount
  expression: string
  cells?: LogicCell[]
}

export const DIGITAL_PRESETS: readonly DigitalPreset[] = [
  {
    id: "majority3",
    name: "三人表决器",
    varCount: 3,
    expression: "AB + BC + AC"
  },
  {
    id: "full-adder-sum",
    name: "全加器本位和",
    varCount: 3,
    expression: "A ^ B ^ C"
  },
  {
    id: "kmap-wrap4",
    name: "四变量跨边化简",
    varCount: 4,
    expression: "m(0, 2, 5, 7, 8, 10, 13, 15)"
  },
  {
    id: "bcd-invalid",
    name: "BCD 含无关项",
    varCount: 4,
    expression: "m(0, 2, 4, 6, 8) + d(10, 11, 12, 13, 14, 15)"
  },
  {
    id: "hazard-demo",
    name: "竞争冒险示例",
    varCount: 3,
    expression: "A'B + AC"
  },
  {
    id: "mux2",
    name: "二选一数据选择器",
    varCount: 3,
    expression: "A'B + AC"
  }
]

// ---------------------------------------------------------------------------
// 1. 布尔表达式 / 最小项简写解析器
// ---------------------------------------------------------------------------

type AstNode =
  | { kind: "const"; value: 0 | 1 }
  | { kind: "var"; index: number }
  | { kind: "not"; operand: AstNode }
  | { kind: "bin"; op: "and" | "or" | "xor" | "xnor"; left: AstNode; right: AstNode }

type Token =
  | { type: "var"; index: number }
  | { type: "const"; value: 0 | 1 }
  | { type: "not" }
  | { type: "prime" }
  | { type: "and" }
  | { type: "or" }
  | { type: "xor" }
  | { type: "xnor" }
  | { type: "lparen" }
  | { type: "rparen" }

export type ParseExpressionResult =
  | { ok: true; varCount: VarCount; cells: LogicCell[]; normalizedInput: string }
  | { ok: false; error: string }

function parseMintermShorthand(raw: string, preferredVarCount?: VarCount): ParseExpressionResult | null {
  const cleaned = raw
    .trim()
    .replace(/^[YFL]\s*=\s*/i, "")
    .replaceAll("，", ",")
    .replaceAll("（", "(")
    .replaceAll("）", ")")
    .replaceAll("∑", "Σ")
  // 匹配例如：Σm(0,1,3) + d(5,7) 或 m(1,2,4)
  const shorthandRegex = /^(?:Σ\s*)?m\s*\(([^)]*)\)(?:\s*\+\s*(?:Σ\s*)?d\s*\(([^)]*)\))?$/i
  const match = shorthandRegex.exec(cleaned)
  if (!match) return null

  const parseList = (segment: string | undefined): number[] | null => {
    if (!segment || segment.trim() === "") return []
    const items = segment.split(",").map((s) => s.trim()).filter(Boolean)
    const nums: number[] = []
    for (const item of items) {
      if (!/^\d+$/.test(item)) return null
      const val = Number.parseInt(item, 10)
      if (!Number.isInteger(val) || val < 0 || val > 15) return null
      nums.push(val)
    }
    return nums
  }

  const ones = parseList(match[1])
  const dcs = parseList(match[2])
  if (ones === null || dcs === null) {
    return { ok: false, error: "最小项编号需为 0–15 之间的整数，用逗号分隔。" }
  }
  const maxIdx = Math.max(-1, ...ones, ...dcs)
  let inferred: VarCount = preferredVarCount ?? 3
  if (maxIdx >= 8) inferred = 4
  else if (maxIdx >= 4 && inferred < 3) inferred = 3

  const size = 1 << inferred
  const cells: LogicCell[] = Array.from({ length: size }, () => 0)
  for (const m of ones) {
    if (m < size) cells[m] = 1
  }
  for (const d of dcs) {
    if (d < size && cells[d] !== 1) cells[d] = "X"
  }
  return { ok: true, varCount: inferred, cells, normalizedInput: raw.trim() }
}

function tokenizeExpression(raw: string): { ok: true; tokens: Token[]; maxVarIndex: number } | { ok: false; error: string } {
  // 剥离左侧 "Y =" / "F =" / "L ="
  const body = raw
    .trim()
    .replace(/^[YFL]\s*=\s*/i, "")
    .replaceAll("（", "(")
    .replaceAll("）", ")")
    .replaceAll("’", "'")
    .replaceAll("′", "'")
    .replaceAll("·", "*")
    .replaceAll("•", "*")
    .replaceAll("×", "*")

  if (!body) {
    return { ok: false, error: "请输入布尔表达式，例如 AB + B'C 或 m(1,3,5,7)。" }
  }

  const tokens: Token[] = []
  let maxVarIndex = -1
  let i = 0

  while (i < body.length) {
    const ch = body[i]
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    // 关键字形式：AND / OR / NOT / XOR / XNOR
    const rest = body.slice(i)
    const kwMatch = /^(XNOR|XOR|AND|OR|NOT)(?![A-Za-z])/i.exec(rest)
    if (kwMatch) {
      const kw = kwMatch[1].toUpperCase()
      if (kw === "AND") tokens.push({ type: "and" })
      else if (kw === "OR") tokens.push({ type: "or" })
      else if (kw === "NOT") tokens.push({ type: "not" })
      else if (kw === "XOR") tokens.push({ type: "xor" })
      else if (kw === "XNOR") tokens.push({ type: "xnor" })
      i += kwMatch[1].length
      continue
    }

    const upper = ch.toUpperCase()
    const varIdx = VAR_NAMES_ALL.indexOf(upper as (typeof VAR_NAMES_ALL)[number])
    if (varIdx !== -1) {
      maxVarIndex = Math.max(maxVarIndex, varIdx)
      tokens.push({ type: "var", index: varIdx })
      i += 1
      continue
    }
    if (ch === "0" || ch === "1") {
      tokens.push({ type: "const", value: ch === "1" ? 1 : 0 })
      i += 1
      continue
    }
    if (ch === "!" || ch === "~" || ch === "¬") {
      tokens.push({ type: "not" })
      i += 1
      continue
    }
    if (ch === "'") {
      tokens.push({ type: "prime" })
      i += 1
      continue
    }
    if (ch === "*" || ch === "&" || ch === "∧") {
      tokens.push({ type: "and" })
      i += 1
      continue
    }
    if (ch === "+" || ch === "|" || ch === "∨") {
      tokens.push({ type: "or" })
      i += 1
      continue
    }
    if (ch === "^" || ch === "⊕") {
      tokens.push({ type: "xor" })
      i += 1
      continue
    }
    if (ch === "⊙") {
      tokens.push({ type: "xnor" })
      i += 1
      continue
    }
    if (ch === "(") {
      tokens.push({ type: "lparen" })
      i += 1
      continue
    }
    if (ch === ")") {
      tokens.push({ type: "rparen" })
      i += 1
      continue
    }
    return { ok: false, error: `不支持的符号「${ch}」。可使用变量 A–D、运算符 + · ' ! ^ ⊕ 与括号，或 m(0,1,3)。` }
  }

  return { ok: true, tokens, maxVarIndex }
}

function parseTokensToAst(tokens: Token[]): { ok: true; ast: AstNode } | { ok: false; error: string } {
  let pos = 0
  const peek = () => tokens[pos]
  const consume = () => tokens[pos++]

  const canStartPrimary = (tok: Token | undefined): boolean =>
    tok !== undefined &&
    (tok.type === "var" || tok.type === "const" || tok.type === "not" || tok.type === "lparen")

  const parseOr = (): AstNode => {
    let left = parseXor()
    while (peek()?.type === "or") {
      consume()
      const right = parseXor()
      left = { kind: "bin", op: "or", left, right }
    }
    return left
  }

  const parseXor = (): AstNode => {
    let left = parseAnd()
    while (peek()?.type === "xor" || peek()?.type === "xnor") {
      const tok = consume()
      const right = parseAnd()
      left = { kind: "bin", op: tok.type === "xor" ? "xor" : "xnor", left, right }
    }
    return left
  }

  const parseAnd = (): AstNode => {
    let left = parseUnary()
    while (peek()?.type === "and" || canStartPrimary(peek())) {
      if (peek()?.type === "and") consume()
      const right = parseUnary()
      left = { kind: "bin", op: "and", left, right }
    }
    return left
  }

  const parseUnary = (): AstNode => {
    if (peek()?.type === "not") {
      consume()
      return { kind: "not", operand: parseUnary() }
    }
    let node = parsePrimary()
    while (peek()?.type === "prime") {
      consume()
      node = { kind: "not", operand: node }
    }
    return node
  }

  const parsePrimary = (): AstNode => {
    const tok = peek()
    if (!tok) throw new Error("表达式不完整，缺少操作数。")
    if (tok.type === "var") {
      consume()
      return { kind: "var", index: tok.index }
    }
    if (tok.type === "const") {
      consume()
      return { kind: "const", value: tok.value }
    }
    if (tok.type === "lparen") {
      consume()
      const inner = parseOr()
      if (peek()?.type !== "rparen") {
        throw new Error("括号未闭合，缺少右括号「)」。")
      }
      consume()
      return inner
    }
    throw new Error("表达式语法有误，请检查运算符位置。")
  }

  try {
    const ast = parseOr()
    if (pos < tokens.length) {
      return { ok: false, error: "存在多余的符号或未匹配的括号。" }
    }
    return { ok: true, ast }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "表达式解析失败。" }
  }
}

function evalAst(node: AstNode, env: number[]): 0 | 1 {
  switch (node.kind) {
    case "const":
      return node.value
    case "var":
      return env[node.index] ? 1 : 0
    case "not":
      return evalAst(node.operand, env) ? 0 : 1
    case "bin": {
      const l = evalAst(node.left, env)
      const r = evalAst(node.right, env)
      if (node.op === "and") return (l & r) as 0 | 1
      if (node.op === "or") return (l | r) as 0 | 1
      if (node.op === "xor") return (l ^ r) as 0 | 1
      return (l === r ? 1 : 0)
    }
  }
}

export function mintermBits(index: number, varCount: VarCount): number[] {
  const bits: number[] = []
  for (let shift = varCount - 1; shift >= 0; shift -= 1) {
    bits.push((index >> shift) & 1)
  }
  return bits
}

export function parseBooleanExpression(raw: string, preferredVarCount?: VarCount): ParseExpressionResult {
  const shorthand = parseMintermShorthand(raw, preferredVarCount)
  if (shorthand) return shorthand

  const lexed = tokenizeExpression(raw)
  if (!lexed.ok) return lexed

  const parsed = parseTokensToAst(lexed.tokens)
  if (!parsed.ok) return parsed

  const minVars = Math.max(2, lexed.maxVarIndex + 1)
  const varCount: VarCount =
    preferredVarCount && preferredVarCount >= minVars
      ? preferredVarCount
      : (Math.min(4, minVars) as VarCount)

  const size = 1 << varCount
  const cells: LogicCell[] = []
  for (let m = 0; m < size; m += 1) {
    cells.push(evalAst(parsed.ast, mintermBits(m, varCount)))
  }
  return { ok: true, varCount, cells, normalizedInput: raw.trim() }
}

// ---------------------------------------------------------------------------
// 2. 卡诺图格雷码布局与跨边界包围圈切片
// ---------------------------------------------------------------------------

export interface KMapLayout {
  rowVars: string[]
  colVars: string[]
  rowCodes: string[]
  colCodes: string[]
  /** grid[row][col] = minterm index */
  grid: number[][]
}

const GRAY_1 = ["0", "1"]
const GRAY_2 = ["00", "01", "11", "10"]

export function buildKMapLayout(varCount: VarCount): KMapLayout {
  const vars = varNamesFor(varCount)
  if (varCount === 2) {
    // 行 = A, 列 = B
    const rowCodes = GRAY_1
    const colCodes = GRAY_1
    const grid = rowCodes.map((r) => colCodes.map((c) => Number.parseInt(r + c, 2)))
    return { rowVars: [vars[0]], colVars: [vars[1]], rowCodes, colCodes, grid }
  }
  if (varCount === 3) {
    // 行 = A, 列 = BC (00, 01, 11, 10)
    const rowCodes = GRAY_1
    const colCodes = GRAY_2
    const grid = rowCodes.map((r) => colCodes.map((c) => Number.parseInt(r + c, 2)))
    return { rowVars: [vars[0]], colVars: [vars[1], vars[2]], rowCodes, colCodes, grid }
  }
  // 4 变量：行 = AB, 列 = CD (00, 01, 11, 10)
  const rowCodes = GRAY_2
  const colCodes = GRAY_2
  const grid = rowCodes.map((r) => colCodes.map((c) => Number.parseInt(r + c, 2)))
  return { rowVars: [vars[0], vars[1]], colVars: [vars[2], vars[3]], rowCodes, colCodes, grid }
}

interface AxisInterval {
  start: number
  span: number
  openStart: boolean
  openEnd: boolean
}

function axisIntervals(indices: number[], axisLength: number): AxisInterval[] {
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  if (sorted.length === 0) return []
  if (sorted.length === axisLength) {
    return [{ start: 0, span: axisLength, openStart: false, openEnd: false }]
  }
  // 检查是否连续
  let contiguous = true
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] !== sorted[i - 1] + 1) {
      contiguous = false
      break
    }
  }
  if (contiguous) {
    return [{ start: sorted[0], span: sorted.length, openStart: false, openEnd: false }]
  }
  // 4 格格雷码中唯一非连续但环面相邻的合并是 [0, 3]
  if (axisLength === 4 && sorted.length === 2 && sorted[0] === 0 && sorted[1] === 3) {
    return [
      { start: 0, span: 1, openStart: true, openEnd: false },
      { start: 3, span: 1, openStart: false, openEnd: true }
    ]
  }
  // 兜底：逐段拆开
  return sorted.map((idx) => ({ start: idx, span: 1, openStart: false, openEnd: false }))
}

function computeKMapSlices(pattern: string, varCount: VarCount): KMapSlice[] {
  const layout = buildKMapLayout(varCount)
  const rows: number[] = []
  const cols: number[] = []
  const rowBitCount = layout.rowVars.length
  const rowPat = pattern.slice(0, rowBitCount)
  const colPat = pattern.slice(rowBitCount)

  const matchPat = (code: string, pat: string) => {
    for (let i = 0; i < code.length; i += 1) {
      if (pat[i] !== "-" && pat[i] !== code[i]) return false
    }
    return true
  }

  layout.rowCodes.forEach((code, r) => {
    if (matchPat(code, rowPat)) rows.push(r)
  })
  layout.colCodes.forEach((code, c) => {
    if (matchPat(code, colPat)) cols.push(c)
  })

  const rowIv = axisIntervals(rows, layout.rowCodes.length)
  const colIv = axisIntervals(cols, layout.colCodes.length)
  const slices: KMapSlice[] = []
  for (const r of rowIv) {
    for (const c of colIv) {
      slices.push({
        rowStart: r.start,
        rowSpan: r.span,
        colStart: c.start,
        colSpan: c.span,
        openTop: r.openStart,
        openBottom: r.openEnd,
        openLeft: c.openStart,
        openRight: c.openEnd
      })
    }
  }
  return slices
}

// ---------------------------------------------------------------------------
// 3. Quine-McCluskey + Petrick 精确逻辑化简
// ---------------------------------------------------------------------------

interface QmImplicant {
  pattern: string
  minterms: number[]
}

function combinePatterns(a: string, b: string): string | null {
  let diffIdx = -1
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      if (diffIdx !== -1) return null
      diffIdx = i
    }
  }
  if (diffIdx === -1) return null
  return `${a.slice(0, diffIdx)}-${a.slice(diffIdx + 1)}`
}

function countOnes(pattern: string): number {
  let n = 0
  for (const ch of pattern) if (ch === "1") n += 1
  return n
}

function literalCount(pattern: string): number {
  let n = 0
  for (const ch of pattern) if (ch !== "-") n += 1
  return n
}

function toBinaryPattern(m: number, varCount: VarCount): string {
  return m.toString(2).padStart(varCount, "0")
}

function findPrimeImplicants(terms: number[], varCount: VarCount): QmImplicant[] {
  if (terms.length === 0) return []
  let current: QmImplicant[] = [...new Set(terms)].sort((a, b) => a - b).map((m) => ({
    pattern: toBinaryPattern(m, varCount),
    minterms: [m]
  }))
  const primes = new Map<string, QmImplicant>()

  while (current.length > 0) {
    const groups = new Map<number, QmImplicant[]>()
    for (const item of current) {
      const ones = countOnes(item.pattern)
      const list = groups.get(ones) ?? []
      list.push(item)
      groups.set(ones, list)
    }

    const combinedFlags = new Set<string>()
    const nextMap = new Map<string, QmImplicant>()
    const keys = [...groups.keys()].sort((a, b) => a - b)

    for (const k of keys) {
      const g1 = groups.get(k) ?? []
      const g2 = groups.get(k + 1) ?? []
      for (const a of g1) {
        for (const b of g2) {
          const merged = combinePatterns(a.pattern, b.pattern)
          if (merged !== null) {
            combinedFlags.add(a.pattern)
            combinedFlags.add(b.pattern)
            if (!nextMap.has(merged)) {
              const mergedTerms = [...new Set([...a.minterms, ...b.minterms])].sort((x, y) => x - y)
              nextMap.set(merged, { pattern: merged, minterms: mergedTerms })
            }
          }
        }
      }
    }

    for (const item of current) {
      if (!combinedFlags.has(item.pattern) && !primes.has(item.pattern)) {
        primes.set(item.pattern, item)
      }
    }

    current = [...nextMap.values()]
  }

  return [...primes.values()]
}

function selectMinimalCover(primes: QmImplicant[], required: number[]): QmImplicant[] {
  if (required.length === 0) return []
  const reqSet = new Set(required)
  const chosen: QmImplicant[] = []
  const uncovered = new Set(required)

  // Step 1: 必选质蕴含项（Essential Prime Implicants）
  let changed = true
  while (changed && uncovered.size > 0) {
    changed = false
    for (const m of [...uncovered]) {
      const covering = primes.filter((p) => p.minterms.includes(m))
      if (covering.length === 1) {
        const essential = covering[0]
        if (!chosen.includes(essential)) {
          chosen.push(essential)
        }
        for (const coveredM of essential.minterms) {
          uncovered.delete(coveredM)
        }
        changed = true
      }
    }
  }

  if (uncovered.size === 0) return chosen

  // Step 2: 对剩余未覆盖项运行 Petrick 精确求解（2–4 变量规模极小，精确无近似）
  const remainingTerms = [...uncovered]
  const candidatePrimes = primes.filter(
    (p) => !chosen.includes(p) && p.minterms.some((m) => uncovered.has(m))
  )

  // 每个剩余项对应一组可选质蕴含项下标
  let products: Set<number>[] = [new Set()]
  for (const m of remainingTerms) {
    const options: number[] = []
    candidatePrimes.forEach((p, idx) => {
      if (p.minterms.includes(m)) options.push(idx)
    })
    const nextProducts: Set<number>[] = []
    for (const prod of products) {
      for (const opt of options) {
        const copy = new Set(prod)
        copy.add(opt)
        nextProducts.push(copy)
      }
    }
    // 吸收律剪枝：如果 A ⊆ B，则丢弃 B
    nextProducts.sort((a, b) => a.size - b.size)
    const pruned: Set<number>[] = []
    for (const cand of nextProducts) {
      let subsumed = false
      for (const kept of pruned) {
        if (kept.size <= cand.size && [...kept].every((x) => cand.has(x))) {
          subsumed = true
          break
        }
      }
      if (!subsumed) pruned.push(cand)
    }
    products = pruned
  }

  // 在全部极小覆盖里选：1) 项数最少；2) 文字总数最少；3) 字典序确定性稳定
  let bestCombo: number[] = []
  let bestScore = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
  for (const prod of products) {
    const indices = [...prod].sort((a, b) => a - b)
    const termCount = indices.length
    const lits = indices.reduce((sum, idx) => sum + literalCount(candidatePrimes[idx].pattern), 0)
    if (termCount < bestScore[0] || (termCount === bestScore[0] && lits < bestScore[1])) {
      bestScore = [termCount, lits]
      bestCombo = indices
    }
  }

  for (const idx of bestCombo) {
    chosen.push(candidatePrimes[idx])
  }

  // 过滤冗余（防御性检查）
  return chosen.filter((p) => p.minterms.some((m) => reqSet.has(m)))
}

function buildImplicantGroup(
  imp: QmImplicant,
  varCount: VarCount,
  mode: "sop" | "pos",
  requiredSet: Set<number>,
  colorIndex: number
): ImplicantGroup {
  const vars = varNamesFor(varCount)
  const literals: { variable: string; negated: boolean }[] = []

  for (let i = 0; i < varCount; i += 1) {
    const bit = imp.pattern[i]
    if (bit === "-") continue
    if (mode === "sop") {
      literals.push({ variable: vars[i], negated: bit === "0" })
    } else {
      // POS：该格为 0 代表原变量，为 1 代表反变量
      literals.push({ variable: vars[i], negated: bit === "1" })
    }
  }

  let ascii: string
  if (literals.length === 0) {
    ascii = mode === "sop" ? "1" : "0"
  } else if (mode === "sop") {
    ascii = literals.map((l) => (l.negated ? `${l.variable}'` : l.variable)).join("")
  } else {
    const sum = literals.map((l) => (l.negated ? `${l.variable}'` : l.variable)).join(" + ")
    ascii = literals.length > 1 ? `(${sum})` : sum
  }

  return {
    id: `${mode}-${imp.pattern}`,
    pattern: imp.pattern,
    minterms: imp.minterms,
    essentialTargets: imp.minterms.filter((m) => requiredSet.has(m)),
    ascii,
    literals,
    kmapSlices: computeKMapSlices(imp.pattern, varCount),
    colorIndex
  }
}

function detectStatic1Hazards(ones: number[], sopGroups: ImplicantGroup[], varCount: VarCount): StaticHazard[] {
  if (sopGroups.length <= 1 || ones.length <= 1) return []
  const oneSet = new Set(ones)
  const vars = varNamesFor(varCount)
  const hazards: StaticHazard[] = []
  const seenTerms = new Set<string>()

  for (const m1 of ones) {
    for (let bit = 0; bit < varCount; bit += 1) {
      const m2 = m1 ^ (1 << (varCount - 1 - bit))
      if (m2 <= m1 || !oneSet.has(m2)) continue
      const jointlyCovered = sopGroups.some((g) => g.minterms.includes(m1) && g.minterms.includes(m2))
      if (!jointlyCovered) {
        // 构造覆盖 (m1, m2) 的共识冗余项
        const p1 = toBinaryPattern(m1, varCount)
        const lits: string[] = []
        for (let i = 0; i < varCount; i += 1) {
          if (i === bit) continue
          lits.push(p1[i] === "1" ? vars[i] : `${vars[i]}'`)
        }
        const consensusTerm = lits.join("") || "1"
        if (!seenTerms.has(consensusTerm)) {
          seenTerms.add(consensusTerm)
          hazards.push({ m1, m2, consensusTerm })
        }
      }
    }
  }
  return hazards
}

export function analyzeTruthTable(cells: readonly LogicCell[], varCount: VarCount): LogicAnalysis {
  const expectedSize = 1 << varCount
  const normalized: LogicCell[] = Array.from({ length: expectedSize }, (_, i) => cells[i] ?? 0)
  const ones: number[] = []
  const zeros: number[] = []
  const dontCares: number[] = []

  normalized.forEach((v, idx) => {
    if (v === 1) ones.push(idx)
    else if (v === "X") dontCares.push(idx)
    else zeros.push(idx)
  })

  const onesSet = new Set(ones)
  const zerosSet = new Set(zeros)

  // SOP 化简
  let sopGroups: ImplicantGroup[] = []
  let sopExpression = "0"
  if (ones.length > 0) {
    if (ones.length + dontCares.length === expectedSize) {
      const fullPattern = "-".repeat(varCount)
      sopGroups = [
        buildImplicantGroup(
          { pattern: fullPattern, minterms: Array.from({ length: expectedSize }, (_, i) => i) },
          varCount,
          "sop",
          onesSet,
          0
        )
      ]
      sopExpression = "1"
    } else {
      const primes = findPrimeImplicants([...ones, ...dontCares], varCount)
      const cover = selectMinimalCover(primes, ones)
      sopGroups = cover.map((imp, idx) => buildImplicantGroup(imp, varCount, "sop", onesSet, idx))
      sopExpression = sopGroups.map((g) => g.ascii).join(" + ")
    }
  }

  // POS 化简（对 0 项做对偶覆盖）
  let posGroups: ImplicantGroup[] = []
  let posExpression = "1"
  if (zeros.length > 0) {
    if (zeros.length + dontCares.length === expectedSize) {
      const fullPattern = "-".repeat(varCount)
      posGroups = [
        buildImplicantGroup(
          { pattern: fullPattern, minterms: Array.from({ length: expectedSize }, (_, i) => i) },
          varCount,
          "pos",
          zerosSet,
          0
        )
      ]
      posExpression = "0"
    } else {
      const primes = findPrimeImplicants([...zeros, ...dontCares], varCount)
      const cover = selectMinimalCover(primes, zeros)
      posGroups = cover.map((imp, idx) => buildImplicantGroup(imp, varCount, "pos", zerosSet, idx))
      posExpression = posGroups.map((g) => g.ascii).join(" · ")
    }
  }

  const mPart = `Σm(${ones.join(", ")})`
  const mintermNotation = dontCares.length > 0 ? `${mPart} + Σd(${dontCares.join(", ")})` : mPart
  const hazards = detectStatic1Hazards(ones, sopGroups, varCount)

  return {
    varCount,
    variables: varNamesFor(varCount),
    cells: normalized,
    ones,
    zeros,
    dontCares,
    sopGroups,
    posGroups,
    sopExpression,
    posExpression,
    mintermNotation,
    hazards
  }
}

export function resizeTruthTable(cells: readonly LogicCell[], fromVars: VarCount, toVars: VarCount): LogicCell[] {
  const nextSize = 1 << toVars
  if (fromVars === toVars) return cells.slice(0, nextSize)
  const next: LogicCell[] = Array.from({ length: nextSize }, () => 0)
  for (let i = 0; i < nextSize; i += 1) {
    if (toVars > fromVars) {
      // 新增低位变量默认不影响原函数值
      const shift = toVars - fromVars
      next[i] = cells[i >> shift] ?? 0
    } else {
      next[i] = cells[i] ?? 0
    }
  }
  return next
}

export function nextCellValue(v: LogicCell): LogicCell {
  if (v === 0) return 1
  if (v === 1) return "X"
  return 0
}

/**
 * 为存在静态 1 冒险的 SOP 化简结果补入共识冗余项（Consensus Term），消除毛刺风险。
 * 返回新的 LogicAnalysis（`sopGroups` 附带冗余项、`hazards` 清空）。
 */
export function withHazardRedundancy(analysis: LogicAnalysis): LogicAnalysis {
  if (analysis.hazards.length === 0) return analysis
  const extraGroups: ImplicantGroup[] = []
  const existingAscii = new Set(analysis.sopGroups.map((g) => g.ascii))
  const vars = analysis.variables
  const onesSet = new Set(analysis.ones)

  for (const hazard of analysis.hazards) {
    if (existingAscii.has(hazard.consensusTerm)) continue
    existingAscii.add(hazard.consensusTerm)
    // 解析共识项的文字与 pattern
    const p1 = toBinaryPattern(hazard.m1, analysis.varCount)
    const p2 = toBinaryPattern(hazard.m2, analysis.varCount)
    let pattern = ""
    const literals: { variable: string; negated: boolean }[] = []
    for (let i = 0; i < analysis.varCount; i += 1) {
      if (p1[i] !== p2[i]) {
        pattern += "-"
      } else {
        pattern += p1[i]
        literals.push({ variable: vars[i], negated: p1[i] === "0" })
      }
    }
    const minterms = [hazard.m1, hazard.m2].sort((a, b) => a - b)
    extraGroups.push({
      id: `sop-hazard-${pattern}`,
      pattern,
      minterms,
      essentialTargets: minterms.filter((m) => onesSet.has(m)),
      ascii: hazard.consensusTerm,
      literals,
      kmapSlices: computeKMapSlices(pattern, analysis.varCount),
      colorIndex: analysis.sopGroups.length + extraGroups.length
    })
  }

  const mergedGroups = [...analysis.sopGroups, ...extraGroups]
  return {
    ...analysis,
    sopGroups: mergedGroups,
    sopExpression: mergedGroups.map((g) => g.ascii).join(" + "),
    hazards: detectStatic1Hazards(analysis.ones, mergedGroups, analysis.varCount)
  }
}
