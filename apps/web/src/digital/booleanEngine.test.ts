import { describe, expect, it } from "vitest"

import {
  analyzeTruthTable,
  buildKMapLayout,
  mintermBits,
  parseBooleanExpression,
  type ImplicantGroup,
  type LogicCell,
  type VarCount
} from "./booleanEngine"

function evalSopGroups(groups: ImplicantGroup[], minterm: number, varCount: VarCount): 0 | 1 {
  if (groups.length === 0) return 0
  const bits = mintermBits(minterm, varCount)
  for (const g of groups) {
    if (g.literals.length === 0) return 1
    let ok = true
    for (let i = 0; i < varCount; i += 1) {
      const p = g.pattern[i]
      if (p === "1" && bits[i] !== 1) ok = false
      if (p === "0" && bits[i] !== 0) ok = false
    }
    if (ok) return 1
  }
  return 0
}

function evalPosGroups(groups: ImplicantGroup[], minterm: number, varCount: VarCount): 0 | 1 {
  if (groups.length === 0) return 1
  const bits = mintermBits(minterm, varCount)
  for (const g of groups) {
    if (g.literals.length === 0) return 0
    let clause = 0
    for (let i = 0; i < varCount; i += 1) {
      const p = g.pattern[i]
      if (p === "0" && bits[i] === 1) clause = 1
      if (p === "1" && bits[i] === 0) clause = 1
    }
    if (clause === 0) return 0
  }
  return 1
}

describe("booleanEngine", () => {
  it("parses implicit AND, prime NOT, prefix NOT, XOR, and minterm shorthand", () => {
    const r1 = parseBooleanExpression("Y = A'B + BC + AC", 3)
    expect(r1.ok).toBe(true)
    if (!r1.ok) return
    expect(r1.varCount).toBe(3)
    expect(r1.cells).toEqual([0, 0, 1, 1, 0, 1, 0, 1])

    const r2 = parseBooleanExpression("A ^ B ^ C", 3)
    expect(r2.ok).toBe(true)
    if (!r2.ok) return
    expect(r2.cells).toEqual([0, 1, 1, 0, 1, 0, 0, 1])

    const r3 = parseBooleanExpression("Σm(0, 2, 5, 7) + d(1, 3)", 3)
    expect(r3.ok).toBe(true)
    if (!r3.ok) return
    expect(r3.cells).toEqual([1, "X", 1, "X", 0, 1, 0, 1])
  })

  it("minimizes 4-variable wraparound K-map into exact minimal SOP and POS", () => {
    // 四个角 (0,2,8,10) = B'D' 和中间 4 格 (5,7,13,15) = BD
    const parsed = parseBooleanExpression("m(0, 2, 5, 7, 8, 10, 13, 15)", 4)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const analysis = analyzeTruthTable(parsed.cells, 4)

    expect(analysis.sopGroups).toHaveLength(2)
    expect(analysis.sopExpression).toContain("B'D'")
    expect(analysis.sopExpression).toContain("BD")

    // 四个角在 4x4 卡诺图里应拆成 4 块跨边开口切片
    const cornerGroup = analysis.sopGroups.find((g) => g.pattern === "-0-0")
    expect(cornerGroup?.kmapSlices).toHaveLength(4)

    // 验证 SOP 与 POS 在全部 16 种输入下与真值表完全等价
    for (let m = 0; m < 16; m += 1) {
      expect(evalSopGroups(analysis.sopGroups, m, 4)).toBe(parsed.cells[m])
      expect(evalPosGroups(analysis.posGroups, m, 4)).toBe(parsed.cells[m])
    }
  })

  it("uses don't-cares optimally and preserves exact equivalence on care minterms", () => {
    const parsed = parseBooleanExpression("m(0, 2, 4, 6, 8) + d(10, 11, 12, 13, 14, 15)", 4)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const analysis = analyzeTruthTable(parsed.cells, 4)

    // 全部偶数为 1 且 10..15 无关 → 最简化简就是 D'！
    expect(analysis.sopExpression).toBe("D'")
    expect(analysis.posExpression).toBe("D'")
    for (let m = 0; m < 16; m += 1) {
      if (parsed.cells[m] !== "X") {
        expect(evalSopGroups(analysis.sopGroups, m, 4)).toBe(parsed.cells[m])
        expect(evalPosGroups(analysis.posGroups, m, 4)).toBe(parsed.cells[m])
      }
    }
  })

  it("handles tautology (1), contradiction (0), and static-1 hazard detection", () => {
    const allZero = analyzeTruthTable([0, 0, 0, 0], 2)
    expect(allZero.sopExpression).toBe("0")
    expect(allZero.posExpression).toBe("0")

    const allOne = analyzeTruthTable([1, 1, 1, 1], 2)
    expect(allOne.sopExpression).toBe("1")
    expect(allOne.posExpression).toBe("1")

    // A'B + AC 在 B=1, C=1 且 A 跳变（m3=011 与 m7=111）处存在经典静态 1 冒险，冗余项为 BC
    const mux = parseBooleanExpression("A'B + AC", 3)
    expect(mux.ok).toBe(true)
    if (!mux.ok) return
    const hazardAnalysis = analyzeTruthTable(mux.cells, 3)
    expect(hazardAnalysis.hazards.some((h) => h.consensusTerm === "BC")).toBe(true)
  })

  it("builds valid Gray-code K-map layouts for 2, 3, and 4 variables", () => {
    expect(buildKMapLayout(2).grid).toEqual([
      [0, 1],
      [2, 3]
    ])
    expect(buildKMapLayout(3).colCodes).toEqual(["00", "01", "11", "10"])
    expect(buildKMapLayout(4).rowCodes).toEqual(["00", "01", "11", "10"])
  })

  it("satisfies truth table equivalence on tricky cyclic Petrick cases", () => {
    // 经典无必选质蕴含项的环状 3 变量函数：m(0, 1, 2, 5, 6, 7)
    const cells: LogicCell[] = [1, 1, 1, 0, 0, 1, 1, 1]
    const analysis = analyzeTruthTable(cells, 3)
    expect(analysis.sopGroups).toHaveLength(3)
    for (let m = 0; m < 8; m += 1) {
      expect(evalSopGroups(analysis.sopGroups, m, 3)).toBe(cells[m])
      expect(evalPosGroups(analysis.posGroups, m, 3)).toBe(cells[m])
    }
  })
})
