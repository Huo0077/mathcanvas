/**
 * 投影器与矢量/HTML 导出器均无法直接写出的图元类型集合（单真源，供 `exportService` 与 `htmlExporter` 共用）。
 */
const UNEXPORTABLE_TYPES = new Set([
  "connection",
  "locus",
  "intersectionSet",
  "analysisSet",
  "intersectionLine",
  "intersectionFace",
  "intersectionPoint3",
  "section",
  "intersectionSolid"
])

export function isUnexportableType(type: string): boolean {
  return UNEXPORTABLE_TYPES.has(type)
}
