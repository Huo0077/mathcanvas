import { create } from "zustand"

import { CIRCUIT_TEMPLATES, type CircuitGraph } from "./digital/circuitGraph"
import type { GateSymbolStandard } from "./digital/circuitSynthesizer"

export interface DigitalAgentNotice {
  summary: string
  at: number
}

export interface DigitalStoreState {
  graph: CircuitGraph
  history: CircuitGraph[]
  future: CircuitGraph[]
  symbolStandard: GateSymbolStandard
  activeTemplateId: string
  fitTrigger: number
  agentNotice: DigitalAgentNotice | null

  commitGraph: (
    next: CircuitGraph,
    options?: {
      fit?: boolean
      templateId?: string
      symbolStandard?: GateSymbolStandard
      agentSummary?: string
    }
  ) => void
  setGraphTransient: (updater: (prev: CircuitGraph) => CircuitGraph) => void
  pushHistorySnapshot: (before: CircuitGraph) => void
  undo: () => void
  redo: () => void
  setSymbolStandard: (standard: GateSymbolStandard) => void
  triggerFit: () => void
  clearAgentNotice: () => void
  resetToDefault: () => void
}

const DEFAULT_TEMPLATE = CIRCUIT_TEMPLATES[0]

export const useDigitalStore = create<DigitalStoreState>((set) => ({
  graph: DEFAULT_TEMPLATE.build(),
  history: [],
  future: [],
  symbolStandard: "ansi",
  activeTemplateId: DEFAULT_TEMPLATE.id,
  fitTrigger: 1,
  agentNotice: null,

  commitGraph: (next, options) =>
    set((state) => ({
      graph: next,
      history: [...state.history.slice(-49), state.graph],
      future: [],
      symbolStandard: options?.symbolStandard ?? state.symbolStandard,
      activeTemplateId: options?.templateId ?? "",
      fitTrigger: options?.fit ? state.fitTrigger + 1 : state.fitTrigger,
      agentNotice: options?.agentSummary
        ? { summary: options.agentSummary, at: Date.now() }
        : null
    })),

  setGraphTransient: (updater) =>
    set((state) => ({
      graph: updater(state.graph)
    })),

  pushHistorySnapshot: (before) =>
    set((state) => ({
      history: [...state.history.slice(-49), before],
      future: [],
      agentNotice: null
    })),

  undo: () =>
    set((state) => {
      if (state.history.length === 0) return state
      const previous = state.history[state.history.length - 1]
      return {
        graph: previous,
        history: state.history.slice(0, -1),
        future: [state.graph, ...state.future.slice(0, 49)],
        agentNotice: null
      }
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state
      const next = state.future[0]
      return {
        graph: next,
        history: [...state.history.slice(-49), state.graph],
        future: state.future.slice(1),
        agentNotice: null
      }
    }),

  setSymbolStandard: (symbolStandard) => set({ symbolStandard }),

  triggerFit: () => set((state) => ({ fitTrigger: state.fitTrigger + 1 })),

  clearAgentNotice: () => set({ agentNotice: null }),

  resetToDefault: () =>
    set({
      graph: DEFAULT_TEMPLATE.build(),
      history: [],
      future: [],
      symbolStandard: "ansi",
      activeTemplateId: DEFAULT_TEMPLATE.id,
      fitTrigger: 1,
      agentNotice: null
    })
}))
