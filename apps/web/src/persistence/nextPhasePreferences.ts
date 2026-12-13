/**
 * N3 的第一个产品入口：那个布尔的"值从哪来"：`agentNextPhaseFlags` 从 N1 起就是"开关从哪来"的唯一答案，
 * 但它一直返回全关的一份；于是"约束拖动"这个能力代码在、却没有入口 —— 浏览器验收根本写不出来（见 `docs/current-status.
 */
export const NEXT_PHASE_PREFERENCES_KEY = "mathcanvas:next-phase-preferences"

interface NextPhasePreferences {
  constrainedDrag?: unknown
  witnessSearch?: unknown
  proofExport?: unknown
}

/** `localStorage` 在非浏览器环境（有些单测、SSR 预渲染）里可能不存在 —— 那就当作没存过。 */
function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

/** 读「约束拖动」这个实验性开关。**没存过 / 坏数据 / 存不下，一律是 `false`。** */
export function loadConstrainedDragEnabled(): boolean {
  const store = storage()
  if (store === null) return false
  try {
    const serialized = store.getItem(NEXT_PHASE_PREFERENCES_KEY)
    if (serialized === null) return false
    const parsed = JSON.parse(serialized) as NextPhasePreferences | null
    if (parsed === null || typeof parsed !== "object") return false
    return parsed.constrainedDrag === true
  } catch {
    return false
  }
}

/**
 * 写「约束拖动」这个实验性开关。
 *
 * **只改这一个键的值，其它键原样保留** —— 将来这里会有第二个、第三个实验性开关，
 * 而"写一个键把别的键抹掉"是那种要到用户抱怨才发现的毛病。
 *
 * 存不下（隐私模式、配额满）**不抛异常**：这一次的意图不保留，界面照常能用。
 */
export function saveConstrainedDragEnabled(enabled: boolean): void {
  const store = storage()
  if (store === null) return
  try {
    const serialized = store.getItem(NEXT_PHASE_PREFERENCES_KEY)
    const parsed = serialized === null ? null : (JSON.parse(serialized) as unknown)
    const base = parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {}
    store.setItem(NEXT_PHASE_PREFERENCES_KEY, JSON.stringify({ ...base, constrainedDrag: enabled }))
  } catch {
    // 见上：存不下属于可接受降级。
  }
}
/** 读「见证搜索」开关（Phase N2）—— 2026-10-15 用户裁决：默认开、可显式关掉。*/
export function loadWitnessSearchEnabled(): boolean {
  const store = storage()
  if (store === null) return true
  try {
    const serialized = store.getItem(NEXT_PHASE_PREFERENCES_KEY)
    if (serialized === null) return true
    const parsed = JSON.parse(serialized) as unknown
    return !(parsed !== null && typeof parsed === "object" && (parsed as { witnessSearch?: unknown }).witnessSearch === false)
  } catch {
    return true
  }
}

/** 只写自己的键，不能清掉已选择的约束拖动和其它偏好。 */
export function saveWitnessSearchEnabled(enabled: boolean): void {
  const store = storage()
  if (store === null) return
  try {
    const serialized = store.getItem(NEXT_PHASE_PREFERENCES_KEY)
    const parsed = serialized === null ? null : (JSON.parse(serialized) as unknown)
    const base = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    store.setItem(NEXT_PHASE_PREFERENCES_KEY, JSON.stringify({ ...base, witnessSearch: enabled }))
  } catch {
    // An unwritable preference cannot enable the capability in agentNextPhaseFlags().
  }
}

/** 读「形式证明导出」这个实验性开关：与上面两个同一条口径：没存过 / 坏数据 / 存不下，一律 `false`（判定用 `=== true`）。 */
export function loadProofExportEnabled(): boolean {
  const store = storage()
  if (store === null) return false
  try {
    const serialized = store.getItem(NEXT_PHASE_PREFERENCES_KEY)
    if (serialized === null) return false
    const parsed = JSON.parse(serialized) as NextPhasePreferences | null
    return parsed !== null && typeof parsed === "object" && parsed.proofExport === true
  } catch {
    return false
  }
}

/** 只写自己的键（与 `saveWitnessSearchEnabled` 同样的理由：写一个键不许把别的抹掉）。 */
export function saveProofExportEnabled(enabled: boolean): void {
  const store = storage()
  if (store === null) return
  try {
    const serialized = store.getItem(NEXT_PHASE_PREFERENCES_KEY)
    const parsed = serialized === null ? null : (JSON.parse(serialized) as unknown)
    const base = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    store.setItem(NEXT_PHASE_PREFERENCES_KEY, JSON.stringify({ ...base, proofExport: enabled }))
  } catch {
    // 存不下 ⇒ 下次读到的是关（安全的那一侧）。
  }
}
