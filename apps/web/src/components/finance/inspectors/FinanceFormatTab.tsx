import type { FinanceFormatConfig } from "../../../finance/financeInstitutionalEngine"
import type { FinanceModelState } from "../../../finance/financeEngine"

export interface FinanceFormatTabProps {
  model: FinanceModelState
  fc: FinanceFormatConfig
  updateFormatConfig: (patch: Partial<FinanceFormatConfig>) => void
  toggleActionTitle: () => void
  removeAnnotation: (id: string) => void
}

export function FinanceFormatTab({
  model,
  fc,
  updateFormatConfig,
  toggleActionTitle,
  removeAnnotation
}: FinanceFormatTabProps) {
  return (
          <div className="fin-form-grid">
            <span className="fin-sub-title">会计数字格式规范</span>
            <div className="fin-param-row">
              <span>负数格式</span>
              <div className="fin-seg" role="group" aria-label="负数显示格式">
                <button
                  type="button"
                  aria-pressed={fc.numberFormat.negativeStyle === "parens"}
                  onClick={() => updateFormatConfig({ numberFormat: { ...fc.numberFormat, negativeStyle: "parens" } })}
                >
                  (120) 会计括号
                </button>
                <button
                  type="button"
                  aria-pressed={fc.numberFormat.negativeStyle === "minus"}
                  onClick={() => updateFormatConfig({ numberFormat: { ...fc.numberFormat, negativeStyle: "minus" } })}
                >
                  −120 负号
                </button>
              </div>
            </div>
            <div className="fin-param-row">
              <span>小数位数</span>
              <div className="fin-seg" role="group" aria-label="小数精度">
                {(["auto", 0, 1, 2] as const).map((dec) => (
                  <button
                    key={String(dec)}
                    type="button"
                    aria-pressed={fc.numberFormat.decimals === dec}
                    onClick={() => updateFormatConfig({ numberFormat: { ...fc.numberFormat, decimals: dec } })}
                  >
                    {dec === "auto" ? "自动" : `${dec}位`}
                  </button>
                ))}
              </div>
            </div>
            <label className="fin-switch-row">
              <span>显示千分位分隔符 (1,280)</span>
              <input
                type="checkbox"
                checked={fc.numberFormat.thousandsSep}
                onChange={(e) => updateFormatConfig({ numberFormat: { ...fc.numberFormat, thousandsSep: e.target.checked } })}
              />
            </label>

            <span className="fin-sub-title">坐标轴、标签与导出</span>
            <div className="fin-param-row">
              <span>数据标签</span>
              <div className="fin-seg" role="group" aria-label="数据标签密度">
                {(
                  [
                    ["all", "全部"],
                    ["key", "关键点"],
                    ["none", "隐藏"]
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={fc.labelMode === m}
                    onClick={() => updateFormatConfig({ labelMode: m })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <label className="fin-switch-row">
              <span>顶部麦肯锡结论条 (Action Title)</span>
              <input type="checkbox" checked={model.showActionTitle ?? true} onChange={toggleActionTitle} />
            </label>
            <label className="fin-switch-row">
              <span>浅灰横向参考网格线</span>
              <input type="checkbox" checked={fc.showGridlines} onChange={(e) => updateFormatConfig({ showGridlines: e.target.checked })} />
            </label>
            <label className="fin-switch-row">
              <span>Y 轴断轴锯齿标记 (Axis Break)</span>
              <input type="checkbox" checked={fc.yAxisBreak} onChange={(e) => updateFormatConfig({ yAxisBreak: e.target.checked })} />
            </label>
            <label className="fin-switch-row">
              <span>透明背景 PNG 导出/复制（适配深色 PPT）</span>
              <input type="checkbox" checked={fc.transparentExport} onChange={(e) => updateFormatConfig({ transparentExport: e.target.checked })} />
            </label>

            <span className="fin-sub-title">机构规范页脚（随 SVG / PNG 导出）</span>
            <label className="fin-slider-row">
              <span>资料来源</span>
              <input
                type="text"
                className="fin-action-input"
                aria-label="资料来源"
                placeholder="资料来源：公司公告，Wind"
                value={fc.sourceNote}
                onChange={(e) => updateFormatConfig({ sourceNote: e.target.value })}
              />
            </label>
            <label className="fin-slider-row">
              <span>脚注说明</span>
              <input
                type="text"
                className="fin-action-input"
                aria-label="脚注说明"
                placeholder="注：2026E–2027E 为一致预期"
                value={fc.footnote}
                onChange={(e) => updateFormatConfig({ footnote: e.target.value })}
              />
            </label>

            {fc.annotations.length > 0 && (
              <>
                <span className="fin-sub-title">已添加画布标注（{fc.annotations.length}）</span>
                {fc.annotations.map((ann) => (
                  <div key={ann.id} className="fin-cf-row">
                    <span className="fin-seg-name">
                      {ann.kind === "refline" ? `参考线：${ann.label} (${ann.value})` : ann.kind === "band" ? `区间阴影：${ann.label}` : `批注：${ann.text}`}
                    </span>
                    <button type="button" className="fin-row-del" aria-label="删除标注" onClick={() => removeAnnotation(ann.id)}>
                      ×
                    </button>
                  </div>
                ))}
              </>
            )}
          </div>
  )
}
