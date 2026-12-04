import { describe, expect, it } from "vitest"

import {
  analyzeCircuitGraph,
  autoTidyCircuitGraph,
  CIRCUIT_TEMPLATES,
  duplicateSelectedNodes,
  evaluateCircuitGraph,
  exportGraphSvg,
  getInputPinPos,
  getOutputPinPos,
  GRID_SNAP,
  routeOrthogonalWire,
  synthesizeMultiOutputGraph
} from "./circuitGraph"

describe("circuitGraph", () => {
  it("evaluates and reverse-analyzes the 3-input 2-output Full Adder accurately", () => {
    const fullAdder = CIRCUIT_TEMPLATES.find((t) => t.id === "full-adder")!.build()
    const analysis = analyzeCircuitGraph(fullAdder)

    expect(analysis.hasCycle).toBe(false)
    expect(analysis.inputLabels).toEqual(["A", "B", "Cin"])
    expect(analysis.outputs.map((o) => o.label)).toEqual(["S", "Cout"])
    expect(analysis.rowCount).toBe(8)

    const sumOut = analysis.outputAnalyses.find((o) => o.outputLabel === "S")!
    const carryOut = analysis.outputAnalyses.find((o) => o.outputLabel === "Cout")!

    // 全加器真值表：000->(0,0), 001->(1,0), 010->(1,0), 011->(0,1), 100->(1,0), 101->(0,1), 110->(0,1), 111->(1,1)
    expect(sumOut.column).toEqual([0, 1, 1, 0, 1, 0, 0, 1])
    expect(carryOut.column).toEqual([0, 0, 0, 1, 0, 1, 1, 1])
    expect(carryOut.sopDisplay).toContain("Cin")
  })

  it("synthesizes multi-output 2-to-4 Decoder and verifies all 4 outputs across all 4 topologies", () => {
    const expr = "Y0 = A'B'\nY1 = A'B\nY2 = AB'\nY3 = AB"
    for (const topo of ["and-or", "nand", "or-and", "nor"] as const) {
      const res = synthesizeMultiOutputGraph(expr, topo)
      expect(res.ok, topo).toBe(true)
      if (!res.ok) continue
      const analysis = analyzeCircuitGraph(res.graph)
      expect(analysis.outputs.map((o) => o.label)).toEqual(["Y0", "Y1", "Y2", "Y3"])
      expect(analysis.outputAnalyses[0].column).toEqual([1, 0, 0, 0])
      expect(analysis.outputAnalyses[1].column).toEqual([0, 1, 0, 0])
      expect(analysis.outputAnalyses[2].column).toEqual([0, 0, 1, 0])
      expect(analysis.outputAnalyses[3].column).toEqual([0, 0, 0, 1])
    }
  })

  it("detects combinational cycles gracefully without infinite recursion", () => {
    const cyclic = {
      nodes: [
        { id: "n1", kind: "NOT" as const, x: 100, y: 100, label: "NOT", inputCount: 1 },
        { id: "out", kind: "OUTPUT" as const, x: 240, y: 100, label: "Y", inputCount: 1 }
      ],
      edges: [
        { id: "e1", fromNodeId: "n1", toNodeId: "n1", toPinIndex: 0 },
        { id: "e2", fromNodeId: "n1", toNodeId: "out", toPinIndex: 0 }
      ]
    }
    const ev = evaluateCircuitGraph(cyclic)
    expect(ev.hasCycle).toBe(true)
  })

  it("exports standalone SVG in both ANSI and GB/IEC modes including XOR symbols", () => {
    const halfAdder = CIRCUIT_TEMPLATES.find((t) => t.id === "half-adder")!.build()
    const ev = evaluateCircuitGraph(halfAdder)

    const ansi = exportGraphSvg(halfAdder, "ansi", ev)
    expect(ansi).toContain("<svg xmlns=")
    expect(ansi).toContain("STIX Two Text")
    expect(ansi).not.toContain("var(--")

    const gb = exportGraphSvg(halfAdder, "gb", ev)
    expect(gb).toContain("=1")
    expect(gb).toContain("&amp;")
  })

  it("aligns every pin to the 8px grid so horizontal wires route dead-straight", () => {
    const fullAdder = CIRCUIT_TEMPLATES.find((t) => t.id === "full-adder")!.build()
    const nodeMap = new Map(fullAdder.nodes.map((n) => [n.id, n]))

    for (const node of fullAdder.nodes) {
      const outPin = getOutputPinPos(node)
      if (outPin) expect(outPin.y % GRID_SNAP).toBe(0)
      for (let i = 0; i < node.inputCount; i += 1) {
        expect(getInputPinPos(node, i).y % GRID_SNAP).toBe(0)
      }
    }

    // 全加器主路径 A→xor1.in0、xor1→xor2.in0、xor2→S、or1→Cout 全为 2 点笔直水平线
    for (const edgeId of ["e1", "e5", "e11", "e12"]) {
      const edge = fullAdder.edges.find((e) => e.id === edgeId)!
      const p1 = getOutputPinPos(nodeMap.get(edge.fromNodeId)!)!
      const p2 = getInputPinPos(nodeMap.get(edge.toNodeId)!, edge.toPinIndex)
      const pts = routeOrthogonalWire(p1, p2)
      expect(pts, `edge ${edgeId} should be straight`).toHaveLength(2)
      expect(pts[0].y).toBe(pts[1].y)
    }
  })

  it("auto-tidies scrambled circuits into clean left-to-right topological columns and duplicates subgraphs", () => {
    const fullAdder = CIRCUIT_TEMPLATES.find((t) => t.id === "full-adder")!.build()
    const scrambled = {
      ...fullAdder,
      nodes: fullAdder.nodes.map((n, idx) => ({ ...n, x: 400 - idx * 20, y: 200 }))
    }
    const tidied = autoTidyCircuitGraph(scrambled)
    const inputs = tidied.nodes.filter((n) => n.kind === "INPUT")
    const outputs = tidied.nodes.filter((n) => n.kind === "OUTPUT")
    const maxInputX = Math.max(...inputs.map((n) => n.x))
    const minOutputX = Math.min(...outputs.map((n) => n.x))
    expect(minOutputX).toBeGreaterThan(maxInputX)

    // 复制子图（含内部连线）
    let seq = 1
    const { graph: duped, newNodeIds } = duplicateSelectedNodes(fullAdder, ["in-a", "xor1"], {
      nextNodeId: () => `dn-${seq++}`,
      nextEdgeId: () => `de-${seq++}`
    })
    expect(newNodeIds).toHaveLength(2)
    expect(duped.nodes.length).toBe(fullAdder.nodes.length + 2)
    // in-a → xor1 的内部连线被一并复制
    expect(duped.edges.length).toBe(fullAdder.edges.length + 1)
  })
})
