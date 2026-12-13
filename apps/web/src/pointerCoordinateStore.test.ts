import { describe, expect, it, vi } from "vitest"

import {
  getPointerCoordinateSnapshot,
  setPointerCoordinate,
  subscribePointerCoordinate
} from "./pointerCoordinateStore"

describe("pointerCoordinateStore", () => {
  it("notifies subscribers on visible coordinate changes and deduplicates sub-0.01 jitter", () => {
    setPointerCoordinate(null)
    const listener = vi.fn()
    const unsubscribe = subscribePointerCoordinate(listener)
    try {
      setPointerCoordinate(null)
      expect(listener).not.toHaveBeenCalled()

      setPointerCoordinate({ x: 1.234, y: -2.501 })
      expect(listener).toHaveBeenCalledTimes(1)
      expect(getPointerCoordinateSnapshot()).toEqual({ x: 1.234, y: -2.501 })

      // Same 2-decimal display text should not trigger redundant status bar renders.
      setPointerCoordinate({ x: 1.231, y: -2.504 })
      expect(listener).toHaveBeenCalledTimes(1)

      setPointerCoordinate({ x: 1.25, y: -2.504 })
      expect(listener).toHaveBeenCalledTimes(2)

      setPointerCoordinate(null)
      expect(listener).toHaveBeenCalledTimes(3)
      expect(getPointerCoordinateSnapshot()).toBeNull()
    } finally {
      unsubscribe()
      setPointerCoordinate(null)
    }
  })
})
