/**
 * 同步截图刷新事件：在关闭 WebGL `preserveDrawingBuffer` 后，
 * 任何即将读取 WebGL `<canvas>` 像素（`toDataURL` / `drawImage` / `toBlob`）的导出入口
 * 先同步派发此事件，通知当前挂载的 3D 渲染器立即补绘一帧，避免导出空白画布。
 */
export const BEFORE_CANVAS_CAPTURE_EVENT = "mathcanvas:before-canvas-capture"

export function notifyBeforeCanvasCapture(): void {
  if (typeof globalThis.dispatchEvent === "function" && typeof Event === "function") {
    globalThis.dispatchEvent(new Event(BEFORE_CANVAS_CAPTURE_EVENT))
  }
}
