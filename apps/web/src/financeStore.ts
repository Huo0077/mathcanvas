import { create } from "zustand"

import {
  syncModelFromUnifiedStatement,
  type UnifiedStatementInput
} from "./finance/financeAdvancedEngine"
import {
  FINANCE_PRESETS,
  type CurrencyUnit,
  type FinanceAspectRatio,
  type FinanceChartKind,
  type FinanceModelState,
  type FinanceThemeId
} from "./finance/financeEngine"
import {
  defaultComboInput,
  defaultFormatConfig,
  defaultPeerScatterInput,
  defaultStackedInput,
  type FinanceAnnotation,
  type FinanceFormatConfig
} from "./finance/financeInstitutionalEngine"

export interface FinanceAgentNotice {
  summary: string
  at: number
  linkedCharts?: FinanceChartKind[]
}

export interface FinanceStoreState {
  model: FinanceModelState
  history: FinanceModelState[]
  future: FinanceModelState[]
  activePresetId: string
  agentNotice: FinanceAgentNotice | null

  commitModel: (
    next: FinanceModelState,
    options?: {
      presetId?: string
      agentSummary?: string
      linkedCharts?: FinanceChartKind[]
    }
  ) => void
  updateModel: (
    updater: (prev: FinanceModelState) => FinanceModelState,
    options?: {
      presetId?: string
      agentSummary?: string
      linkedCharts?: FinanceChartKind[]
    }
  ) => void
  setActiveChart: (chart: FinanceChartKind) => void
  setTheme: (theme: FinanceThemeId) => void
  setUnit: (unit: CurrencyUnit) => void
  setAspectRatio: (aspectRatio: FinanceAspectRatio) => void
  toggleActionTitle: () => void
  setActionTitle: (actionTitle: string) => void
  toggleUnifiedLink: () => void
  updateUnifiedStatement: (patch: Partial<UnifiedStatementInput>) => void
  updateFormatConfig: (patch: Partial<FinanceFormatConfig>) => void
  addAnnotation: (annotation: FinanceAnnotation) => void
  removeAnnotation: (id: string) => void
  loadSampleForActiveChart: () => void
  clearActiveChartData: () => void
  loadPreset: (presetId: string) => void
  undo: () => void
  redo: () => void
  clearAgentNotice: () => void
  resetToDefault: () => void
}

function buildInitialInstitutionalModel(): FinanceModelState {
  const base = FINANCE_PRESETS[0].build()
  return {
    ...base,
    activeChart: "combo",
    theme: "corporate",
    unit: "¥亿",
    title: "营业收入与毛利率走势（2022–2027E）",
    subtitle: "左轴：营业收入（亿元）｜ 右轴：毛利率（%），零点严格对齐",
    formatConfig: defaultFormatConfig(),
    combo: defaultComboInput(),
    stacked: defaultStackedInput(),
    scatter: defaultPeerScatterInput()
  }
}

function fallbackUnifiedFromModel(model: FinanceModelState): UnifiedStatementInput {
  if (model.unifiedStatement) return model.unifiedStatement
  const rev = Math.max(1, model.dupont.revenue)
  const cogs = Math.max(0, model.sankey.cogsAmount)
  const ebit = model.dupont.ebit
  const ebt = model.dupont.ebt
  const ni = model.dupont.netIncome
  const opex = Math.max(0, rev - cogs - ebit)
  return {
    revenue: rev,
    cogs,
    rdExpense: Math.round(opex * 0.45),
    salesExpense: Math.round(opex * 0.35),
    adminExpense: Math.max(0, opex - Math.round(opex * 0.45) - Math.round(opex * 0.35)),
    interestExpense: Math.max(0, ebit - ebt),
    taxExpense: Math.max(0, ebt - ni),
    totalAssets: model.dupont.totalAssets,
    equity: model.dupont.equity,
    budgetRevenue: Math.round(rev * 0.94),
    budgetCogs: Math.round(cogs * 0.95),
    budgetOpex: Math.round(opex * 0.96)
  }
}

export const useFinanceStore = create<FinanceStoreState>((set) => ({
  model: buildInitialInstitutionalModel(),
  history: [],
  future: [],
  activePresetId: "",
  agentNotice: null,

  commitModel: (next, options) =>
    set((state) => ({
      model: next,
      history: [...state.history.slice(-49), state.model],
      future: [],
      activePresetId: options?.presetId ?? state.activePresetId,
      agentNotice: options?.agentSummary
        ? { summary: options.agentSummary, at: Date.now(), linkedCharts: options.linkedCharts }
        : null
    })),

  updateModel: (updater, options) =>
    set((state) => {
      const next = updater(state.model)
      return {
        model: next,
        history: [...state.history.slice(-49), state.model],
        future: [],
        activePresetId: options?.presetId ?? "",
        agentNotice: options?.agentSummary
          ? { summary: options.agentSummary, at: Date.now(), linkedCharts: options.linkedCharts }
          : null
      }
    }),

  setActiveChart: (activeChart) =>
    set((state) => ({
      model: { ...state.model, activeChart }
    })),

  setTheme: (theme) =>
    set((state) => ({
      model: { ...state.model, theme }
    })),

  setUnit: (unit) =>
    set((state) => ({
      model: { ...state.model, unit }
    })),

  setAspectRatio: (aspectRatio) =>
    set((state) => ({
      model: { ...state.model, aspectRatio }
    })),

  toggleActionTitle: () =>
    set((state) => ({
      model: { ...state.model, showActionTitle: !(state.model.showActionTitle ?? true) }
    })),

  setActionTitle: (actionTitle) =>
    set((state) => ({
      model: { ...state.model, actionTitle }
    })),

  toggleUnifiedLink: () =>
    set((state) => {
      const enabling = !state.model.unifiedLink
      if (!enabling) {
        return { model: { ...state.model, unifiedLink: false } }
      }
      const stmt = fallbackUnifiedFromModel(state.model)
      return {
        model: syncModelFromUnifiedStatement(state.model, stmt),
        history: [...state.history.slice(-49), state.model],
        future: []
      }
    }),

  updateUnifiedStatement: (patch) =>
    set((state) => {
      const base = fallbackUnifiedFromModel(state.model)
      const nextStmt: UnifiedStatementInput = { ...base, ...patch }
      return {
        model: syncModelFromUnifiedStatement(state.model, nextStmt),
        history: [...state.history.slice(-49), state.model],
        future: [],
        activePresetId: ""
      }
    }),

  updateFormatConfig: (patch) =>
    set((state) => ({
      model: {
        ...state.model,
        formatConfig: {
          ...(state.model.formatConfig ?? defaultFormatConfig()),
          ...patch
        }
      },
      history: [...state.history.slice(-49), state.model],
      future: []
    })),

  addAnnotation: (annotation) =>
    set((state) => {
      const fc = state.model.formatConfig ?? defaultFormatConfig()
      return {
        model: {
          ...state.model,
          formatConfig: { ...fc, annotations: [...fc.annotations, annotation] }
        },
        history: [...state.history.slice(-49), state.model],
        future: []
      }
    }),

  removeAnnotation: (id) =>
    set((state) => {
      const fc = state.model.formatConfig ?? defaultFormatConfig()
      return {
        model: {
          ...state.model,
          formatConfig: { ...fc, annotations: fc.annotations.filter((a) => a.id !== id) }
        },
        history: [...state.history.slice(-49), state.model],
        future: []
      }
    }),

  loadSampleForActiveChart: () =>
    set((state) => {
      const sample = buildInitialInstitutionalModel()
      const next: FinanceModelState = {
        ...state.model,
        combo: sample.combo,
        stacked: sample.stacked,
        scatter: sample.scatter,
        waterfall: sample.waterfall,
        dupont: sample.dupont,
        breakeven: sample.breakeven,
        dcf: sample.dcf,
        variance: sample.variance,
        sankey: sample.sankey,
        football: sample.football,
        ebitEps: sample.ebitEps,
        options: sample.options,
        marimekko: sample.marimekko,
        trend: sample.trend
      }
      return {
        model: next,
        history: [...state.history.slice(-49), state.model],
        future: []
      }
    }),

  clearActiveChartData: () =>
    set((state) => {
      const prev = state.model
      const next: FinanceModelState = { ...prev }
      if (prev.activeChart === "combo") {
        next.combo = {
          ...(prev.combo ?? defaultComboInput()),
          points: [
            { id: "c-blank-1", label: "期 1", barValue: 0, lineValue: 0, scenario: "AC" },
            { id: "c-blank-2", label: "期 2", barValue: 0, lineValue: 0, scenario: "AC" }
          ]
        }
      } else if (prev.activeChart === "waterfall") {
        next.waterfall = [
          { id: "w-b1", label: "起始项", amount: 100, kind: "start" },
          { id: "w-b2", label: "变动项", amount: -20, kind: "delta" },
          { id: "w-b3", label: "终值", amount: 0, kind: "total" }
        ]
      } else if (prev.activeChart === "variance") {
        next.variance = [
          { id: "v-b1", label: "科目 A", budget: 100, actual: 100, favorableDirection: "higher" },
          { id: "v-b2", label: "科目 B", budget: 100, actual: 100, favorableDirection: "lower" }
        ]
      }
      return {
        model: next,
        history: [...state.history.slice(-49), state.model],
        future: []
      }
    }),

  loadPreset: (presetId) =>
    set((state) => {
      const preset = FINANCE_PRESETS.find((p) => p.id === presetId)
      if (!preset) return state
      return {
        model: preset.build(),
        history: [...state.history.slice(-49), state.model],
        future: [],
        activePresetId: preset.id,
        agentNotice: null
      }
    }),

  undo: () =>
    set((state) => {
      if (state.history.length === 0) return state
      const previous = state.history[state.history.length - 1]
      return {
        model: previous,
        history: state.history.slice(0, -1),
        future: [state.model, ...state.future.slice(0, 49)],
        agentNotice: null
      }
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state
      const next = state.future[0]
      return {
        model: next,
        history: [...state.history.slice(-49), state.model],
        future: state.future.slice(1),
        agentNotice: null
      }
    }),

  clearAgentNotice: () => set({ agentNotice: null }),

  resetToDefault: () =>
    set({
      model: buildInitialInstitutionalModel(),
      history: [],
      future: [],
      activePresetId: "",
      agentNotice: null
    })
}))
