import type { GeometryDocument } from "@draw/dsl"

/** 文档 id 与自动标签的分配（从 `App.tsx` 拆出）。 */

/** 某类对象在文档里的下一个可用 id。 */
function nextIndexedId(prefix: string, taken: Iterable<string | undefined>): string {
  const used = new Set(taken)
  let index = 1
  while (used.has(`${prefix}-${index}`)) index += 1
  return `${prefix}-${index}`
}

export function nextPrimitiveId(document: GeometryDocument, prefix: string): string {
  return nextIndexedId(prefix, document.primitives.map((primitive) => primitive.id))
}

export function nextGroupId(document: GeometryDocument): string {
  return nextIndexedId("group", document.groups.map((group) => group.id))
}

export function nextAnnotationId(document: GeometryDocument): string {
  return nextIndexedId("annotation", document.annotations.map((annotation) => annotation.id))
}

export function nextEngineeringAnnotationId(document: GeometryDocument): string {
  return nextIndexedId("engineering-annotation", (document.engineeringAnnotations ?? []).map((annotation) => annotation.id))
}

export function nextMeasurementId(document: GeometryDocument): string {
  return nextIndexedId("measurement3", document.measurements.map((measurement) => measurement.id))
}

/**
 * Planar points use the classroom labels A…Z; after Z the counter falls back to a running number so a
 * long construction never reuses a label. Existing documents keep whatever labels they already stored.
 */
export function nextPointLabel(document: GeometryDocument): string {
  return nextPointLikeLabel(document, "point")
}

export function nextPoint3Label(document: GeometryDocument): string {
  return nextPointLikeLabel(document, "point3")
}

/**
 * 平面点与空间点的标签规则**逐字相同**（A…Z，用尽后退成 `P<个数+1>`），只是看的是不同的图元类型。
 * 合成一处：两份实现漂移的下场是"平面点在 Z 之后叫 P27、空间点叫别的"，而用户看不出为什么。
 */
function nextPointLikeLabel(document: GeometryDocument, type: "point" | "point3"): string {
  const points = document.primitives.filter((primitive) => primitive.type === type)
  const usedLabels = new Set(points.map((primitive) => primitive.label))
  for (let index = 0; index < 26; index += 1) {
    const label = String.fromCharCode(65 + index)
    if (!usedLabels.has(label)) return label
  }
  return `P${points.length + 1}`
}

/**
 * 焦点是不是在一个"正在输入文字"的控件里。
 *
 * `Boolean(...)` 那一层不是装饰：`isContentEditable` 在 jsdom 与部分 WebView 里是 `undefined`
 * 而不是 `false`，于是整个表达式会返回 `undefined` —— 而签名声明的是 `boolean`。
 * 调用方一旦写 `=== false` 判断"不在输入框里"，那个分支就永远不会命中（实测被用例抓出来）。
 * 返回类型上写着 `boolean`，就必须真的只返回 `true` / `false`。
 */
export function isTextEditingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    || (target instanceof HTMLElement && Boolean(target.isContentEditable))
}

/** Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y redo — unless a text field owns the keystroke. */
export function historyShortcut(event: KeyboardEvent): "undo" | "redo" | null {
  /**
   * `altKey` 与"焦点在输入框里"两条都必须挡住：少了前者，Alt+Ctrl+Z（某些布局上的输入法组合）
   * 会触发撤销；少了后者，用户在一个数值输入框里按 Ctrl+Z 会**撤销整篇文档的改动**，
   * 而不是他刚打进去的那几个字符 —— 那是会让人丢掉工作的那种 bug。
   */
  if (!(event.ctrlKey || event.metaKey) || event.altKey || isTextEditingTarget(event.target)) return null
  const key = event.key.toLowerCase()
  if (key === "z") return event.shiftKey ? "redo" : "undo"
  return key === "y" ? "redo" : null
}
