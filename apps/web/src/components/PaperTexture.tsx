/**
 * 纸纹噪点已迁移为纯静态 48×48 无缝平铺贴图（见 `styles/global.css` 的 `--paper-grain-tile`），
 * 不再挂载全屏实时 SVG `<feTurbulence>` 滤镜，避免在 WebView2 / WebGL 3D 画布之上产生持续的 GPU 合成重绘开销。
 * 保留空组件导出以维持调用方与测试兼容性。
 */
export function PaperTexture() {
  return null
}
