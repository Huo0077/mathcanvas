import { describe, expect, it } from "vitest"

import { analyzeTruthTable, mintermBits, parseBooleanExpression, type VarCount } from "./booleanEngine"
import {
  evaluateCircuitSignals,
  exportCircuitSvg,
  synthesizeCircuit,
  type CircuitTopology
} from "./circuitSynthesizer"

const ALL_TOPOLOGIES: CircuitTopology[] = ["and-or", "nand", "or-and", "nor"]

function assertFullEquivalence(expr: string, varCount: VarCount) {
  const parsed = parseBooleanExpression(expr, varCount)
  expect(parsed.ok, `failed to parse ${expr}`).toBe(true)
  if (!parsed.ok) return
  const analysis = analyzeTruthTable(parsed.cells, varCount)

  for (const topo of ALL_TOPOLOGIES) {
    const schematic = synthesizeCircuit(analysis, topo)
    const size = 1 << varCount
    for (let m = 0; m < size; m += 1) {
      if (parsed.cells[m] === "X") continue
      const bits = mintermBits(m, varCount) as (0 | 1)[]
      const signals = evaluateCircuitSignals(schematic, bits)
      expect(signals.output, `${expr} [${topo}] at m=${m}`).toBe(parsed.cells[m])
    }
  }
}

describe("circuitSynthesizer", () => {
  it("synthesizes functionally identical circuits across AND-OR, NAND, OR-AND, and NOR", () => {
    // 含单文字项 + 多文字项的经典函数（最容易在 NAND/NOR 德摩根变换时出错！）
    assertFullEquivalence("A + BC", 3)
    assertFullEquivalence("A' + BC", 3)
    assertFullEquivalence("A'B + AC", 3)
    assertFullEquivalence("AB + BC + AC", 3)
    assertFullEquivalence("A ^ B ^ C", 3)
    assertFullEquivalence("m(0, 2, 5, 7, 8, 10, 13, 15)", 4)
    assertFullEquivalence("m(0, 2, 4, 6, 8) + d(10, 11, 12, 13, 14, 15)", 4)
    // 边界：单变量、单乘积项、常数 0/1
    assertFullEquivalence("A", 2)
    assertFullEquivalence("B'", 2)
    assertFullEquivalence("ABC", 3)
    assertFullEquivalence("0", 2)
    assertFullEquivalence("1", 2)
  })

  it("uses exclusively NAND gates in NAND mode and exclusively NOR gates in NOR mode", () => {
    const parsed = parseBooleanExpression("A'B + BC + A'C'", 3)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const analysis = analyzeTruthTable(parsed.cells, 3)

    const nand = synthesizeCircuit(analysis, "nand")
    expect(nand.gates.every((g) => g.kind === "NAND")).toBe(true)
    expect(nand.rails.filter((r) => r.inverter).every((r) => r.inverter?.kind === "NAND")).toBe(true)

    const nor = synthesizeCircuit(analysis, "nor")
    expect(nor.gates.every((g) => g.kind === "NOR")).toBe(true)
    expect(nor.rails.filter((r) => r.inverter).every((r) => r.inverter?.kind === "NOR")).toBe(true)
  })

  it("exports standalone SVG for both ANSI and GB/IEC standards without CSS variables", () => {
    const parsed = parseBooleanExpression("AB + BC + AC", 3)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const schematic = synthesizeCircuit(analyzeTruthTable(parsed.cells, 3), "and-or")

    const ansiSvg = exportCircuitSvg(schematic, "ansi")
    expect(ansiSvg).toContain("<svg xmlns=")
    expect(ansiSvg).toContain("STIX Two Text")
    expect(ansiSvg).not.toContain("var(--")

    const gbSvg = exportCircuitSvg(schematic, "gb")
    expect(gbSvg).toContain("&amp;")
    expect(gbSvg).toContain("≥1")
  })
})
