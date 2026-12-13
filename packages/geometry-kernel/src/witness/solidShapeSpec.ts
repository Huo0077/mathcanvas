/**
 * 形状数据化（S2；见 [立体图形覆盖扩宽设计] §3.1）：四层共用的形状描述：入口语法产出它、搜索层按它枚举候选、内核按它构造坐标、核验器按它核题设。
 */
import type { WitnessRelation } from "./constructors"

/** 图形族：`planar-figure`是裸的平面图形：一个环，每条边、每个角都由题面条件钉死。 */
export type SolidShapeFamily = "pyramid" | "prism" | "frustum" | "sphere-relation" | "planar-figure"

export type FreeScalarKind = "base-edge" | "base-angle" | "height" | "top-scale" | "radius"

export interface FreeScalar {
  /** 机器可读 id，会原样进 assumptions 给用户看。 */
  id: string
  kind: FreeScalarKind
  /** 这个标量作用在哪些点名上（例如 `["A","B"]`）。 */
  targets: string[]
  /** 候选值表：固定的小整数/小角度。**不要把 seed 的顺序写进来。** */
  candidates: number[]
}

/**
 * **底面上的派生点**（T4）：由底面自身的关系定出来的辅助点，**不是环顶点**。
 *
 * 本批只有一种来源：`diagonal-intersection`（`AC` 与 `BD` 的交点）。
 * 只加这一种，是因为**只有它有消费方**（Case 3 的 `PO ⊥ 底面`）——
 * 本文件的 YAGNI 约束写着"新增顶层字段必须先有一次对应的形状块落地"。
 */
export interface DerivedBasePoint {
  /** 这个派生点的点名（`O`）。 */
  name: string
  kind: "diagonal-intersection"
  /** 两条线，各两个点名；交点必须唯一且落在两条线段内部。 */
  lines: readonly [readonly [string, string], readonly [string, string]]
}

export interface SolidShapeSpec {
  family: SolidShapeFamily
  /** 底面环，按题面点名顺序。 */
  base: string[]
  /** 底面上的派生点：`AC 与 BD 相交于点 O` 这种"由底面的相交关系定出来的点"。 */
  derivedBasePoints?: readonly DerivedBasePoint[]
  /** 棱锥：顶点与垂足。 */
  apex?: { at: string; foot?: string }
  /** 棱柱 / 台体：顶面环。 */
  top?: string[]
  /** 已解析的题设关系（与既有 `WitnessRelation` 同一套）。 */
  relations: WitnessRelation[]
  freeScalars: FreeScalar[]
  /**
   * **斜棱柱的代表斜向**（S3）：侧棱与底面法向的夹角（度）。缺省 = 直棱柱（侧棱 ⊥ 底面）。
   *
   * 题面只说"斜"、没说斜多少 ⇒ 由入口层取一个**代表值**并写进假设（与"正 n 边形代表""菱形代表角"
   * 同一条口径）。这是本文件的 YAGNI 约束要求的那一次"顶层字段落地"：
   * **新增顶层字段必须先有一次对应的形状块落地**，斜棱柱就是那一次。
   */
  lateralTiltDegrees?: number
  /** 这个斜向是谁给的：题面明说 ⇒ `"stated"`；题面只说"斜"、没说斜多少 ⇒ `"representative"`（系统取的代表值）。 */
  lateralTiltSource?: "representative" | "stated"
}

/**
 * 编排层为某个自由标量**选定**的值：`id` 与 `freeScalars[].id` 对应。
 *
 * 放在 spec 旁边而不是散在各调用点：内核 `constructShapeFromSpec` 就是按这个契约把
 * "形状描述 + 取值"翻成构造请求的；id 对不上时它**明确拒绝**，不凭空取值。
 */
export interface ShapeScalarChoice {
  id: string
  value: number
}
