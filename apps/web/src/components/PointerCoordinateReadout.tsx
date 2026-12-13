import { memo, useSyncExternalStore } from "react"

import { getPointerCoordinateSnapshot, subscribePointerCoordinate } from "../pointerCoordinateStore"

/**
 * 状态栏实时坐标读数。
 * 通过外部轻量订阅接收 2D 画布指针坐标，避免 60–120Hz 指针移动触发根组件 App 全树重渲染。
 */
export const PointerCoordinateReadout = memo(function PointerCoordinateReadout() {
  const coordinate = useSyncExternalStore(
    subscribePointerCoordinate,
    getPointerCoordinateSnapshot,
    getPointerCoordinateSnapshot
  )
  return (
    <span className="status-bar-item">
      {coordinate ? `坐标 (${coordinate.x.toFixed(2)}, ${coordinate.y.toFixed(2)})` : "坐标 —"}
    </span>
  )
})
