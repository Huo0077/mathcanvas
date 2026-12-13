import { createEmptyDocument } from "@draw/dsl"
import { createIdAllocator } from "@draw/scene-graph"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { StagedPlanEnvelope } from "./draftStore"
import type { WorkerLike } from "./geometryWorkerClient"
import {
  createWorkerCompileStrategy,
  isGeometryWorkerActiveForTests,
  resetGeometryWorkerForTests,
  setGeometryWorkerIdleTimeoutForTests
} from "./geometryWorkerHost"
import { obliquePrismSectionPlan } from "./representativeFixtures"
import { inlineWorker } from "./testing/inlineWorker"
import { handleGeometryRequest } from "./workerRuntime"

describe("geometryWorkerHost idle reclamation", () => {
  afterEach(() => {
    vi.useRealTimers()
    resetGeometryWorkerForTests()
  })

  it("terminates an idle geometry worker after timeout and respawns seamlessly on next compile", async () => {
    vi.useFakeTimers()
    setGeometryWorkerIdleTimeoutForTests(500)

    let spawned = 0
    let terminated = 0
    const factory = (): WorkerLike => {
      spawned += 1
      const base = inlineWorker((request) => handleGeometryRequest(request as never))
      return {
        ...base,
        terminate: () => {
          terminated += 1
          base.terminate()
        }
      }
    }

    const doc = createEmptyDocument("geometry3d")
    const strategy = createWorkerCompileStrategy("run-idle-1", factory)

    const first = await strategy({
      plan: obliquePrismSectionPlan() as StagedPlanEnvelope,
      document: doc,
      conversationId: "conv-1",
      draftVersion: 1,
      allocator: createIdAllocator([]),
      capabilityRevision: "test"
    })
    expect(first.ok).toBe(true)
    expect(spawned).toBe(1)
    expect(terminated).toBe(0)
    expect(isGeometryWorkerActiveForTests()).toBe(true)

    await vi.advanceTimersByTimeAsync(600)
    expect(terminated).toBe(1)
    expect(isGeometryWorkerActiveForTests()).toBe(false)

    // Subsequent compile seamlessly respawns a fresh worker.
    const second = await strategy({
      plan: obliquePrismSectionPlan() as StagedPlanEnvelope,
      document: doc,
      conversationId: "conv-1",
      draftVersion: 2,
      allocator: createIdAllocator([]),
      capabilityRevision: "test"
    })
    expect(second.ok).toBe(true)
    expect(spawned).toBe(2)
    expect(isGeometryWorkerActiveForTests()).toBe(true)
  })
})
