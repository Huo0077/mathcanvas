import type { SolidDerivedStatus } from "@draw/scene-graph"

import { DERIVED_REASON_MISSING, derivedCodeLabels, derivedStatusLabels } from "./inspectorLabels"

/**
 * 派生立体读数：`solidStatusReport`（`@draw/scene-graph`）把内核那三个求解器的结论算了出来，
 * 而这个组件是它在界面上的唯一落点：用户选中一只实体，就能看到它的外接球 /内切球 / 截面到底是"精确"、"数值近似"、"不存在"、"退化"，
 * 还是"不再成立"，以及为什么。
 */
export function SolidDerivedReadings({ entries, labelFor, sphereDrawingFor }: {
  entries: readonly SolidDerivedStatus[]
  labelFor?: (entry: SolidDerivedStatus) => string | undefined
  sphereDrawingFor?: (entry: SolidDerivedStatus) => {
    text: string; label: string; disabled: boolean; onClick: () => void
  } | undefined
}) {
  if (entries.length === 0) return null
  return <div className="primitive-properties" data-derived-panel="true"><h3>派生读数</h3>
    {entries.map((entry) => {
      const action = sphereDrawingFor?.(entry)
      return <div className="derived-reading" key={`${entry.solidId}:${entry.code}:${entry.sourceId ?? "solid"}`} data-derived-code={entry.code} data-derived-status={entry.status} data-derived-solid={entry.solidId} data-derived-source={entry.sourceId}>
      <div className="derived-reading-head">
        <span className="derived-reading-label">{labelFor?.(entry) ?? derivedCodeLabels[entry.code] ?? entry.code}</span>
        <span className="derived-status" data-status={entry.status}>{derivedStatusLabels[entry.status]}</span>
        {action && <button type="button" className="derived-drawing-button" aria-label={action.label} disabled={action.disabled} title={action.disabled ? entry.message : action.label} onClick={action.onClick}>{action.text}</button>}
      </div>
      <p className="derived-reading-message">{entry.message.trim().length > 0 ? entry.message : DERIVED_REASON_MISSING}</p>
      </div>
    })}
    <p className="footer-note">外接球 / 内切球 / 截面都是**内核算出来的结论**（不是估计）：精确的给确定的结论（闭式解或已核验的解），数值近似的带残差，"不存在"表示这只实体根本没有对应的球，"退化"表示输入本身不成立，而"不再成立"表示那只派生球还在画面上、但已经不是这只实体的球了（改动顶点之后没跟上重算，或有人改过它）。改动实体的顶点或截面朝向，这些读数会立刻重算。</p>
  </div>
}
