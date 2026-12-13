import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { BEFORE_CANVAS_CAPTURE_EVENT } from "../../webglCaptureEvent"
import { exportStageCanvasPng } from "./calculusUxHelpers"
import { usePdeSimulation } from "./usePdeSimulation"

describe("Block 5: PDE worker lazy lifecycle & WebGL capture hook", () => {
  const originalWorker = globalThis.Worker

  afterEach(() => {
    globalThis.Worker = originalWorker
    vi.restoreAllMocks()
  })

  it("does not spawn pde.worker while inactive, spawns when active, and terminates on deactivate", () => {
    const terminated = vi.fn()
    const created = vi.fn()
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null
      constructor() {
        created()
      }
      postMessage() {}
      terminate() {
        terminated()
      }
    }
    globalThis.Worker = MockWorker as unknown as typeof Worker

    const bounds = { xMin: -2, xMax: 2, yMin: -2, yMax: 2 }
    const { rerender, unmount } = renderHook(
      ({ active, kind }: { active: boolean; kind: "heat2d" | "wave2d" | "poisson2d" }) =>
        usePdeSimulation({
          active,
          kind,
          initialExpr: "exp(-(x^2+y^2))",
          boundaryExpr: "0",
          boundary: "dirichlet",
          param: 0.35,
          bounds
        }),
      { initialProps: { active: false, kind: "heat2d" as "heat2d" | "wave2d" | "poisson2d" } }
    )

    expect(created).not.toHaveBeenCalled()

    rerender({ active: true, kind: "heat2d" })
    expect(created).toHaveBeenCalledTimes(1)
    expect(terminated).toHaveBeenCalledTimes(0)

    // Switching to steady-state Poisson terminates the time-stepping worker immediately.
    rerender({ active: true, kind: "poisson2d" })
    expect(terminated).toHaveBeenCalledTimes(1)

    rerender({ active: true, kind: "wave2d" })
    expect(created).toHaveBeenCalledTimes(2)

    rerender({ active: false, kind: "wave2d" })
    expect(terminated).toHaveBeenCalledTimes(2)

    unmount()
  })

  it("dispatches synchronous BEFORE_CANVAS_CAPTURE_EVENT before reading canvas pixels", () => {
    const stage = document.createElement("div")
    const canvas = document.createElement("canvas")
    canvas.width = 100
    canvas.height = 80
    const order: string[] = []
    canvas.toDataURL = vi.fn(() => {
      order.push("toDataURL")
      return "data:image/png;base64,iVBORw0KGgo="
    })
    stage.appendChild(canvas)

    const onCapture = vi.fn(() => {
      order.push("before-capture")
    })
    globalThis.addEventListener(BEFORE_CANVAS_CAPTURE_EVENT, onCapture)
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
    try {
      const ok = exportStageCanvasPng(stage, "surface3d")
      expect(ok).toBe(true)
      expect(onCapture).toHaveBeenCalledTimes(1)
      expect(order).toEqual(["before-capture", "toDataURL"])
    } finally {
      clickSpy.mockRestore()
      globalThis.removeEventListener(BEFORE_CANVAS_CAPTURE_EVENT, onCapture)
    }
  })
})
