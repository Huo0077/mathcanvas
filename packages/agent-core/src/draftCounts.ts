import type { GeometryDocument, PrimitiveSpec } from "@draw/dsl"

import { isDerivedPrimitive, isTessellationPrimitive } from "./derivedPrimitives"

/** 草稿预览的对象计数：计划要求预览与确认面板都如实显示"用户 / 派生 / 内部"三类各多少。 */

export interface DraftObjectCounts {
  /** 用户可直接编辑的对象（可见）。 */
  user: number
  /** 隐藏的用户对象：文档里有，确认后画布上看不见。 */
  hidden: number
  /** 由别的对象算出来的对象。 */
  derived: number
  /** 圆类实体多边形近似的内部细节（细分顶点与母线）。 */
  internal: number
  /** 文档里的图元总数，供预览做"改动大小"的说明。 */
  total: number
}

/** 与 `apps/web/src/primitiveVisibility.ts` 同一判据（agent-core 不能依赖 app 包）。 */
function isVisible(primitive: PrimitiveSpec): boolean {
  return primitive.visible !== false
}

/**
 * 统计一份候选文档。**派生且隐藏**的对象算 `derived` 而不是 `hidden`：
 * 分类问的是"它是什么"，隐藏只是一个开关；把两者混在一起会让"有多少个我改不了的对象"失真。
 */
export function countDraftObjects(document: GeometryDocument): DraftObjectCounts {
  let user = 0
  let hidden = 0
  let derived = 0
  let internal = 0
  for (const primitive of document.primitives) {
    if (isTessellationPrimitive(primitive)) {
      internal += 1
      continue
    }
    if (isDerivedPrimitive(primitive)) {
      derived += 1
      continue
    }
    if (isVisible(primitive)) user += 1
    else hidden += 1
  }
  return { user, hidden, derived, internal, total: document.primitives.length }
}
