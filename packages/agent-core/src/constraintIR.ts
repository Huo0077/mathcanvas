import type { Circle3Primitive, ConstraintSpec, ConstraintType, GeometryDocument, Plane3Primitive, PrimitiveSpec } from "@draw/dsl"
import { constraintResidual3, rankRows } from "@draw/geometry-kernel"

/**
 * 约束 IR 与自由度诊断：所以自由度不是"解出来"的，而是算出来的：把文档里每个显式自由参数当成一根坐标轴，
 * 用现有内核的残差函数对参数做一次数值微分，得到约束映射的雅可比 `J`，于是。
 */

export interface FreeDegreesObject {
  id: string
  kind: string
  /** 这个对象自带的标量参数个数（自由点 = 3）。派生对象为 0，不进列表。 */
  dof: number
}

export interface ConstraintResidual {
  constraintId: string
  /** 约束种类（`ConstraintSpec.type`）。 */
  subject: string
  /** 残差；能算出来时恒为非负。 */
  residual: number
  /** 是否**超出容差**。与"不支持"是两件事：冲突是一个结论，不支持是没有判据。 */
  conflict: boolean
}

export interface UnsupportedConstraint {
  constraintId: string
  reason: string
}

export interface FreeDegreesReport {
  /** 全部显式标量参数个数（点的坐标、圆的参数……）。 */
  totalDof: number
  /** 整体平移/旋转的自由度（不改变形状的那些）。 */
  gaugeDof: number
  /** 约束独立压掉的自由度 = `rank(J)`。 */
  constraintDof: number
  /** 剩下的自由度；`0` = 形状刚性。 */
  residualDof: number
  /** 逐对象的参数个数（只列有参数的）。 */
  objects: FreeDegreesObject[]
  /** 逐条**有判据**的约束残差（与 `constraints` 里的顺序一致）。 */
  residuals: ConstraintResidual[]
  /** 残差超容差的约束 id。 */
  conflicts: string[]
  /** 内核没有空间判据、或点名对不上的约束（**不是**"已满足"）。 */
  unsupported: UnsupportedConstraint[]
  /** 有判据的约束条数。 */
  supported: number
}

const DEFAULT_TOLERANCE = 1e-6
/** 数值微分的步长：1e-6 与各处的残差容差同量级，一阶差分仍然稳定。 */
const DERIVATIVE_STEP = 1e-6

/** 内核**没有空间判据**的约束：`coincident` 是平面（2D）约束，`constraintResidual3` 对它恒返回 null。 */
const NO_SPATIAL_JUDGE: ReadonlySet<ConstraintType> = new Set<ConstraintType>(["coincident"])

interface ScalarParameter {
  primitiveId: string
  /** 该图元在 `document.primitives` 里的下标（避免每次都 `find`）。 */
  ownerIndex: number
  get: (primitive: PrimitiveSpec) => number
  set: (primitive: PrimitiveSpec, value: number) => void
}

function numberAt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : Number.NaN
}

/** 一个空间点的**自身参数个数**：绑定决定它还有多少能动的量（自由点 3、线上点 1……）。 */
function pointDof(primitive: Extract<PrimitiveSpec, { type: "point3" }>): number {
  const binding = primitive.binding
  if (binding === undefined || binding.kind === "free") return 3
  if (binding.kind === "onLine" || binding.kind === "onHost") return 1
  if (binding.kind === "onPlane" || binding.kind === "onFace" || binding.kind === "onSurface") return 2
  if (binding.kind === "inSolid") return 3
  // derived：坐标由来源算出，本版不展开来源 → 不计参数。
  return 0
}

/**
 * 一个平面点（`type: "point"`）的参数个数。与 `pointDof` 同构，但 `PointBinding`只有三支：`free |
 * onPath | derived`。
 */
function planarPointDof(primitive: Extract<PrimitiveSpec, { type: "point" }>): number {
  const binding = primitive.binding
  if (binding === undefined || binding.kind === "free") return 2
  if (binding.kind === "onPath") return 1
  // derived：坐标由来源算出，本版不展开来源 → 不计参数（与 `pointDof` 的 derived 同义）。
  return 0
}

/**
 * 可扰动的标量参数。只列显式参数化的量，而且只列绑定真正留下的那些量： 自由点 3 个坐标轴、线上/宿主上的点 1 个、面上/曲面上的点 2 个（派生点 0 个）； 圆的
 * `center/normal/radius`；平面点法式的 `normal.*`。
 */
function parametersOf(primitive: PrimitiveSpec, ownerIndex: number): ScalarParameter[] {
  const at = (key: string): ScalarParameter => ({
    primitiveId: primitive.id,
    ownerIndex,
    get: (current) => numberAt((current as unknown as Record<string, unknown>)[key]),
    set: (current, value) => { (current as unknown as Record<string, number>)[key] = value }
  })
  const positionAt = (axis: "x" | "y" | "z"): ScalarParameter => ({
    primitiveId: primitive.id,
    ownerIndex,
    get: (current) => numberAt((current as Extract<PrimitiveSpec, { type: "point3" }>).position[axis]),
    set: (current, value) => { (current as Extract<PrimitiveSpec, { type: "point3" }>).position[axis] = value }
  })
  const vectorAt = (owner: "center" | "normal", axis: "x" | "y" | "z"): ScalarParameter => ({
    primitiveId: primitive.id,
    ownerIndex,
    get: (current) => {
      const holder = (current as Circle3Primitive | Plane3Primitive) as unknown as { center?: Record<string, number>; normal?: Record<string, number> }
      const vector = owner === "center" ? holder.center : holder.normal
      return vector === undefined ? Number.NaN : numberAt(vector[axis])
    },
    set: (current, value) => {
      const holder = (current as Circle3Primitive | Plane3Primitive) as unknown as { center?: Record<string, number>; normal?: Record<string, number> }
      const vector = owner === "center" ? holder.center : holder.normal
      if (vector !== undefined) vector[axis] = value
    }
  })

  // 暴露的轴数 = 绑定的自由度（自由点 3、线上点 1、面上点 2、派生点 0）——
  // 与 `dofOf` 共用同一个 `pointDof`，所以"逐对象报的数"与"雅可比扰动的轴"不可能分叉。
  if (primitive.type === "point3") return [positionAt("x"), positionAt("y"), positionAt("z")].slice(0, pointDof(primitive))
  // 2D 点同一条纪律：按**绑定的种类**取轴（自由 2、轨道上 1、派生 0），
  // **不按"有没有 binding"** —— 存在性分叉会把显式 `{kind:"free"}` 的自由点报成 1。
  if (primitive.type === "point") return [at("x"), at("y")].slice(0, planarPointDof(primitive))
  if (primitive.type === "circle3") {
    return [
      vectorAt("center", "x"), vectorAt("center", "y"), vectorAt("center", "z"),
      vectorAt("normal", "x"), vectorAt("normal", "y"), vectorAt("normal", "z"),
      at("radius")
    ]
  }
  // 平面点法式：法向是显式参数（三个分量里有两个独立方向，有限差分自己会判出来）。
  // 三点式平面的坐标在它引用的点里，这里不重复计。
  if (primitive.type === "plane3") {
    return primitive.definition.kind === "pointNormal"
      ? [vectorAt("normal", "x"), vectorAt("normal", "y"), vectorAt("normal", "z")]
      : []
  }
  return []
}

/** 逐对象的参数个数（与 `parametersOf` 同源：两处各算一次必然分叉）。 */
function dofOf(primitive: PrimitiveSpec, ownerIndex: number): number {
  return parametersOf(primitive, ownerIndex).length
}

/**
 * 规范自由度：整体平移与旋转**不改变形状**，所以它们不算"还没定的形状自由度"。
 *
 * 按构型定（不是"每点 3"）：0 个不同点 → 0；1 个 → 3（只剩平移，那个点自身的 3 个
 * 自由度已经被平移全部吃掉）；≥2 个 → 6（3 平移 + 3 旋转）。
 */
function gaugeDofOf(document: GeometryDocument): number {
  const distinct = new Set(document.primitives.flatMap((primitive) => primitive.type === "point3"
    ? [`${primitive.position.x},${primitive.position.y},${primitive.position.z}`]
    : []))
  if (distinct.size === 0) return 0
  return distinct.size === 1 ? 3 : 6
}

/**
 * 数值雅可比的一行：逐参数做**前向差分**，每次只扰动一个分量、随后立刻还原。
 *
 * 关键性质：**只改参数，不重建文档**。重建会让手工构造的引用（例如 `newPrism` 里
 * "闭包共享的数组"）与文档里的 id 脱钩，于是"算不出来"被误报成一条冲突。
 */
function jacobianRow(
  document: GeometryDocument,
  constraint: ConstraintSpec,
  parameters: readonly ScalarParameter[],
  baseline: number
): number[] {
  return parameters.map((parameter) => {
    const owner = document.primitives[parameter.ownerIndex]
    if (owner === undefined) return 0
    const original = parameter.get(owner)
    if (!Number.isFinite(original)) return 0
    try {
      parameter.set(owner, original + DERIVATIVE_STEP)
      const perturbed = constraintResidual3(constraint, document.primitives)
      return perturbed === null ? 0 : (perturbed - baseline) / DERIVATIVE_STEP
    } finally {
      // **还原放在 `finally`**：内核若对某种输入抛异常，"诊断把文档改了"会成为
      // 一个只在异常路径上出现的隐性破坏（调用方拿回的是被扰动过的坐标）。
      parameter.set(owner, original)
    }
  })
}

/**
 * 秩（Gram–Schmidt，带绝对阈值）。返回的就是**独立约束个数**。
 *
 * **实现搬到了内核的 `linear-algebra.ts`（`rankRows`）**：N3 的拖动层要算同一件事
 * （"这组约束还剩几个方向没被压掉"），两处各写一份 Gram–Schmidt 就是"同一个判断写两遍"——
 * 而那两处一旦容差不同，就会出现"同一组几何、两个不同的自由度"。搬走之后这里只留调用。
 */

/**
 * **自由度诊断**（N1 的出口）。
 *
 * @param document 候选/当前文档。**只读**：扰动都会还原（`jacobianRow` 里逐个还原）。
 * @param constraints 文档里的空间约束（`GeometryDocument.constraints`）。
 * @param tolerance 残差容差；缺省 `1e-6`（与内核 `diagnoseConstraint3` 的默认值一致）。
 */
export function reportFreeDegrees(document: GeometryDocument, constraints: readonly ConstraintSpec[], tolerance = DEFAULT_TOLERANCE): FreeDegreesReport {
  const perPrimitive = document.primitives.map((primitive, index) => parametersOf(primitive, index))
  const parameters = perPrimitive.flat()
  const objects: FreeDegreesObject[] = document.primitives
    .map((primitive, index) => ({ id: primitive.id, kind: primitive.type, dof: dofOf(primitive, index) }))
    .filter((entry) => entry.dof > 0)

  const known = new Set(document.primitives.map((primitive) => primitive.id))
  const residuals: ConstraintResidual[] = []
  const supported: ConstraintSpec[] = []
  const unsupported: UnsupportedConstraint[] = []
  for (const constraint of constraints) {
    if (NO_SPATIAL_JUDGE.has(constraint.type)) {
      unsupported.push({ constraintId: constraint.id, reason: `内核没有 ${constraint.type} 的空间判据（它是平面约束），没有核验过。` })
      continue
    }
    const missing = constraint.targets.filter((target) => !known.has(target))
    if (missing.length > 0) {
      unsupported.push({ constraintId: constraint.id, reason: `点名 ${missing.join("、")} 在这份文档里不存在，无法核验（不是“已满足”）。` })
      continue
    }
    const residual = constraintResidual3(constraint, document.primitives)
    if (residual === null) {
      unsupported.push({ constraintId: constraint.id, reason: "点名都取到了，但这组几何退化（例如两点重合或方向为零），残差算不出来。" })
      continue
    }
    supported.push(constraint)
    residuals.push({
      constraintId: constraint.id,
      subject: constraint.type,
      residual,
      // 阈值取"调用方给的容差"与"这条约束自己的容差"里更宽的那个（内核的判据同义）。
      conflict: residual > Math.max(tolerance, constraint.tolerance ?? 0)
    })
  }

  const rows = supported.map((constraint) => {
    const baseline = constraintResidual3(constraint, document.primitives)
    return baseline === null ? [] : jacobianRow(document, constraint, parameters, baseline)
  })
  const constraintDof = rankRows(rows).rank
  const totalDof = parameters.length
  const gaugeDof = gaugeDofOf(document)
  return {
    totalDof,
    gaugeDof,
    constraintDof,
    residualDof: Math.max(0, totalDof - gaugeDof - constraintDof),
    objects,
    residuals,
    conflicts: residuals.filter((entry) => entry.conflict).map((entry) => entry.constraintId),
    unsupported,
    supported: supported.length
  }
}
