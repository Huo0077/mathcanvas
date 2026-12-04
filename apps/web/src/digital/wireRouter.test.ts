import { describe, expect, it } from "vitest"

import { autoTidyCircuitGraph, CIRCUIT_TEMPLATES, type CircuitGraph } from "./circuitGraph"
import {
  buildNodeObstacles,
  routeAllCircuitEdges,
  segmentIntersectsRect,
  segmentsCollinearlyOverlap
} from "./wireRouter"

function assertCleanRouting(graph: CircuitGraph, label: string) {
  const routes = routeAllCircuitEdges(graph)
  const exactBoxes = buildNodeObstacles(graph.nodes, 0)
  const segList: { edgeId: string; fromNodeId: string; a: { x: number; y: number }; b: { x: number; y: number } }[] = []

  for (const edge of graph.edges) {
    const pts = routes.get(edge.id)
    expect(pts, `${label} edge ${edge.id} missing route`).toBeDefined()
    if (!pts) continue
    expect(pts.length).toBeGreaterThanOrEqual(2)

    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i]
      const b = pts[i + 1]
      const isOrtho = Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6
      expect(isOrtho, `${label} edge ${edge.id} seg ${i} must be strictly orthogonal`).toBe(true)

      for (const box of exactBoxes) {
        expect(
          segmentIntersectsRect(a, b, box),
          `${label} edge ${edge.id} seg (${a.x},${a.y})->(${b.x},${b.y}) overlaps node ${box.nodeId}`
        ).toBe(false)
      }
      segList.push({ edgeId: edge.id, fromNodeId: edge.fromNodeId, a, b })
    }
  }

  // 严格断言：不同信号网络（fromNodeId 不同）的任意两根导线之间 0 处共线叠线！
  for (let i = 0; i < segList.length; i += 1) {
    for (let j = i + 1; j < segList.length; j += 1) {
      if (segList[i].fromNodeId === segList[j].fromNodeId) continue
      expect(
        segmentsCollinearlyOverlap(segList[i].a, segList[i].b, segList[j].a, segList[j].b),
        `${label}: different-net wires ${segList[i].edgeId}(${segList[i].fromNodeId}) and ${segList[j].edgeId}(${segList[j].fromNodeId}) stacked collinearly at (${segList[i].a.x},${segList[i].a.y})->(${segList[i].b.x},${segList[i].b.y}) vs (${segList[j].a.x},${segList[j].a.y})->(${segList[j].b.x},${segList[j].b.y})`
      ).toBe(false)
    }
  }
}

describe("wireRouter (8px multi-net obstacle-aware A*)", () => {
  it("routes all 6 built-in templates with ZERO gate overlaps and ZERO different-net wire stacking", () => {
    for (const tpl of CIRCUIT_TEMPLATES) {
      const g = tpl.build()
      assertCleanRouting(g, tpl.id)
      assertCleanRouting(autoTidyCircuitGraph(g), `${tpl.id}-tidied`)
    }
  })

  it("separates multiple parallel wires from different nets crossing the same narrow corridor", () => {
    const crossed: CircuitGraph = {
      nodes: [
        { id: "a", kind: "INPUT", x: 32, y: 48, label: "A", inputCount: 0, value: 1 },
        { id: "b", kind: "INPUT", x: 32, y: 112, label: "B", inputCount: 0, value: 0 },
        { id: "c", kind: "INPUT", x: 32, y: 176, label: "C", inputCount: 0, value: 1 },
        { id: "y1", kind: "OUTPUT", x: 320, y: 176, label: "Y1", inputCount: 1 },
        { id: "y2", kind: "OUTPUT", x: 320, y: 112, label: "Y2", inputCount: 1 },
        { id: "y3", kind: "OUTPUT", x: 320, y: 48, label: "Y3", inputCount: 1 }
      ],
      edges: [
        { id: "e1", fromNodeId: "a", toNodeId: "y1", toPinIndex: 0 },
        { id: "e2", fromNodeId: "b", toNodeId: "y2", toPinIndex: 0 },
        { id: "e3", fromNodeId: "c", toNodeId: "y3", toPinIndex: 0 }
      ]
    }
    assertCleanRouting(crossed, "crossed-3-nets")
  })

  it("cleanly detours around a gate placed directly in the middle of a wire", () => {
    const blocked: CircuitGraph = {
      nodes: [
        { id: "in-a", kind: "INPUT", x: 32, y: 96, label: "A", inputCount: 0, value: 1 },
        { id: "blocker", kind: "AND", x: 176, y: 88, label: "AND", inputCount: 2 },
        { id: "out-y", kind: "OUTPUT", x: 336, y: 96, label: "Y", inputCount: 1 }
      ],
      edges: [{ id: "e-detour", fromNodeId: "in-a", toNodeId: "out-y", toPinIndex: 0 }]
    }

    assertCleanRouting(blocked, "blocked-detour")
    const pts = routeAllCircuitEdges(blocked).get("e-detour")!
    expect(pts.length).toBeGreaterThan(2)
  })

  it("keeps unobstructed aligned wires as a single 2-point straight line", () => {
    const clear: CircuitGraph = {
      nodes: [
        { id: "in-a", kind: "INPUT", x: 32, y: 96, label: "A", inputCount: 0, value: 1 },
        { id: "out-y", kind: "OUTPUT", x: 240, y: 96, label: "Y", inputCount: 1 }
      ],
      edges: [{ id: "e-straight", fromNodeId: "in-a", toNodeId: "out-y", toPinIndex: 0 }]
    }

    assertCleanRouting(clear, "clear-straight")
    const pts = routeAllCircuitEdges(clear).get("e-straight")!
    expect(pts).toHaveLength(2)
    expect(pts[0].y).toBe(pts[1].y)
  })
})
