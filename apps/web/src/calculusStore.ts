import { create } from "zustand"

import { hasExplicitHigherMathIntent } from "@draw/agent-core"
import { routeHigherMathPrompt, type HigherMathRouteAction } from "@draw/geometry-kernel"

export interface CalculusLiveSnapshot {
  activeModule: string
  expression1d: string
  domain1d: [number, number]
  tangentX0: number
  taylorExpr: string
  taylorCenter: number
  taylorOrder: number
  odeRhs: string
  surfaceExpr: string
  objectiveExpr: string
  constraintExpr: string
  summaryText: string
}

export interface CalculusStoreState {
  pendingRoute: HigherMathRouteAction | null
  sourcePrompt: string | null
  revision: number
  liveSnapshot: CalculusLiveSnapshot | null
  agentNotice: { summary: string; at: number } | null
  syncHigherMathRoute: (route: HigherMathRouteAction, sourcePrompt?: string, agentSummary?: string) => void
  syncFromAgentPrompt: (prompt: string) => boolean
  updateLiveSnapshot: (snapshot: CalculusLiveSnapshot) => void
  clearAgentNotice: () => void
  clearSyncedRoute: () => void
}

export const useCalculusStore = create<CalculusStoreState>((set) => ({
  pendingRoute: null,
  sourcePrompt: null,
  revision: 0,
  liveSnapshot: null,
  agentNotice: null,
  syncHigherMathRoute: (route, sourcePrompt, agentSummary) =>
    set((state) => ({
      pendingRoute: route,
      sourcePrompt: sourcePrompt ?? null,
      revision: state.revision + 1,
      agentNotice: agentSummary ? { summary: agentSummary, at: Date.now() } : state.agentNotice
    })),
  syncFromAgentPrompt: (prompt) => {
    if (!hasExplicitHigherMathIntent(prompt)) return false
    const route = routeHigherMathPrompt(prompt)
    if (!route) return false
    set((state) => ({
      pendingRoute: route,
      sourcePrompt: prompt.trim(),
      revision: state.revision + 1
    }))
    return true
  },
  updateLiveSnapshot: (liveSnapshot) => set({ liveSnapshot }),
  clearAgentNotice: () => set({ agentNotice: null }),
  clearSyncedRoute: () =>
    set({
      pendingRoute: null,
      sourcePrompt: null
    })
}))
