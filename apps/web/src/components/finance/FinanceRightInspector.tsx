import { useRef, useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react"

import {
  generateDeterministicInsights,
  type UnifiedStatementInput
} from "../../finance/financeAdvancedEngine"
import {
  defaultFormatConfig,
  type FinanceFormatConfig
} from "../../finance/financeInstitutionalEngine"
import type { FinanceModelState } from "../../finance/financeEngine"
import { applyFinanceCsvImport } from "./inspectors/financeCsvImport"
import { FinanceAnalysisTab } from "./inspectors/FinanceAnalysisTab"
import { FinanceFormatTab } from "./inspectors/FinanceFormatTab"
import { InstitutionalChartsDataPanel } from "./inspectors/InstitutionalChartsDataPanel"
import { OptionsTrendDataPanel } from "./inspectors/OptionsTrendDataPanel"
import { StatementValuationDataPanel } from "./inspectors/StatementValuationDataPanel"
import { ValuationMarketDataPanel } from "./inspectors/ValuationMarketDataPanel"

type InspectorTabId = "data" | "format" | "analysis"

export interface FinanceRightInspectorProps {
  idPrefix: string
  model: FinanceModelState
  highlightedId: string | null
  updateModel: (updater: (prev: FinanceModelState) => FinanceModelState) => void
  updateUnifiedStatement: (patch: Partial<UnifiedStatementInput>) => void
  updateFormatConfig: (patch: Partial<FinanceFormatConfig>) => void
  removeAnnotation: (id: string) => void
  loadSampleForActiveChart: () => void
  clearActiveChartData: () => void
  toggleActionTitle: () => void
  setActionTitle: (title: string) => void
}

const UNIFIED_CHARTS = new Set(["waterfall", "dupont", "sankey", "variance"])

const UNIFIED_FIELDS = [
  ["revenue", "营业收入"],
  ["cogs", "营业成本"],
  ["rdExpense", "研发费用"],
  ["salesExpense", "销售费用"],
  ["adminExpense", "管理费用"],
  ["interestExpense", "利息支出"],
  ["taxExpense", "所得税费"],
  ["totalAssets", "总资产"],
  ["equity", "股东权益"],
  ["budgetRevenue", "预算营收"]
] as const

/**
 * 金融分析工作台右侧检查器编排壳：
 * 将 14 类图表数据编辑器、格式轴面板、指标诊断面板与 CSV 导入分别拆入 `inspectors/` 子模块，
 * 并在指标面板中按当前激活图表惰性计算模型，避免每次输入重算全部 10 套金融模型。
 */
export function FinanceRightInspector({
  idPrefix,
  model,
  highlightedId,
  updateModel,
  updateUnifiedStatement,
  updateFormatConfig,
  removeAnnotation,
  loadSampleForActiveChart,
  clearActiveChartData,
  toggleActionTitle,
  setActionTitle
}: FinanceRightInspectorProps) {
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("data")
  const [csvDraft, setCsvDraft] = useState<string>("")
  const [csvError, setCsvError] = useState<string | null>(null)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const tabRefs = useRef<Partial<Record<InspectorTabId, HTMLButtonElement | null>>>({})
  const seqRef = useRef(400)
  const fc = model.formatConfig ?? defaultFormatConfig()
  const autoInsights = generateDeterministicInsights(model)

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const order: InspectorTabId[] = ["data", "format", "analysis"]
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault()
      const idx = order.indexOf(inspectorTab)
      const next = order[(idx + (event.key === "ArrowRight" ? 1 : -1) + order.length) % order.length]
      setInspectorTab(next)
      tabRefs.current[next]?.focus()
    }
  }

  const applyCsvText = (rawText: string) => {
    const error = applyFinanceCsvImport(rawText, model, updateModel)
    setCsvError(error)
    if (!error) setCsvDraft("")
  }

  const handleFileDrop = async (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault()
    setIsDraggingFile(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    if (/\.xlsx?$/i.test(file.name)) {
      setCsvError("提示：建议在 Excel 中全选表格 Ctrl+C 后直接 Ctrl+V 粘贴到下方文本框，或另存为 CSV 拖入。")
      return
    }
    try {
      const text = await file.text()
      setCsvDraft(text)
      applyCsvText(text)
    } catch {
      setCsvError("读取文件失败，请直接复制粘贴表格文本。")
    }
  }

  const showUnifiedPanel = Boolean(model.unifiedLink && model.unifiedStatement && UNIFIED_CHARTS.has(model.activeChart))

  return (
    <aside className="fin-inspector" aria-label="数据与财务指标检查器">
      <section className="fin-card fin-card-main">
        <div className="fin-pane-head">
          <div className="fin-tablist" role="tablist" aria-label="检查器视图" onKeyDown={handleTabKeyDown}>
            <button
              ref={(el) => { tabRefs.current.data = el }}
              id={`${idPrefix}-tab-data`}
              type="button"
              role="tab"
              tabIndex={inspectorTab === "data" ? 0 : -1}
              aria-selected={inspectorTab === "data"}
              onClick={() => setInspectorTab("data")}
            >
              数据
            </button>
            <button
              ref={(el) => { tabRefs.current.format = el }}
              id={`${idPrefix}-tab-format`}
              type="button"
              role="tab"
              tabIndex={inspectorTab === "format" ? 0 : -1}
              aria-selected={inspectorTab === "format"}
              onClick={() => setInspectorTab("format")}
            >
              格式与轴
            </button>
            <button
              ref={(el) => { tabRefs.current.analysis = el }}
              id={`${idPrefix}-tab-analysis`}
              type="button"
              role="tab"
              tabIndex={inspectorTab === "analysis" ? 0 : -1}
              aria-selected={inspectorTab === "analysis"}
              onClick={() => setInspectorTab("analysis")}
            >
              指标与诊断
            </button>
          </div>
          <div className="fin-micro-actions">
            <button type="button" className="fin-micro-btn" onClick={loadSampleForActiveChart} title="填入规范示例数据">
              填示例
            </button>
            <button type="button" className="fin-micro-btn" onClick={clearActiveChartData} title="重置为空白数据模板">
              清空
            </button>
          </div>
        </div>

        {/* 面板 A：实时数据编辑 */}
        <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-data`} hidden={inspectorTab !== "data"} className="fin-panel-body">
          {(model.showActionTitle ?? true) && (
            <div className="fin-action-title-box">
              <input
                type="text"
                className="fin-action-input"
                aria-label="结论标题（留空则自动根据精确指标生成）"
                placeholder={`自动结论：${autoInsights.actionTitle}`}
                value={model.actionTitle ?? ""}
                onChange={(e) => setActionTitle(e.target.value)}
              />
            </div>
          )}

          {showUnifiedPanel && model.unifiedStatement && (
            <div className="fin-unified-card">
              <div className="fin-unified-head">
                <strong>三表统一主表（实时联动 4 图）</strong>
                <span>改一处同步刷新</span>
              </div>
              <div className="fin-form-grid">
                {UNIFIED_FIELDS.map(([key, label]) => (
                  <label key={key} className="fin-param-row">
                    <span>{label} ({model.unit})</span>
                    <input
                      type="number"
                      className="fin-num-input"
                      aria-label={`三表-${label}`}
                      value={model.unifiedStatement![key]}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        if (!Number.isFinite(v) || v < 0) return
                        updateUnifiedStatement({ [key]: v })
                      }}
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          <InstitutionalChartsDataPanel
            model={model}
            highlightedId={highlightedId}
            seqRef={seqRef}
            updateModel={updateModel}
          />
          <StatementValuationDataPanel
            model={model}
            showUnifiedPanel={showUnifiedPanel}
            highlightedId={highlightedId}
            seqRef={seqRef}
            updateModel={updateModel}
          />
          <ValuationMarketDataPanel
            model={model}
            highlightedId={highlightedId}
            seqRef={seqRef}
            updateModel={updateModel}
          />
          <OptionsTrendDataPanel
            model={model}
            highlightedId={highlightedId}
            seqRef={seqRef}
            updateModel={updateModel}
          />
        </div>

        {/* 面板 B：格式、坐标轴、机构页脚与标注管理 */}
        <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-format`} hidden={inspectorTab !== "format"} className="fin-panel-body">
          <FinanceFormatTab
            model={model}
            fc={fc}
            updateFormatConfig={updateFormatConfig}
            toggleActionTitle={toggleActionTitle}
            removeAnnotation={removeAnnotation}
          />
        </div>

        {/* 面板 C：结构化指标、敏感度矩阵与麦肯锡 3 点诊断 */}
        <div role="tabpanel" aria-labelledby={`${idPrefix}-tab-analysis`} hidden={inspectorTab !== "analysis"} className="fin-panel-body">
          <FinanceAnalysisTab model={model} autoInsights={autoInsights} />
        </div>
      </section>

      {/* 底部紧凑 CSV / Excel 粘贴或拖拽导入卡 */}
      <section
        className="fin-card fin-card-csv"
        data-dragging={isDraggingFile ? "true" : "false"}
        aria-label="CSV 数据粘贴或拖拽导入"
        onDragOver={(e) => { e.preventDefault(); setIsDraggingFile(true) }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(e) => { void handleFileDrop(e) }}
      >
        <div className="fin-card-head">
          <h3>CSV / Excel 粘贴或拖入</h3>
          <span className="fin-card-sub">支持制表符 / .csv</span>
        </div>
        <textarea
          className="fin-csv-textarea"
          aria-label="粘贴财务 CSV 数据"
          rows={2}
          value={csvDraft}
          onChange={(e) => setCsvDraft(e.target.value)}
          placeholder={"营业收入, 1200\n营业成本, -480\n研发费用, -220"}
          spellCheck={false}
        />
        {csvError && <p className="fin-csv-err" role="alert">{csvError}</p>}
        <div className="fin-csv-actions">
          <button type="button" className="fin-primary-btn" onClick={() => applyCsvText(csvDraft)}>
            导入并更新图表
          </button>
        </div>
      </section>
    </aside>
  )
}
