import { useState } from "react"

import { loadConstrainedDragEnabled, loadProofExportEnabled, loadWitnessSearchEnabled, saveConstrainedDragEnabled, saveProofExportEnabled, saveWitnessSearchEnabled } from "../../persistence/nextPhasePreferences"

/**
 * 设置 → 实验性功能（N3 的第一个产品入口，2026-10-05，用户批准）。 为什么需要它 "约束拖动"这个能力代码在、却没有入口 ——
 * `agentNextPhaseFlags()` 一直返回全关的一份， 而 `App.tsx` 关着时走的是原来的 `translatePrimitive3`。
 */
export function ExperimentalFeatures() {
  const [constrainedDrag, setConstrainedDrag] = useState(loadConstrainedDragEnabled)
  const [witnessSearch, setWitnessSearch] = useState(loadWitnessSearchEnabled)
  const [proofExport, setProofExport] = useState(loadProofExportEnabled)

  return (
    <section className="experimental-features" aria-label="实验性功能">
      <h3>实验性功能</h3>
      <p>这些开关会改变画布的行为。示意图见证搜索默认开启，其余功能默认关闭。</p>
      <label className="experimental-feature-row">
        <span className="experimental-feature-text">
          <strong>约束拖动</strong>
          <span className="experimental-feature-hint">
            关着：拖动几何点就是原来的自由拖动。打开：拖动受约束的点时，它会沿约束走（并且占一步撤销）。
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="约束拖动"
          aria-checked={constrainedDrag}
          checked={constrainedDrag}
          onChange={(event) => {
            const next = event.target.checked
            setConstrainedDrag(next)
            saveConstrainedDragEnabled(next)
          }}
        />
      </label>
      <label className="experimental-feature-row">
        <span className="experimental-feature-text">
          <strong>示意图见证搜索</strong>
          <span className="experimental-feature-hint">
            默认开：仅当候选不满足题设时，按题面条件尝试寻找另一组坐标（只覆盖部分题型，不保证所有高中题都能画；第二遍核验必须真的通过才会采用）。关掉：只用原来的候选图核验。题设核验和手动确认不会跳过。
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="示意图见证搜索"
          aria-checked={witnessSearch}
          checked={witnessSearch}
          onChange={(event) => {
            const next = event.target.checked
            saveWitnessSearchEnabled(next)
            setWitnessSearch(loadWitnessSearchEnabled())
          }}
        />
      </label>
      <label className="experimental-feature-row">
        <span className="experimental-feature-text">
          <strong>形式证明导出</strong>
          <span className="experimental-feature-hint">
            关着：跑完作图不会调用证明后端。打开：题面里那一条能形式化的目标会顺手去证一次（只有桌面版能真跑），
            结果与"正文是谁给的、系统替你选了哪些值"一起摆在确认面板上。原题其余题设不会进命题，所以那是这一条目标的形式证明，不等于整题已证明；作图与人工确认都不受影响。
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="形式证明导出"
          aria-checked={proofExport}
          checked={proofExport}
          onChange={(event) => {
            const next = event.target.checked
            saveProofExportEnabled(next)
            setProofExport(loadProofExportEnabled())
          }}
        />
      </label>
    </section>
  )
}
