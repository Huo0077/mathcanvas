import { dotVector3, lengthVector3, subtractVector3, type Vector3 } from "../geometry3d"
import { canonicalPointName } from "../pointNames"
import { resolveDerivedBasePoints } from "./derivedBasePoints"
import { type ShapeScalarChoice, type SolidShapeSpec } from "./solidShapeSpec"
import { polygonResiduals } from "./residuals"
import {
  type WitnessRelation,
  type WitnessHeightSpec,
  type PyramidConstructRequest,
  type PrismConstructRequest,
  type FrustumConstructRequest,
  type WitnessConstructRequest,
  type WitnessConstructResult,
  DEGENERATE_TOLERANCE
} from "./witnessTypes"
import {
  validateNames,
  assembleCandidate,
  rejectFromDiagnostics,
  reject,
  isFiniteVector,
  polygonNormal,
  polygonDiameter,
  withPrimes,
  formatNumber
} from "./candidateAssembly"
import { deriveBasePolygon } from "./basePolygonDerivation"
import { deriveApexHeight } from "./apexHeightSolver"
import { constructPlanarWitness } from "./planarWitness"

export {
  type WitnessStatedValue,
  type WitnessPlaneTarget,
  type WitnessRelation,
  type WitnessHeightSpec,
  type WitnessApexSpec,
  type WitnessExtrusionSpec,
  type PyramidConstructRequest,
  type PrismConstructRequest,
  type FrustumConstructRequest,
  type PlanarFigureConstructRequest,
  type WitnessConstructRequest,
  type WitnessShapeCandidate,
  type WitnessConstructRejectionCode,
  type WitnessConstructRejection,
  type WitnessConstructResult
} from "./witnessTypes"
export {
  ratioParameterFor,
  namedRightTriangleBase,
  type RatioParameterRefusalCode,
  type RatioParameterResult
} from "./candidateAssembly"
export { hasEqualSideChain, rightTrapezoidEdges } from "./basePolygonDerivation"
export { constructPlanarWitness } from "./planarWitness"

export function constructWitnessShape(request: WitnessConstructRequest): WitnessConstructResult {
  if (!request || typeof request !== "object") return reject("invalid-input", "构造请求必须是一个对象。")
  if (!Array.isArray((request as { relations?: unknown }).relations)) {
    return reject("invalid-input", "构造请求的 relations 必须是数组。")
  }
  if (request.shape === "pyramid") return constructPyramidWitness(request)
  if (request.shape === "prism") return constructPrismWitness(request)
  if (request.shape === "frustum") return constructFrustumWitness(request)
  if (request.shape === "planar-figure") return constructPlanarWitness(request)
  return reject("invalid-input", `未知的图形族：${String((request as { shape?: unknown }).shape)}`)
}

/**
 * 高的来源**从 spec 自己的 relations 读回来**：题面点名 `PA=10` 这类定长侧棱时，
 * 编排层已经把它翻成 `segment-length`。于是**一份 spec 就够了** ——
 * 不必在 spec 之外再夹带一个 `WitnessHeightSpec`（那正是"同一个判断写两遍"的开端）。
 */
function heightSpecFromSpec(spec: SolidShapeSpec): WitnessHeightSpec {
  const apex = spec.apex?.at
  if (apex === undefined) return { kind: "free" }
  for (const relation of spec.relations) {
    if (relation.kind !== "segment-length" || typeof relation.value !== "number") continue
    const segment = relation.segments[0]
    if (segment === undefined || segment.length !== 2 || !segment.includes(apex)) continue
    const other = segment[0] === apex ? segment[1]! : segment[0]!
    return { kind: "lateral-edge", edge: [apex, other], length: relation.value }
  }
  /**
   * **二面角**（Task 13，2026-10-12）：题面给了二面角 ⇒ 高由它**求**，不是一个自由量。
   *
   * 这里原先只认"定长侧棱"，别的一律落到 `free` —— 于是**内核自己**那一支
   * `deriveApexHeight` 的 `dihedral` 分支（连它的单测都在）在整条产品路径上**够不着**：
   * 编排层就算把二面角翻成了 `dihedral` 关系，这里也读不出来，高照样自由取。
   * 实测症状：题面写 45° 与写 60°，候选量出来**都是 45.000**（高是那条自由标量给的）。
   */
  for (const relation of spec.relations) {
    if (relation.kind !== "dihedral") continue
    const plane = relation.segments.find((segment) => segment.includes(apex))
    if (plane === undefined) continue
    return { kind: "dihedral", angleRelation: plane.join("") }
  }
  return { kind: "free" }
}

/** 棱柱：题面点名的那条侧棱长度（`AA′=5`），`null` = 自由。 */
function statedLateralHeight(spec: SolidShapeSpec): number | null {
  const top = spec.top?.[0]
  if (top === undefined) return null
  for (const relation of spec.relations) {
    if (relation.kind !== "segment-length" || typeof relation.value !== "number") continue
    if ((relation.segments[0] ?? []).includes(top)) return relation.value
  }
  return null
}

/**
 * **题面有没有定住"高"**（棱锥看顶点那条定长侧棱，棱柱看侧棱长度）。
 *
 * 导出它是为了让**编排层**能问同一个问题（决定要不要把 `height` 列成自由标量），
 * 而不是各自再写一遍"`relations` 里有没有包含顶点的 `segment-length`" ——
 * 那正是本仓最忌讳的"同一个判断写两遍，然后两处慢慢分叉"。
 */
export function shapeHeightIsFree(spec: SolidShapeSpec): boolean {
  return spec.top !== undefined ? statedLateralHeight(spec) === null : heightSpecFromSpec(spec).kind === "free"
}

/**
 * **按 `SolidShapeSpec` 构造**（S2.1 内核侧）。
 *
 * 编排层从此只交两样东西：**形状描述**（spec）与**它替自由标量选定的值**（`ShapeScalarChoice`）。
 *
 * 为什么"取值 → 内核请求"这张翻译表**放在内核**：它整张都是内核自己的词汇
 * （`segment-length` 关系、`WitnessHeightSpec`、`WitnessExtrusionSpec` 的两种拉伸来源）。
 * 留在编排层等于让每个调用方各维护一份内核词汇表 —— 加一族形状就要改一遍，
 * 而设计 §3.2 的表里写着"加新形状时：**不改**"。
 *
 * 未知的标量 id **明确拒绝**（`invalid-input`），不凭空取值。
 */
export function constructShapeFromSpec(spec: SolidShapeSpec, choices: readonly ShapeScalarChoice[] = []): WitnessConstructResult {
  const relations: WitnessRelation[] = [...spec.relations]
  const chosen = new Map<string, number>()
  for (const choice of choices) {
    const scalar = spec.freeScalars.find((entry) => entry.id === choice.id)
    if (scalar === undefined) return reject("invalid-input", `自由标量 ${choice.id} 不在形状描述里，不能凭空取值。`, [...spec.base])
    chosen.set(scalar.id, choice.value)
    if (scalar.kind !== "base-edge") continue
    const [first, second] = scalar.targets
    if (first === undefined || second === undefined) {
      return reject("invalid-input", `底面边自由标量 ${scalar.id} 没有两个端点。`, [...spec.base])
    }
    relations.push({ kind: "segment-length", segments: [[first, second]], value: choice.value })
  }
  const heightScalar = spec.freeScalars.find((scalar) => scalar.kind === "height")
  const heightValue = heightScalar === undefined ? null : (chosen.get(heightScalar.id) ?? null)
  /**
   * **平面图形**（乙案 Task 3A）：这一族的坐标不在"底面 + 顶点 / 拉伸"那套词汇里，
   * 所以按 `family` 分派到自己的构造器。此前它落到下面那条棱锥支，
   * 被 `missing-apex` 拒掉（Task 3 第一步的探针读数，逐字如此）。
   */
  if (spec.family === "planar-figure") {
    return constructWitnessShape({ shape: "planar-figure", base: [...spec.base], relations })
  }
  if (spec.family === "prism") {
    /**
     * **直棱柱的拉伸是竖直向量**：题面写 `AA′⊥底面`，那正是"侧棱垂直于底面"的定义。
     * 内核的 `{kind:"points"}` 分支**按设计不可用**（底面顶点全在 z = 0，`to − from` 必落在底面内），
     * 所以这里只能给向量；高既没给定值又没扫到值时给 `{kind:"unknown"}` ——
     * 由本层**如实拒**成缺拉伸，而不是替题面猜一个高度。
     */
    const height = heightValue ?? statedLateralHeight(spec)
    /**
     * **题面已给的顶面点名原样交给构造器**（T2）：`spec.top` 是顶环时才传；
     * 只有 1 个名字的老写法（`derivePrismStructure` 读出的"那一条侧棱的顶面端点"）
     * 继续走 `withPrimes` 的默认命名 —— 两条语义不能混。
     */
    const declaredTop = spec.top !== undefined && spec.top.length === spec.base.length ? [...spec.top] : undefined
    if (height === null) {
      return constructWitnessShape({
        shape: "prism",
        base: [...spec.base],
        relations,
        extrusion: { kind: "unknown" },
        ...(declaredTop === undefined ? {} : { topNames: declaredTop })
      })
    }
    /**
     * **斜棱柱**（S3）：题面说"斜"，斜向由入口层给（`spec.lateralTiltDegrees`，代表值）。
     *
     * 侧棱长度 = 拉伸向量的**模长**（与直棱柱同一个"高"的口径），方向 = 竖直方向朝 **+x** 倾
     * 该角度 —— 朝哪边斜本身也是题面没说的自由度，取 +x 作代表。`undefined` = 直棱柱（原路径逐字不变）。
     */
    const tilt = spec.lateralTiltDegrees
    const vector = tilt === undefined
      ? { x: 0, y: 0, z: height }
      : { x: height * Math.sin((tilt * Math.PI) / 180), y: 0, z: height * Math.cos((tilt * Math.PI) / 180) }
    const constructed = constructWitnessShape({
      shape: "prism",
      base: [...spec.base],
      relations,
      extrusion: { kind: "vector", vector },
      ...(declaredTop === undefined ? {} : { topNames: declaredTop })
    })
    if (constructed.status !== "candidate" || tilt === undefined) return constructed
    /**
     * **代表斜向必须让用户看见**（与"系统自选"同一条纪律）：题面只说了"斜"，
     * 斜多少是系统定的 —— 写进 `freeValues`（那一列就是"系统替你定了什么"），不藏在代码里。
     *
     * **题面明说的倾角不算系统自选**（Task 13 边界，2026-10-14）：`lateralTiltSource === "stated"`
     * 时这一行**不写** —— 否则会把题面写明的条件谎报成"系统替你定的值"。
     */
    if (spec.lateralTiltSource === "stated") return constructed
    return {
      ...constructed,
      witness: {
        ...constructed.witness,
        freeValues: [`侧棱方向：题面只说「斜棱柱」，系统取代表斜向 —— 侧棱与底面法向成 ${formatNumber(tilt)}°、朝底面 +x 一侧倾斜。`, ...constructed.witness.freeValues]
      }
    }
  }
  if (spec.family === "frustum") {
    /**
     * **上下底的对应关系必须说得清**（S4.2）：题面给的顶环要能**逐一对应**到底环。
     *
     * 判据就是命名约定（`A′` 对应 `A`），与内核 `withPrimes` 派生顶面名的那条规则**同源**：
     * - 点数不同 ⇒ 说不清；
     * - 任一位对不上 ⇒ 说不清 —— **不按顺序硬配**。硬配正是"默认按顺序对应"那个老毛病：
     *   它会把 `ABCD-A′C′B′D′` 这种题面画成一张顶环错配的图，而且看起来还挺像那么回事。
     *
     * 说不清就**明确拒绝**，让用户看清是"名字对不上"，而不是给一张错图。
     */
    const declaredTop = spec.top
    if (declaredTop !== undefined) {
      if (declaredTop.length !== spec.base.length) {
        return reject(
          "unsupported-base-shape",
          `台体的顶环 ${declaredTop.join("、")} 与底环 ${spec.base.join("、")} 点数不同，上下底对应关系说不清。`,
          [...spec.base, ...declaredTop]
        )
      }
      for (const [index, name] of declaredTop.entries()) {
        const foot = spec.base[index]
        if (foot === undefined || canonicalPointName(name) !== `${canonicalPointName(foot)}′`) {
          return reject(
            "unsupported-base-shape",
            `台体顶面点名 ${name} 与底面点名 ${String(foot)} 对不上（约定是 ${String(foot)}′ 对应 ${String(foot)}）：本层不按顺序硬配。`,
            [...spec.base, ...declaredTop]
          )
        }
      }
    }
    /**
     * 台体的**高只从自由标量取**。题面若点名侧棱长度（`AA′=5`），那个长度**不等于高** ——
     * 侧棱还带水平分量（`√(h² + (1−k)²r²)`），要与相似比联立才能解出高。
     * 本批不做这个联立，于是**如实拒绝**，绝不把侧棱长当成高用（那会画出一个错的台体还自称通过）。
     */
    if (statedLateralHeight(spec) !== null) {
      return reject("unsupported-base-shape", "台体这一批不收「给定侧棱长度」的题面：侧棱长与高、相似比是联立关系，本层不做这个求解。", [...spec.base])
    }
    const ratioScalar = spec.freeScalars.find((scalar) => scalar.kind === "top-scale")
    const ratio = ratioScalar === undefined ? null : (chosen.get(ratioScalar.id) ?? null)
    if (ratio === null) return reject("missing-extrusion", "台体的相似比未由编排层给出：首批不做通用猜测。", [...spec.base])
    if (heightValue === null) return reject("missing-extrusion", "台体的高未由编排层给出：首批不做通用猜测。", [...spec.base])
    return constructFrustumWitness({
      shape: "frustum",
      base: [...spec.base],
      relations,
      extrusion: { kind: "vector", vector: { x: 0, y: 0, z: heightValue } },
      scale: ratio
    })
  }
  const apex = spec.apex
  if (apex === undefined) return reject("missing-apex", "棱锥的形状描述里没有顶点。", [...spec.base])
  const stated = heightSpecFromSpec(spec)
  const height: WitnessHeightSpec = heightValue === null || stated.kind !== "free" ? stated : { kind: "free", value: heightValue }
  return constructWitnessShape({
    shape: "pyramid",
    base: [...spec.base],
    apex: { at: apex.at, foot: apex.foot ?? spec.base[0] ?? apex.at, height },
    relations,
    ...(spec.derivedBasePoints === undefined ? {} : { derivedBasePoints: spec.derivedBasePoints })
  })
}

export function constructPyramidWitness(request: PyramidConstructRequest): WitnessConstructResult {
  const base = validateNames(request.base, "底面")
  if (base.status === "rejected") return base
  if (!Array.isArray(request.relations)) {
    return reject("invalid-input", "棱锥请求的 relations 必须是数组。", base.names)
  }
  if (!request.apex || typeof request.apex.at !== "string" || request.apex.at.length === 0) {
    return reject("missing-apex", "棱锥题面点名了顶点，但请求里没有给出顶点名。")
  }
  const apexName = request.apex.at
  if (base.names.includes(apexName)) {
    return reject("duplicate-name", `顶点 ${apexName} 与底面顶点重名，无法区分。`, [apexName])
  }
  const foot = request.apex.foot ?? base.names[0]

  const derived = deriveBasePolygon(base.names, request.relations)
  if (derived.status === "rejected") return derived
  const baseResiduals = polygonResiduals(derived.polygon)
  if (baseResiduals.diagnostics.length > 0) return rejectFromDiagnostics(baseResiduals.diagnostics, base.names)
  /**
   * **底面上的派生点**（T4）：先解底面，再解派生点，最后才放顶点 —— 顺序不能反。
   * 派生点由底面坐标算出（不是题面给的数），所以"底面错了"必须先在底面那一层被拒。
   */
  const derivedPoints = resolveDerivedBasePoints({
    baseNames: base.names,
    basePoints: derived.polygon,
    definitions: request.derivedBasePoints ?? []
  })
  if (derivedPoints.status === "rejected") return reject(derivedPoints.code, derivedPoints.message, derivedPoints.points)
  const footIsDerived = derivedPoints.points.find((point) => point.name === foot)
  if (!base.names.includes(foot) && footIsDerived === undefined) {
    return reject("missing-height-reference", `垂足 ${foot} 既不是底面环上的点名顶点，也不是本题解出的底面派生点。`, [foot])
  }
  const knownPoints = new Map<string, Vector3>()
  for (const [index, name] of base.names.entries()) knownPoints.set(name, derived.polygon[index]!)
  for (const point of derivedPoints.points) knownPoints.set(point.name, point.point)
  const footPoint = knownPoints.get(foot)!

  const height = deriveApexHeight({
    apexName,
    foot,
    footPoint,
    knownPoints,
    heightSpec: request.apex.height ?? { kind: "free" },
    relations: request.relations,
    base: derived.polygon,
    baseNames: base.names
  })
  if (height.status === "rejected") return height
  const { value: heightValue, note: heightNote, assumed: heightAssumed, derived: heightDerived } = height

  const apexPoint: Vector3 = { x: footPoint.x, y: footPoint.y, z: footPoint.z + heightValue }

  /**
   * 用户可见文案必须**如实**说明高是怎么来的（复核 round 1 Important 1 + round 2 Minor D）。
   *
   * 三路各说各的：
   * - `free`：系统自选示例值；
   * - `fixed`：**题面直接给定**（没有任何求解 —— 早先它被归进"由题面条件解析求出"，不实）；
   * - `dihedral`：**有界求根**，不是解析闭式（早先这里一律写"解析求出"，把数值求根说成解析求解）。
   * - `lateral-edge`：解析闭式 `h = √(L² − d²)`。
   */
  const heightOrigin = heightAssumed
    ? "（系统自选示例值）"
    : heightDerived === "dihedral"
      ? `（按题面二面角对内核的二面角度量做有界求根求出，非解析闭式${heightNote ? `；${heightNote}` : ""}）`
      : heightDerived === "planar-angle"
        ? `（按题面点名的角对内核自己的角度量做有界求根求出，非解析闭式${heightNote ? `；${heightNote}` : ""}）`
        : heightDerived === "lateral-edge"
          ? "（由题面的侧棱长度解析求出）"
          : "（题面直接给定）"

  return assembleCandidate({
    baseNames: base.names,
    basePoints: derived.polygon,
    extraNames: [apexName],
    extraPoints: [apexPoint],
    apex: true,
    freeValues: [...derived.freeValues, ...(heightNote ? [heightNote] : [])],
    assumptions: [
      ...derived.assumptions,
      ...derivedPoints.assumptions,
      `顶点 ${apexName} 取在垂足 ${foot} 正上方、高 ${formatNumber(heightValue)}${heightOrigin}。`
    ],
    ...(derivedPoints.points.length > 0 ? { auxiliaryPoints: derivedPoints.points } : {}),
    relations: request.relations
  })
}
export function constructPrismWitness(request: PrismConstructRequest): WitnessConstructResult {
  const base = validateNames(request.base, "底面")
  if (base.status === "rejected") return base
  if (!Array.isArray(request.relations)) {
    return reject("invalid-input", "棱柱请求的 relations 必须是数组。", base.names)
  }

  /**
   * 拉伸向量的守卫**先于**底面解析：题面根本没给拉伸向量时，"底面是什么形状"还不是问题，
   * 先报 `missing-extrusion` 才是准确的理由（否则一条无关的 `unsupported-base-shape` 会把它盖掉）。
   */
  const extrusionSpec = request.extrusion
  if (!extrusionSpec || extrusionSpec.kind === "unknown") {
    return reject(
      "missing-extrusion",
      "棱柱的拉伸向量未由题面给出：首批不做通用猜测，交给编排层的有界网格决定。",
      base.names
    )
  }
  /**
   * 字段守卫（复核 round 1 Important 2）：类型合法但 `vector` 缺失 / 不是向量时，
   * 直接交给 `isFiniteVector` 会抛 `TypeError` —— 而本模块的契约是"拒绝是值不是异常"。
   */
  if (extrusionSpec.kind === "vector") {
    const maybeVector = (extrusionSpec as { vector?: unknown }).vector
    if (!maybeVector || typeof maybeVector !== "object" || !isFiniteVector(maybeVector as Vector3)) {
      return reject("invalid-input", "拉伸向量 spec 缺少有限的 vector 字段。", base.names)
    }
  }

  const derived = deriveBasePolygon(base.names, request.relations)
  if (derived.status === "rejected") return derived
  const baseResiduals = polygonResiduals(derived.polygon)
  if (baseResiduals.diagnostics.length > 0) return rejectFromDiagnostics(baseResiduals.diagnostics, base.names)

  let vector: Vector3
  if (extrusionSpec.kind === "vector") {
    vector = extrusionSpec.vector
  } else {
    if (!base.names.includes(extrusionSpec.from) || !base.names.includes(extrusionSpec.to)) {
      return reject("missing-height-reference", `拉伸向量的端点 ${extrusionSpec.from} / ${extrusionSpec.to} 不是底面环上的点名顶点。`, [extrusionSpec.from, extrusionSpec.to])
    }
    vector = subtractVector3(derived.polygon[base.names.indexOf(extrusionSpec.to)], derived.polygon[base.names.indexOf(extrusionSpec.from)])
  }
  if (!isFiniteVector(vector)) return reject("non-finite-value", "拉伸向量的分量必须是有限数值。", base.names)

  const normal = polygonNormal(derived.polygon)
  if (!normal) return reject("degenerate-base", "底面没有非零面积的平面法向，拉不出实体。", base.names)
  const vectorLength = lengthVector3(vector)
  const scale = Math.max(polygonDiameter(derived.polygon), vectorLength)
  if (vectorLength <= scale * DEGENERATE_TOLERANCE) {
    return reject("degenerate-extrusion", `拉伸向量长度为 ${vectorLength}，拉不出实体。`, base.names)
  }
  if (Math.abs(dotVector3(vector, normal)) <= DEGENERATE_TOLERANCE * vectorLength * lengthVector3(normal)) {
    return reject("degenerate-extrusion", "拉伸向量平行于底面，得到的是零体积平片而不是棱柱。", base.names)
  }

  /**
   * 顶面**严格**是底面的平移：`T_i = B_i + v`。不加任何"错开"偏移 ——
   * 棱柱的定义就是全等平移，偏移会同时破坏 `T_i = B_i + v` 与"底棱 ∥ 顶棱且等长"。
   * "顶面顶点恰好与别处重合"这种退化由 `residuals.ts` 的边长 / 长宽比判据兜住。
   */
  const topPoints = derived.polygon.map((point) => ({
    x: point.x + vector.x,
    y: point.y + vector.y,
    z: point.z + vector.z
  }))

  /**
   * **造不出顶面点名就明确拒绝**（不是硬拼一个词表外的名字）。
   *
   * 走到这里意味着底面点名把该字母的一层与两层后缀**全占满了** —— 罕见，但一旦发生，
   * 硬拼 `A′2` 这种名字的后果是核验器判整张表不可靠、用户拿到一张永远核验不了的图。
   * 明确拒绝好过那样。
   *
   * **题面已给顶面点名时用题面的**（T2）：`ABC-A₁B₁C₁` 就必须造出 `A₁B₁C₁`，
   * 不能用默认 `A′` 覆盖它。对应关系（同一个后缀）由调用方校验，这里再守一次长度与重名。
   */
  const declaredTop = request.topNames
  if (declaredTop !== undefined) {
    if (declaredTop.length !== base.names.length) {
      return reject(
        "invalid-input",
        `题面给的顶面点名 ${declaredTop.join("、")} 与底环 ${base.names.join("、")} 点数不同，说不清对应关系。`,
        [...base.names, ...declaredTop]
      )
    }
    const seen = new Set(base.names.map((name) => canonicalPointName(name)))
    for (const name of declaredTop) {
      const canonical = canonicalPointName(name)
      if (seen.has(canonical)) {
        return reject("duplicate-name", `顶面点名 ${name} 与底面点名重名，无法区分。`, [...base.names, ...declaredTop])
      }
      seen.add(canonical)
    }
  }
  const extraNames = declaredTop === undefined ? withPrimes(base.names) : [...declaredTop]
  if (extraNames === null) {
    return reject(
      "unsupported-base-shape",
      `底面点名 ${base.names.join("、")} 占满了可用的后缀组合（一个字母 + 至多两个后缀），顶面无法在不重名的前提下命名。`,
      [...base.names]
    )
  }

  return assembleCandidate({
    baseNames: base.names,
    basePoints: derived.polygon,
    extraNames,
    extraPoints: topPoints,
    apex: false,
    freeValues: derived.freeValues,
    assumptions: [
      ...derived.assumptions,
      `顶面由底面沿向量 (${formatNumber(vector.x)}, ${formatNumber(vector.y)}, ${formatNumber(vector.z)}) 平移得到（棱柱定义）。`
    ],
    relations: request.relations
  })
}

/**
 * **台体**（S4）：把棱柱的"纯平移"换成"**按质心相似缩小 + 平移**"。
 *
 * 与棱柱共用同一套守卫（拉伸向量先于底面判、退化判据、顶面命名的词表纪律），只多一条台体自己的：
 * **相似比必须严格落在 `(0, 1)` 内** —— `1` 是棱柱、`0` 是棱锥顶点，两个端点都**不是**台体。
 *
 * 相似中心取**质心**而不是环首点：换一个环首不应该改变这张图（同一个台体）。
 */
export function constructFrustumWitness(request: FrustumConstructRequest): WitnessConstructResult {
  const base = validateNames(request.base, "底面")
  if (base.status === "rejected") return base
  if (!Array.isArray(request.relations)) {
    return reject("invalid-input", "台体请求的 relations 必须是数组。", base.names)
  }
  const ratio = request.scale
  if (typeof ratio !== "number" || !Number.isFinite(ratio) || !(ratio > 0) || !(ratio < 1)) {
    return reject(
      "invalid-input",
      `台体的相似比必须严格在 (0, 1) 内（收到 ${String(ratio)}）：1 是棱柱、0 是棱锥顶点，两个端点都不是台体。`,
      base.names
    )
  }
  const extrusionSpec = request.extrusion
  if (!extrusionSpec || extrusionSpec.kind === "unknown") {
    return reject("missing-extrusion", "台体的高未由题面给出：首批不做通用猜测，交给编排层的有界网格决定。", base.names)
  }
  if (extrusionSpec.kind === "vector") {
    const maybeVector = (extrusionSpec as { vector?: unknown }).vector
    if (!maybeVector || typeof maybeVector !== "object" || !isFiniteVector(maybeVector as Vector3)) {
      return reject("invalid-input", "拉伸向量 spec 缺少有限的 vector 字段。", base.names)
    }
  }

  const derived = deriveBasePolygon(base.names, request.relations)
  if (derived.status === "rejected") return derived
  const baseResiduals = polygonResiduals(derived.polygon)
  if (baseResiduals.diagnostics.length > 0) return rejectFromDiagnostics(baseResiduals.diagnostics, base.names)

  if (extrusionSpec.kind !== "vector") {
    /**
     * 台体**不收** `{kind:"points"}`：那两个端点都在底面环上，而内核把底面一律建在 z = 0，
     * 差向量必落在底面内 —— 与棱柱那条"首批边界"同源。如实拒绝，不猜一个高。
     */
    return reject("unsupported-base-shape", "台体的高需要编排层给出向量：`{kind:\"points\"}` 的两个端点都在底面环上，差向量落在底面内。", base.names)
  }
  const vector = extrusionSpec.vector
  if (!isFiniteVector(vector)) return reject("non-finite-value", "拉伸向量的分量必须是有限数值。", base.names)
  const normal = polygonNormal(derived.polygon)
  if (!normal) return reject("degenerate-base", "底面没有非零面积的平面法向，拉不出实体。", base.names)
  const vectorLength = lengthVector3(vector)
  const diameter = Math.max(polygonDiameter(derived.polygon), vectorLength)
  if (vectorLength <= diameter * DEGENERATE_TOLERANCE) {
    return reject("degenerate-extrusion", `台体的高为 ${vectorLength}：两底重合，不是台体。`, base.names)
  }
  if (Math.abs(dotVector3(vector, normal)) <= DEGENERATE_TOLERANCE * vectorLength * lengthVector3(normal)) {
    return reject("degenerate-extrusion", "拉伸向量平行于底面：台体的两底必须平行且不共面。", base.names)
  }

  const count = derived.polygon.length
  const sums = derived.polygon.reduce<Vector3>((total, point) => ({ x: total.x + point.x, y: total.y + point.y, z: total.z + point.z }), { x: 0, y: 0, z: 0 })
  const centroid: Vector3 = { x: sums.x / count, y: sums.y / count, z: sums.z / count }
  const extraPoints = derived.polygon.map((point) => ({
    x: centroid.x + (point.x - centroid.x) * ratio + vector.x,
    y: centroid.y + (point.y - centroid.y) * ratio + vector.y,
    z: centroid.z + (point.z - centroid.z) * ratio + vector.z
  }))

  const extraNames = withPrimes(base.names)
  if (extraNames === null) {
    return reject(
      "unsupported-base-shape",
      `底面点名 ${base.names.join("、")} 占满了可用的后缀组合（一个字母 + 至多两个后缀），顶面无法在不重名的前提下命名。`,
      [...base.names]
    )
  }

  return assembleCandidate({
    baseNames: base.names,
    basePoints: derived.polygon,
    extraNames,
    extraPoints,
    apex: false,
    freeValues: derived.freeValues,
    assumptions: [
      ...derived.assumptions,
      `顶面是底面按**质心**相似缩小 ${formatNumber(ratio)} 倍、再沿向量 (${formatNumber(vector.x)}, ${formatNumber(vector.y)}, ${formatNumber(vector.z)}) 平移得到的平行截面（台体定义）。`
    ],
    relations: request.relations
  })
}
