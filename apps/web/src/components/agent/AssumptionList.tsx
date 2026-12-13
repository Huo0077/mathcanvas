/** 假设清单：为什么单独一个组件而不是留在 `ConfirmationPanel` 里的一段 `<ul>`。 */
export interface AssumptionListProps {
  /** 规划器声明的假设，每条一句人话。 */
  assumptions?: string[]
  /** 标题文案；确认面板与草稿预览的措辞可以不同。 */
  title?: string
}

export function AssumptionList({ assumptions = [], title = "系统替你做的假设" }: AssumptionListProps) {
  if (assumptions.length === 0) return null

  return <div className="agent-assumptions">
    <h4>{title}</h4>
    {/* 逐条列出，不合并成一段：用户要能一条一条判断"这条我认不认"。 */}
    <ul>{assumptions.map((note) => <li key={note}>{note}</li>)}</ul>
  </div>
}
