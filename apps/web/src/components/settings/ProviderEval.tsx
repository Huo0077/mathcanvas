import { useState } from "react"

import { HUMAN_READABILITY_VALUES, type HumanReadability } from "@draw/agent-core"

import { AGENT_TASK_FIXTURES } from "../../agent/fixtures/agentTaskFixtures"
import { formatScorecard } from "../../agent/fixtures/agentEvalReport"
import {
  PLANNING_EVAL_CASE_COUNT,
  PLANNING_EVAL_REQUESTS,
  PLANNING_EVAL_TOTAL_CASES,
  PLANNING_EVAL_TRIALS,
  annotateReadability,
  formatPlanningReport,
  hasReadableBody,
  readableTextForDisplay,
  runProviderPlanningEval,
  type PlanningEvalDependencies,
  type PlanningEvalResult
} from "../../agent/fixtures/benchmarkPlanningEval"
import { runProviderAgentEval, type ProviderEvalDependencies } from "../../agent/fixtures/providerAgentEval"
import { MAX_TRANSPORT_ATTEMPTS, resolveActiveProvider } from "../../agent/modelPlanner"

/** 设置 → 真实 provider 评测：所以面板的形状是被这条性质决定的，不是审美。 */
const TRIALS = 3

type PanelState =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "confirming"; provider: { id: string; modelId: string } }
  | { kind: "running" }
  | { kind: "done"; report: string }
  | { kind: "unavailable"; code: string; detail: string }
  /**
   * 抛出，与"没配好"是两件事：后者有原因码，前者只有一句话：接住它是必须的，不是为了好看 —— 不接住的话
   * `setState({kind:"running"})` 之后 promise 被拒、没人再更新状态，
   * 面板会永远停在"正在跑…"：那是"看起来在跑、实际什么都没发生"，比如实报错坏得多。
   */
  | { kind: "failed"; detail: string }

/**
 * **题集那套自己的状态**（N4e 起不再与工具环那套是同一个别名）。
 *
 * 两者仍然**共用同一批状态名**（`idle` / `asking` / `confirming` / `running` / `unavailable` / `failed`
 * 都在，`failed` 两边都必须有，理由见上），但 `done` 装的东西不同：题集那套跑完还要把
 * **结果本身**留在内存里 —— 人读区要呈现模型给的那段正文（`result.readable`），而正文不在
 * 渲染好的文本里（文本只承载计数与证据）。
 */
type PlanningState =
  | { kind: "idle" }
  | { kind: "asking" }
  | { kind: "confirming"; provider: { id: string; modelId: string } }
  | { kind: "running" }
  | { kind: "done"; result: PlanningEvalResult }
  | { kind: "unavailable"; code: string; detail: string }
  | { kind: "failed"; detail: string }

export function ProviderEval({ dependencies }: { dependencies?: ProviderEvalDependencies & PlanningEvalDependencies } = {}) {
  const [state, setState] = useState<PanelState>({ kind: "idle" })
  const [planning, setPlanning] = useState<PlanningState>({ kind: "idle" })
  /**
   * **可读性标注只存在这里**（`caseId → 三值`）。
   *
   * 这一版**不做持久化**，也**没有**顺手发明一个存储位置：刷新页面就没了，这是有意的
   *（`localStorage` 会造出第二份"标了什么"的真相，而键与题集的对应关系一改就静默对错）。
   * 它由 `annotateReadability` 送进**同一份**报告契约去数，界面不自己算。
   */
  const [readability, setReadability] = useState<Readonly<Record<string, HumanReadability>>>({})
  const requests = AGENT_TASK_FIXTURES.length * TRIALS

  /** 第一段：只解析「使用中」的那份配置 —— **这一步不发请求**。 */
  const ask = async () => {
    setState({ kind: "asking" })
    try {
      const resolution = await (dependencies?.resolveProvider ?? resolveActiveProvider)()
      if (!resolution.ok) {
        setState({ kind: "unavailable", code: resolution.code, detail: resolution.detail })
        return
      }
      setState({ kind: "confirming", provider: { id: resolution.provider.id, modelId: resolution.provider.modelId } })
    } catch (error) {
      setState({ kind: "failed", detail: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 第二段：用户确认之后才真的跑。 */
  const run = async () => {
    setState({ kind: "running" })
    try {
      const result = await runProviderAgentEval(TRIALS, dependencies)
      setState(
        result.scorecard === null
          ? { kind: "unavailable", code: result.unavailable?.code ?? "unknown", detail: result.unavailable?.detail ?? "" }
          : { kind: "done", report: formatScorecard({ mode: "real_provider", scorecard: result.scorecard, attempts: result.attempts, provider: result.provider }) }
      )
    } catch (error) {
      /**
       * **今天这条分支是必然走到的**（不是理论上的兜底）：旧通道把请求写成 `{ userMessage }`，
       * 真实规划器在发请求之前就会抛。所以这条不是"防御性代码"，它是**当前的真实行为**，
       * 而且必须让它显示出来 —— 以前这里什么都不接，面板会永远停在"正在跑…"。
       */
      setState({ kind: "failed", detail: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 题集那套的第一段：同样**不发请求**，只是解析配置。 */
  const askPlanning = async () => {
    setPlanning({ kind: "asking" })
    try {
      const resolution = await (dependencies?.resolveProvider ?? resolveActiveProvider)()
      if (!resolution.ok) {
        setPlanning({ kind: "unavailable", code: resolution.code, detail: resolution.detail })
        return
      }
      setPlanning({ kind: "confirming", provider: { id: resolution.provider.id, modelId: resolution.provider.modelId } })
    } catch (error) {
      setPlanning({ kind: "failed", detail: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 题集那套的第二段：确认之后才真的跑那 3 条题。 */
  const runPlanning = async () => {
    setPlanning({ kind: "running" })
    // 新一轮的结果是新的对象：上一轮的标注不能跟着过来（人读区换了一批正文）。
    setReadability({})
    try {
      const result = await runProviderPlanningEval(dependencies)
      setPlanning(
        result.provider === null
          ? { kind: "unavailable", code: result.unavailable?.code ?? "unknown", detail: result.unavailable?.detail ?? "" }
          : { kind: "done", result }
      )
    } catch (error) {
      setPlanning({ kind: "failed", detail: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * 跑完之后的**带上标注**的那一份：报告文本与人读区读的是它。
   *
   * 计数不在这里算 —— `annotateReadability` 走的是报告契约（`readability()`）那一份口径。
   */
  const annotated = planning.kind === "done" ? annotateReadability(planning.result, readability) : null

  return (
    <>
      <section className="provider-eval" aria-label="真实 provider 评测">
        <h3>真实 provider 评测：agent 工具环</h3>
        <p>
          用<strong>真实模型</strong>把 <strong>agent 工具环</strong>那套评测题跑一遍，得到发布门禁要的
          pass@1 / pass@3 与延迟读数。它测的是"<strong>agent 能不能按要求把图形建出来</strong>"
          （{AGENT_TASK_FIXTURES.length} 题 × {TRIALS} 轮 = 至少 {requests} 次请求）——
          与下面那套<strong>题集 benchmark 不是同一个坐标系</strong>，两边的数字不能混着读。
          它会真的发出请求并<strong>产生费用</strong> —— 所以要点两下才会开始。
        </p>

        {state.kind === "idle" && (
          <button type="button" onClick={() => void ask()}>
            跑真实评测（至少 {requests} 次请求）
          </button>
        )}

        {state.kind === "asking" && <p role="status">正在读取「使用中」的模型服务…</p>}

        {state.kind === "confirming" && (
          <div role="alert">
            <p>
              将向 <strong>{state.provider.id} / {state.provider.modelId}</strong> 发出{" "}
              <strong>至少 {requests}</strong> 次请求
              （{AGENT_TASK_FIXTURES.length} 题 × {TRIALS} 轮；传输类失败会重试，单条最多 ×{MAX_TRANSPORT_ATTEMPTS}
              ⇒ 实际次数可能更多），可能产生费用。
            </p>
            <button type="button" onClick={() => void run()}>确认开始</button>
            <button type="button" onClick={() => setState({ kind: "idle" })}>取消</button>
          </div>
        )}

        {state.kind === "running" && <p role="status">正在跑…（至少 {requests} 次请求）</p>}

        {state.kind === "done" && (
          <div>
            <h4>读数</h4>
            <pre>{state.report}</pre>
          </div>
        )}

        {state.kind === "unavailable" && (
          <p role="alert">
            没有测：<code>{state.code}</code> —— {state.detail}
            <br />
            <strong>一次请求都没有发出。</strong>
          </p>
        )}

        {state.kind === "failed" && (
          <p role="alert">
            这一轮没跑完：{state.detail}
            <br />
            <strong>没有拿到任何读数</strong> —— 不要把它当成"跑了但结果不好"。
            {/* 与"没配好"那支的区别要说清：那支能保证"一次请求都没发"，这一支**不能** ——
                异常可能发生在跑到一半时（前面几条可能已经发过请求了）。 */}
            （与上面"没有测"不同：这一支**不能**保证"一次请求都没发"—— 异常可能出现在跑到一半的时候。）
          </p>
        )}
      </section>

      {/**
       * **题集 planning 那套**（N4b）：独立按钮、独立两段式、独立请求数。
       * 请求数与题数都从 `benchmarkPlanningEval.ts` 的常量来（只有那一处定义）。
       */}
      <section className="provider-eval" aria-label="真实 provider 评测：题集 planning">
        <h3>真实 provider 评测：题集 planning</h3>
        <p>
          用<strong>真实模型</strong>跑 <strong>{PLANNING_EVAL_TOTAL_CASES} 条 benchmark 题集里的前 {PLANNING_EVAL_CASE_COUNT} 条</strong>
          （{PLANNING_EVAL_CASE_COUNT} 题 × {PLANNING_EVAL_TRIALS} 轮 = 至少 {PLANNING_EVAL_REQUESTS} 次请求），
          记录每条题的<strong>计划有没有被编译器接受</strong>（planned / rejected / error）。
          它测的是"计划是否被编译接受"，不需要金标准，也<strong>不是</strong>上面那套 agent 工具环的
          pass@1 —— 两套题集不同、坐标系不同，读的时候别混。
        </p>

        {planning.kind === "idle" && (
          <button type="button" onClick={() => void askPlanning()}>
            跑题集 planning 评测（至少 {PLANNING_EVAL_REQUESTS} 次请求）
          </button>
        )}

        {planning.kind === "asking" && <p role="status">正在读取「使用中」的模型服务…</p>}

        {planning.kind === "confirming" && (
          <div role="alert">
            <p>
              将向 <strong>{planning.provider.id} / {planning.provider.modelId}</strong> 发出{" "}
              <strong>至少 {PLANNING_EVAL_REQUESTS}</strong> 次请求
              （{PLANNING_EVAL_CASE_COUNT} 题 × {PLANNING_EVAL_TRIALS} 轮，题集共 {PLANNING_EVAL_TOTAL_CASES} 条；
              传输类失败会重试，单条最多 ×{MAX_TRANSPORT_ATTEMPTS} ⇒ 实际次数可能更多）。
              这与上面 agent 工具环那 {requests} 次是<strong>两笔不同的开销</strong>，可能产生费用。
            </p>
            <button type="button" onClick={() => void runPlanning()}>确认开始（题集 planning）</button>
            <button type="button" onClick={() => setPlanning({ kind: "idle" })}>取消</button>
          </div>
        )}

        {planning.kind === "running" && <p role="status">正在跑…（至少 {PLANNING_EVAL_REQUESTS} 次请求）</p>}

        {planning.kind === "done" && annotated && (
          <div>
            <h4>读数</h4>
            <pre>{formatPlanningReport(annotated)}</pre>

            {/**
             * **人读区（只读）**：把「要读的那段东西」呈现出来。
             *
             * 存在的理由（两次真实运行暴露的）：报告里只有计数与证据串，而"这条计划好不好读"
             * 要读的是**模型给出的那段东西本身**。没有它，任何可读性标注都是凭印象打分。
             *
             * 三条纪律：**只读**（正文只显示、不改）；正文**不进 `evidence`**（那会让证据变成正文）；
             * 渲染路径上**不再解析题集**（每条区块的数据来自 `result.readable`，那是 harness
             * 在内存里本来就有的信封）。
             */}
            <section className="readable-area" aria-label="人读区（只读）">
              <h4>人读区（只读）—— 可读性标注的对象</h4>
              <p>
                口径：判断者是<strong>一个不懂实现的人</strong>（不是实现者），只问一件事 ——
                「它打算建什么、依据是什么」能不能看懂；三值 <code>readable</code> / <code>partly</code> /{" "}
                <code>unreadable</code>。标注<strong>只存在内存里</strong>（这一版不落盘，刷新即丢）。
                没标注时显示的是「未标注」，它<strong>不是</strong> 0 分。
              </p>
              {annotated.readable.map((entry) => (
                <article key={`${entry.caseId}#${entry.trial}`} className="readable-case" aria-label={`人读区：${entry.caseId}`}>
                  <p>
                    <code>{entry.caseId}</code> · {entry.status}
                  </p>
                  <pre>{readableTextForDisplay(entry)}</pre>
                  {entry.group === null ? (
                    /**
                     * 没有对象可读的那两条（`not_measured` / `error`）：不给标注按钮，因为它们不进可读性分母 ——
                     * 给了按钮就会出现"标了但没被数进去"。
                     */
                    <p>
                      {hasReadableBody(entry)
                        ? "（这一轮不进可读性分母，所以没有标注）"
                        : "（这一轮没有正文可读 —— 它不进可读性分母，所以也没有标注）"}
                    </p>
                  ) : hasReadableBody(entry) ? (
                    <p>
                      当前标注：{readability[entry.caseId] ?? "未标注"}{" "}
                      {HUMAN_READABILITY_VALUES.map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setReadability((current) => ({ ...current, [entry.caseId]: value }))}
                        >
                          {value}
                        </button>
                      ))}
                    </p>
                  ) : (
                    /**
                     * 有分组、但没有正文（fix2 round，复核 §4 的 N5；实测可达：坏的 plan 信封 ⇒ `status: "rejected"` ⇒
                     * `group === "rejected"` 且 `text === ""`）。
                     */
                    <p>（这一条没有正文可读 —— 没有可判的对象，所以不提供标注；它仍然算在这一组的分母里）</p>
                  )}
                </article>
              ))}
            </section>
          </div>
        )}

        {planning.kind === "unavailable" && (
          <p role="alert">
            没有测：<code>{planning.code}</code> —— {planning.detail}
            <br />
            <strong>一次请求都没有发出。</strong>
          </p>
        )}

        {planning.kind === "failed" && (
          <p role="alert">
            这一轮没跑完：{planning.detail}
            <br />
            <strong>没有拿到任何读数</strong> —— 不要把它当成"跑了但结果不好"。
          </p>
        )}
      </section>
    </>
  )
}
