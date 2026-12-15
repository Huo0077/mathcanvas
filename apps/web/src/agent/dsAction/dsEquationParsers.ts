/**
 * DS 动作输入解析与代数方程提取纯函数：安全解析数值、点列表、圆/圆锥曲线/直线方程以及根式表达式。
 */
export function asString(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null
}

export function asFiniteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v
  return typeof v === "string" ? parseScalarExpr(v) : null
}

export function asPositiveNumber(v: unknown): number | null {
  const n = asFiniteNumber(v)
  return n !== null && n > 0 ? n : null
}

export function asStringList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  const out: string[] = []
  for (const item of v) {
    const s = asString(item)
    if (!s) return null
    out.push(s)
  }
  return out
}

export function parseScalarExpr(raw: string): number | null {
  let s = raw.trim().replaceAll(/\$/g, "").replaceAll(/−/g, "-").replaceAll(/\\cdot|·|×/g, "*").replaceAll(/\s+/g, "")
  if (!s) return null
  s = s.replaceAll(/\\left|\\right/g, "").replaceAll(/\\pi|π/gi, "pi").replaceAll(/²/g, "^2").replaceAll(/³/g, "^3")
  for (let i = 0; i < 4 && /\\frac\{/.test(s); i++) {
    s = s.replaceAll(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "(($1)/($2))")
  }
  s = s.replaceAll(/\\sqrt\{([^{}]+)\}/g, "sqrt($1)").replaceAll(/√\(([^)]+)\)/g, "sqrt($1)").replaceAll(/√(\d+(?:\.\d+)?)/g, "sqrt($1)")
  let pos = 0
  const peek = () => s[pos] ?? ""
  const parseExpr = (): number | null => {
    let left = parseTerm()
    if (left === null) return null
    while (peek() === "+" || peek() === "-") {
      const op = s[pos++]!
      const right = parseTerm()
      if (right === null) return null
      left = op === "+" ? left + right : left - right
    }
    return left
  }
  const parseTerm = (): number | null => {
    let left = parsePower()
    if (left === null) return null
    while (true) {
      if (peek() === "*" || peek() === "/") {
        const op = s[pos++]!
        const right = parsePower()
        if (right === null) return null
        if (op === "/") {
          if (Math.abs(right) <= 1e-12) return null
          left /= right
        } else {
          left *= right
        }
      } else if (peek() === "(" || s.startsWith("sqrt(", pos) || s.startsWith("pi", pos)) {
        const right = parsePower()
        if (right === null) return null
        left *= right
      } else {
        break
      }
    }
    return left
  }
  const parsePower = (): number | null => {
    let base = parseFactor()
    if (base === null) return null
    if (peek() === "^") {
      pos++
      const exp = parsePower()
      if (exp === null) return null
      base = Math.pow(base, exp)
      if (!Number.isFinite(base)) return null
    }
    return base
  }
  const parseFactor = (): number | null => {
    if (peek() === "+") { pos++; return parseFactor() }
    if (peek() === "-") { pos++; const v = parsePower(); return v === null ? null : -v }
    if (s.startsWith("pi", pos)) {
      pos += 2
      return Math.PI
    }
    if (s.startsWith("sqrt(", pos)) {
      pos += 5
      const inner = parseExpr()
      if (inner === null || peek() !== ")" || inner < 0) return null
      pos++
      return Math.sqrt(inner)
    }
    if (peek() === "(") {
      pos++
      const inner = parseExpr()
      if (inner === null || peek() !== ")") return null
      pos++
      return inner
    }
    const m = /^\d+(?:\.\d+)?/.exec(s.slice(pos))
    if (!m) return null
    pos += m[0].length
    const v = Number(m[0])
    return Number.isFinite(v) ? v : null
  }
  const out = parseExpr()
  return out !== null && pos === s.length && Number.isFinite(out) ? out : null
}

export function splitTopLevelSum(expr: string): string[] | null {
  const s = expr.replaceAll(/\s+/g, "").replaceAll(/−/g, "-")
  if (!s) return null
  const terms: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!
    if (ch === "(") depth++
    else if (ch === ")") depth--
    else if (depth === 0 && (ch === "+" || ch === "-") && i > start) {
      terms.push(s.slice(start, i))
      start = i
    }
  }
  terms.push(s.slice(start))
  return depth === 0 ? terms : null
}

export function parseLinearEquation(raw: string): { a: number; b: number; c: number } | null {
  let cleaned = raw.trim().replaceAll(/\$/g, "").replaceAll(/\s+/g, "").replaceAll(/−/g, "-")
  cleaned = cleaned.replaceAll(/\\left|\\right/g, "")
  for (let i = 0; i < 4 && /\\frac\{/.test(cleaned); i++) {
    cleaned = cleaned.replaceAll(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "(($1)/($2))")
  }
  cleaned = cleaned
    .replaceAll(/\\sqrt\{([^{}]+)\}/g, "sqrt($1)")
    .replaceAll(/√\(([^)]+)\)/g, "sqrt($1)")
    .replaceAll(/√(\d+(?:\.\d+)?)/g, "sqrt($1)")
  const eqParts = cleaned.split("=")
  if (eqParts.length !== 2 || !eqParts[0] || !eqParts[1]) return null

  type Affine = { ax: number; ay: number; c: number }
  const parseAffine = (expr: string): Affine | null => {
    let pos = 0
    const peek = () => expr[pos] ?? ""
    const isZeroVar = (v: Affine) => Math.abs(v.ax) <= 1e-12 && Math.abs(v.ay) <= 1e-12

    const parseAdd = (): Affine | null => {
      let left = parseMul()
      if (!left) return null
      while (peek() === "+" || peek() === "-") {
        const op = expr[pos++]!
        const right = parseMul()
        if (!right) return null
        left = op === "+"
          ? { ax: left.ax + right.ax, ay: left.ay + right.ay, c: left.c + right.c }
          : { ax: left.ax - right.ax, ay: left.ay - right.ay, c: left.c - right.c }
      }
      return left
    }

    const canImplicitMul = () => {
      const ch = peek()
      return ch === "(" || ch === "x" || ch === "y" || expr.startsWith("sqrt(", pos)
    }

    const parseMul = (): Affine | null => {
      let left = parseUnary()
      if (!left) return null
      while (true) {
        if (peek() === "*" || peek() === "/") {
          const op = expr[pos++]!
          const right = parseUnary()
          if (!right) return null
          if (op === "/") {
            if (!isZeroVar(right) || Math.abs(right.c) <= 1e-12) return null
            left = { ax: left.ax / right.c, ay: left.ay / right.c, c: left.c / right.c }
          } else {
            if (isZeroVar(left)) {
              left = { ax: left.c * right.ax, ay: left.c * right.ay, c: left.c * right.c }
            } else if (isZeroVar(right)) {
              left = { ax: left.ax * right.c, ay: left.ay * right.c, c: left.c * right.c }
            } else {
              return null
            }
          }
        } else if (canImplicitMul()) {
          const right = parseUnary()
          if (!right) return null
          if (isZeroVar(left)) {
            left = { ax: left.c * right.ax, ay: left.c * right.ay, c: left.c * right.c }
          } else if (isZeroVar(right)) {
            left = { ax: left.ax * right.c, ay: left.ay * right.c, c: left.c * right.c }
          } else {
            return null
          }
        } else {
          break
        }
      }
      return left
    }

    const parseUnary = (): Affine | null => {
      if (peek() === "+") { pos++; return parseUnary() }
      if (peek() === "-") {
        pos++
        const inner = parseUnary()
        return inner ? { ax: -inner.ax, ay: -inner.ay, c: -inner.c } : null
      }
      if (peek() === "x") { pos++; return { ax: 1, ay: 0, c: 0 } }
      if (peek() === "y") { pos++; return { ax: 0, ay: 1, c: 0 } }
      if (expr.startsWith("sqrt(", pos)) {
        pos += 5
        const inner = parseAdd()
        if (!inner || peek() !== ")" || !isZeroVar(inner) || inner.c < 0) return null
        pos++
        return { ax: 0, ay: 0, c: Math.sqrt(inner.c) }
      }
      if (peek() === "(") {
        pos++
        const inner = parseAdd()
        if (!inner || peek() !== ")") return null
        pos++
        return inner
      }
      const m = /^\d+(?:\.\d+)?/.exec(expr.slice(pos))
      if (!m) return null
      pos += m[0].length
      const v = Number(m[0])
      return Number.isFinite(v) ? { ax: 0, ay: 0, c: v } : null
    }

    const out = parseAdd()
    return out && pos === expr.length && [out.ax, out.ay, out.c].every(Number.isFinite) ? out : null
  }

  const lhs = parseAffine(eqParts[0]!)
  const rhs = parseAffine(eqParts[1]!)
  if (!lhs || !rhs) return null
  const a = lhs.ax - rhs.ax
  const b = lhs.ay - rhs.ay
  const c = lhs.c - rhs.c
  return Math.abs(a) <= 1e-12 && Math.abs(b) <= 1e-12 ? null : { a, b, c }
}

export type ParsedConicEquation =
  | { conicType: "circle"; cx: number; cy: number; radius: number }
  | { conicType: "ellipse" | "hyperbola"; cx: number; cy: number; radiusX: number; radiusY: number; axis: "x" | "y" }
  | { conicType: "parabola"; vx: number; vy: number; focalParameter: number; axis: "x" | "y" }

export function parseConicEquation(raw: string): ParsedConicEquation | null {
  let cleaned = raw
    .trim()
    .replaceAll(/\$/g, "")
    .replaceAll(/\\left|\\right/g, "")
    .replaceAll(/\\cdot|·|×/g, "*")
    .replaceAll(/\s+/g, "")
    .replaceAll(/²/g, "^2")
    .replaceAll(/−/g, "-")
  for (let i = 0; i < 4 && /\\frac\{/.test(cleaned); i++) {
    cleaned = cleaned.replaceAll(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)")
  }
  // Unwrap redundant parens around squared variable monomials created by `\frac{x^2}{4}` -> `(x^2)/(4)`
  cleaned = cleaned
    .replaceAll(/\(([xy]\^2)\)/g, "$1")
    .replaceAll(/\((\([xy][+-][^()]+\)\^2)\)/g, "$1")
    .replaceAll(/\/\((\d+(?:\.\d+)?)\)/g, "/$1")
  const eqParts = cleaned.split("=")
  if (eqParts.length !== 2 || !eqParts[0] || !eqParts[1]) return null
  const [lhsRaw, rhsRaw] = [eqParts[0]!, eqParts[1]!]

  const matchParabola = (left: string, right: string): ParsedConicEquation | null => {
    const mY = /^(?:\(y([+-][^)]+)\)|y)\^2$/.exec(left)
    const mX = /^(?:\(x([+-][^)]+)\)|x)\^2$/.exec(left)
    if (mY) {
      const vy = mY[1] ? -(parseScalarExpr(mY[1]) ?? Number.NaN) : 0
      const mRhs = /^(.+?)\*?(?:\(x([+-][^)]+)\)|x)$/.exec(right) ?? (/^x$/.test(right) ? ["x", "1", ""] : null)
      if (mRhs && Number.isFinite(vy)) {
        const k = parseScalarExpr(mRhs[1]!.replace(/\*$/, "") || "1")
        const vx = mRhs[2] ? -(parseScalarExpr(mRhs[2]) ?? Number.NaN) : 0
        if (k !== null && Math.abs(k) > 1e-12 && Number.isFinite(vx)) {
          return { conicType: "parabola", vx, vy, focalParameter: k / 2, axis: "x" }
        }
      }
    }
    if (mX) {
      const vx = mX[1] ? -(parseScalarExpr(mX[1]) ?? Number.NaN) : 0
      const mRhs = /^(.+?)\*?(?:\(y([+-][^)]+)\)|y)$/.exec(right) ?? (/^y$/.test(right) ? ["y", "1", ""] : null)
      if (mRhs && Number.isFinite(vx)) {
        const k = parseScalarExpr(mRhs[1]!.replace(/\*$/, "") || "1")
        const vy = mRhs[2] ? -(parseScalarExpr(mRhs[2]) ?? Number.NaN) : 0
        if (k !== null && Math.abs(k) > 1e-12 && Number.isFinite(vy)) {
          return { conicType: "parabola", vx, vy, focalParameter: k / 2, axis: "y" }
        }
      }
    }
    return null
  }
  const directParabola = matchParabola(lhsRaw, rhsRaw) ?? matchParabola(rhsRaw, lhsRaw)
  if (directParabola) return directParabola

  const parseQuadSide = (side: string, sign: number) => {
    const terms = splitTopLevelSum(side)
    if (!terms) return null
    let ax = 0, ay = 0, dx = 0, dy = 0, c = 0
    let shiftCx: number | null = null
    let shiftCy: number | null = null
    for (const term of terms) {
      const mSqShift = /^([+-]?[^()]*?)\*?\(([xy])([+-][^)]+)\)\^2(?:\/(.+))?$/.exec(term)
      if (mSqShift) {
        const pre = mSqShift[1] ?? ""
        const sym = mSqShift[2]!
        const off = parseScalarExpr(mSqShift[3]!)
        const denom = mSqShift[4] ? parseScalarExpr(mSqShift[4]) : 1
        const num = pre === "" || pre === "+" ? 1 : pre === "-" ? -1 : parseScalarExpr(pre)
        if (off === null || denom === null || num === null || Math.abs(denom) <= 1e-12) return null
        const k = sign * num / denom
        if (sym === "x") { ax += k; shiftCx = -off } else { ay += k; shiftCy = -off }
        continue
      }
      const mSq = /^([+-]?.*?)\*?([xy])\^2(?:\/(.+))?$/.exec(term)
      if (mSq) {
        const pre = mSq[1] ?? ""
        const sym = mSq[2]!
        const denom = mSq[3] ? parseScalarExpr(mSq[3]) : 1
        const num = pre === "" || pre === "+" ? 1 : pre === "-" ? -1 : parseScalarExpr(pre)
        if (denom === null || num === null || Math.abs(denom) <= 1e-12) return null
        const k = sign * num / denom
        if (sym === "x") ax += k
        else ay += k
        continue
      }
      const mLin = /^([+-]?.*?)\*?([xy])(?:\/([^xy]+))?$/.exec(term)
      if (mLin) {
        const pre = mLin[1] ?? ""
        const sym = mLin[2]!
        const denom = mLin[3] ? parseScalarExpr(mLin[3]) : 1
        const num = pre === "" || pre === "+" ? 1 : pre === "-" ? -1 : parseScalarExpr(pre)
        if (denom === null || num === null || Math.abs(denom) <= 1e-12) return null
        const k = sign * num / denom
        if (sym === "x") dx += k
        else dy += k
        continue
      }
      const val = parseScalarExpr(term)
      if (val === null) return null
      c += sign * val
    }
    return { ax, ay, dx, dy, c, shiftCx, shiftCy }
  }

  const lq = parseQuadSide(lhsRaw, 1)
  const rq = parseQuadSide(rhsRaw, -1)
  if (!lq || !rq) return null
  const ax = lq.ax + rq.ax
  const ay = lq.ay + rq.ay
  const dx = lq.dx + rq.dx
  const dy = lq.dy + rq.dy
  const c = lq.c + rq.c
  const cx = lq.shiftCx ?? rq.shiftCx ?? (Math.abs(ax) > 1e-12 ? -dx / (2 * ax) : 0)
  const cy = lq.shiftCy ?? rq.shiftCy ?? (Math.abs(ay) > 1e-12 ? -dy / (2 * ay) : 0)
  const rhs =
    lq.shiftCx !== null || lq.shiftCy !== null || rq.shiftCx !== null || rq.shiftCy !== null
      ? -c
      : ax * cx * cx + ay * cy * cy - c

  if (Math.abs(ax - ay) <= 1e-9 && ax > 1e-12 && rhs > 0) {
    return { conicType: "circle", cx, cy, radius: Math.sqrt(rhs / ax) }
  }
  if (Math.abs(ax - ay) <= 1e-9 && ax < -1e-12 && rhs < 0) {
    return { conicType: "circle", cx, cy, radius: Math.sqrt(rhs / ax) }
  }
  if (Math.abs(ax) > 1e-12 && Math.abs(ay) > 1e-12) {
    const sx = ax / rhs
    const sy = ay / rhs
    if (sx > 0 && sy > 0) {
      return { conicType: "ellipse", cx, cy, radiusX: Math.sqrt(1 / sx), radiusY: Math.sqrt(1 / sy), axis: "x" }
    }
    if (sx > 0 && sy < 0) {
      return { conicType: "hyperbola", cx, cy, radiusX: Math.sqrt(1 / sx), radiusY: Math.sqrt(-1 / sy), axis: "x" }
    }
    if (sx < 0 && sy > 0) {
      return { conicType: "hyperbola", cx, cy, radiusX: Math.sqrt(-1 / sx), radiusY: Math.sqrt(1 / sy), axis: "y" }
    }
  }
  if (Math.abs(ax) > 1e-12 && Math.abs(ay) <= 1e-12 && Math.abs(dy) > 1e-12) {
    const vx = lq.shiftCx ?? rq.shiftCx ?? -dx / (2 * ax)
    const remC = c - (lq.shiftCx !== null || rq.shiftCx !== null ? 0 : ax * vx * vx)
    const vy = -remC / dy
    const focalParameter = (-dy / ax) / 2
    if (Number.isFinite(vx) && Number.isFinite(vy) && Math.abs(focalParameter) > 1e-12) {
      return { conicType: "parabola", vx, vy, focalParameter, axis: "y" }
    }
  }
  if (Math.abs(ay) > 1e-12 && Math.abs(ax) <= 1e-12 && Math.abs(dx) > 1e-12) {
    const vy = lq.shiftCy ?? rq.shiftCy ?? -dy / (2 * ay)
    const remC = c - (lq.shiftCy !== null || rq.shiftCy !== null ? 0 : ay * vy * vy)
    const vx = -remC / dx
    const focalParameter = (-dx / ay) / 2
    if (Number.isFinite(vx) && Number.isFinite(vy) && Math.abs(focalParameter) > 1e-12) {
      return { conicType: "parabola", vx, vy, focalParameter, axis: "x" }
    }
  }
  return null
}
