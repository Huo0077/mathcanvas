interface WorkspaceLoadingFallbackProps {
  label?: string
}

/** 懒加载工作区的轻量占位壳：纯文本、零动画、低重绘开销。 */
export function WorkspaceLoadingFallback({ label = "正在加载工作区…" }: WorkspaceLoadingFallbackProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        flex: "1 1 auto",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "240px",
        color: "var(--color-muted, #64748b)",
        fontSize: "13px"
      }}
    >
      {label}
    </div>
  )
}
