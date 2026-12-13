import { ACTIONS, type ActionSpec } from "./actionRegistry"
import { isPlainObject, MAX_DEPTH } from "./plainObject"
import type { ParseError } from "./contracts"

export { isPlainObject, MAX_DEPTH }

/**
 * 运行时校验的基础读取层：这里全是"把 `unknown` 收敛成一个具体形状"的小函数：有限数、有界字符串 /
 * 数组、平面与空间坐标、作用域引用、字段白名单。
 */

/// 上限：一条字符串、一个数组、一次计划里的动作数、规范化哈希的递归深度。
export const MAX_STRING = 512
export const MAX_ARRAY = 32
export const MAX_ACTIONS = 32

// ---------------------------------------------------------------- 错误与基础校验

export function fail(code: string, path: string, detail: string): ParseError {
  return { code, path, detail }
}

/** 有限数检查：`NaN` / `±Infinity` 一律拒绝（非有限数会污染几何内核）。 */
export function finiteNumber(value: unknown, path: string, errors: ParseError[]): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    errors.push(fail("non_finite_number", path, "expected a finite number"))
    return null
  }
  return value
}

/**
 * Unicode 空白与零宽/不可见占位字符（`\u200B`–`\u200D` / `\u2060` / `\u180E` / `\uFEFF` 等）。
 *
 * 原生 JS `String.prototype.trim()` 与正则 `\s` 不覆盖零宽连接/不可见格式符，会导致
 * 仅含零宽空白的 `actionKey` 或 `normalisations` 溜过运行期校验。
 */
const EDGE_BLANK_RE = /^[\s\u00A0\u1680\u180E\u2000-\u200F\u2028-\u202F\u205F-\u206F\u3000\uFEFF]+|[\s\u00A0\u1680\u180E\u2000-\u200F\u2028-\u202F\u205F-\u206F\u3000\uFEFF]+$/g

export function trimUnicodeBlank(value: string): string {
  return value.replace(EDGE_BLANK_RE, "")
}

export function isBlankText(value: string): boolean {
  return trimUnicodeBlank(value).length === 0
}

/** 字符串叶子约束的单源定义：同时驱动 provider 发布的 JSON Schema 与运行期 parser。 */
export interface StringLeafConstraint {
  readonly minLength: number
  readonly maxLength: number
  readonly pattern?: string
  readonly rejectBlank: boolean
  readonly trimEdges: boolean
}

export const LEAF_CONSTRAINTS = {
  text: { minLength: 1, maxLength: MAX_STRING, rejectBlank: false, trimEdges: false },
  actionKey: { minLength: 1, maxLength: MAX_STRING, pattern: "\\S", rejectBlank: true, trimEdges: false },
  normalisationText: { minLength: 1, maxLength: MAX_STRING, pattern: "\\S", rejectBlank: true, trimEdges: true }
} as const satisfies Record<string, StringLeafConstraint>

export function stringLeafJsonSchema(constraint: StringLeafConstraint) {
  return {
    type: "string" as const,
    minLength: constraint.minLength,
    maxLength: constraint.maxLength,
    ...(constraint.pattern !== undefined ? { pattern: constraint.pattern } : {})
  }
}

export function stringArrayJsonSchema(constraint: StringLeafConstraint = LEAF_CONSTRAINTS.text, maxItems = MAX_ARRAY) {
  return {
    type: "array" as const,
    items: stringLeafJsonSchema(constraint),
    maxItems
  }
}

export function readStringLeaf(
  value: unknown,
  path: string,
  errors: ParseError[],
  constraint: StringLeafConstraint = LEAF_CONSTRAINTS.text
): string | null {
  if (typeof value !== "string") {
    errors.push(fail("invalid_type", path, "expected a string"))
    return null
  }
  if (constraint.minLength > 0 && value.length < constraint.minLength) {
    errors.push(fail("empty_string", path, "expected a non-empty string"))
    return null
  }
  if (value.length > constraint.maxLength) {
    errors.push(fail("string_too_long", path, `max ${constraint.maxLength} characters`))
    return null
  }
  const normalized = constraint.trimEdges ? trimUnicodeBlank(value) : value
  if (constraint.rejectBlank && isBlankText(normalized)) {
    errors.push(fail("empty_string", path, "expected a non-blank string"))
    return null
  }
  return normalized
}

export function boundedString(value: unknown, path: string, errors: ParseError[], { allowEmpty = false, maxLength = MAX_STRING } = {}): string | null {
  return readStringLeaf(value, path, errors, {
    minLength: allowEmpty ? 0 : 1,
    maxLength,
    rejectBlank: false,
    trimEdges: false
  })
}

export function boundedArray(value: unknown, path: string, errors: ParseError[]): unknown[] | null {
  if (!Array.isArray(value)) {
    errors.push(fail("invalid_type", path, "expected an array"))
    return null
  }
  if (value.length > MAX_ARRAY) {
    errors.push(fail("array_too_long", path, `max ${MAX_ARRAY} items`))
    return null
  }
  return value
}

export function readStringArray(
  value: unknown,
  path: string,
  errors: ParseError[],
  constraint: StringLeafConstraint = LEAF_CONSTRAINTS.text
): string[] | null {
  const items = boundedArray(value, path, errors)
  if (!items) return null
  const out: string[] = []
  for (const [index, item] of items.entries()) {
    const text = readStringLeaf(item, `${path}[${index}]`, errors, constraint)
    if (text !== null) out.push(text)
  }
  return out
}

export function readVector3(value: unknown, path: string, errors: ParseError[]): { x: number; y: number; z: number } | null {
  if (!isPlainObject(value)) {
    errors.push(fail("invalid_type", path, "expected an object"))
    return null
  }
  rejectUnknownFields(value, ["x", "y", "z"], path, errors)
  const x = finiteNumber(value.x, `${path}.x`, errors)
  const y = finiteNumber(value.y, `${path}.y`, errors)
  const z = finiteNumber(value.z, `${path}.z`, errors)
  return x === null || y === null || z === null ? null : { x, y, z }
}

/** 平面坐标（圆锥曲线用）。与 `readVector3` 同一套判据，只是少一个 z。 */
export function readPoint2(value: unknown, path: string, errors: ParseError[]): { x: number; y: number } | null {
  if (!isPlainObject(value)) {
    errors.push(fail("invalid_type", path, "expected an object"))
    return null
  }
  rejectUnknownFields(value, ["x", "y"], path, errors)
  const x = finiteNumber(value.x, `${path}.x`, errors)
  const y = finiteNumber(value.y, `${path}.y`, errors)
  return x === null || y === null ? null : { x, y }
}

/** 可选字段的有限数：**缺省不等于 0**（默认策略在审计那一层决定回填什么）。 */
export function optionalFiniteNumber(value: unknown, path: string, errors: ParseError[]): number | null | undefined {
  if (value === undefined) return undefined
  return finiteNumber(value, path, errors)
}

// ---------------------------------------------------------------- 作用域引用

/**
 * 新对象用 `{scope:"draft",alias}`；既有对象用 `{scope:"scene",ref:{documentId,
 * entityId}}`。
 */
export function readScopedReference(value: unknown, path: string, errors: ParseError[]): unknown | null {
  /**
   * 裸字符串按 draft 别名收下。模型反复把 `host` 写成 `"quad"`；场景引用必须带
   * `documentId`/`entityId`，所以裸字符串只可能是草稿别名。
   */
  if (typeof value === "string") {
    const alias = boundedString(value, path, errors)
    return alias === null ? null : { scope: "draft", alias }
  }
  if (!isPlainObject(value)) {
    errors.push(fail("invalid_type", path, "expected an object"))
    return null
  }
  const scope = value.scope
  if (scope === "draft") {
    rejectUnknownFields(value, ["scope", "alias"], path, errors)
    const alias = boundedString(value.alias, `${path}.alias`, errors)
    return alias === null ? null : { scope: "draft", alias }
  }
  if (scope === "scene") {
    rejectUnknownFields(value, ["scope", "ref"], path, errors)
    if (!isPlainObject(value.ref)) {
      errors.push(fail("invalid_type", `${path}.ref`, "expected an object"))
      return null
    }
    rejectUnknownFields(value.ref, ["documentId", "entityId"], `${path}.ref`, errors)
    const documentId = boundedString(value.ref.documentId, `${path}.ref.documentId`, errors)
    const entityId = boundedString(value.ref.entityId, `${path}.ref.entityId`, errors)
    // 摊平成动作层的 `SceneReference`（见函数头注释）：编译器读的就是这两个字段。
    return documentId === null || entityId === null ? null : { documentId, entityId }
  }
  // 缺 scope（或 scope 不认识）= 未加作用域的引用：只给 alias 或只给 entityId 都不算数。
  errors.push(fail("unscoped_reference", path, "a reference must declare scope: 'draft' (alias) or 'scene' (ref)"))
  return null
}

/**
 * 草稿别名写成 `draft:<alias>` —— **这是唯一的别名写法**，来源是 `{scope:"draft"}` 引用。
 *
 * 真源在这一层，是因为**两个方向都要用它**：`planCompiler` 的引用解析要把
 * `draft:<alias>` 换成真 id，`readIdReference` 要把 `{scope:"draft",alias}` 收成这个字符串。
 * 各写一份字面量的话，"哪种写法算别名"就又有两处真源了。
 */
export const DRAFT_ID_PREFIX = "draft:"

/**
 * `kind:"id"` 引用字段：草稿作用域那种写法也收：用户的桌面版报错原文：`the plan never matched the
 * schema:invalid_type@envelope.
 */
export function readIdReference(value: unknown, path: string, errors: ParseError[]): string | null {
  if (isPlainObject(value)) {
    if (value.scope === "draft") {
      rejectUnknownFields(value, ["scope", "alias"], path, errors)
      const alias = boundedString(value.alias, `${path}.alias`, errors)
      if (alias === null) return null
      return boundedString(`${DRAFT_ID_PREFIX}${alias}`, path, errors)
    }
    errors.push(fail("invalid_type", path, `expected an id string, or a draft reference {scope:"draft", alias}`))
    return null
  }
  return boundedString(value, path, errors)
}

/**
 * **模型写的名字能不能原样写进诊断**（修复轮 1 / M3）。
 *
 * `unexpected field '<键名>'`、`unregistered action '<动作名>'`、`unexpected kind '<kind>'`、
 * `action key '<键名>' ...` 里的名字**都是模型自己写的**，而解析错误会被回送出去
 *（修复提示、逐层诊断、账本、界面）。JSON 对这些名字没有形状限制：模型（或它读到的文档文本）
 * 可以把一整句话、甚至换行 + 一个假的 Markdown 小标题当字段名 —— 那就是"把散文再送回去"
 * 的自我强化循环，规格 §7 明令不许。
 *
 * 这里判一次，**所有消费者一起安全**（诊断的 `path` 也嵌着键名，只堵详情是堵不住的）。
 * 判据两条，任一成立才原样写出：
 * - 名字**真的在登记表里**（`radius` 用在棱柱上就是这一类：字段合法、动作不对）；
 * - 名字**长得就是一个标识符**（字母开头、字母数字下划线点、长度有界）。
 *
 * 挡住名字并不影响修复：位置由路径说清（`envelope.actions[0].inputs.…`），名字是附赠信息。
 */
export function isEchoableName(name: string): boolean {
  if (name in ACTIONS) return true
  if (Object.values(ACTIONS).some((spec: ActionSpec) => spec.inputFields.includes(name))) return true
  return /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(name)
}

/** 名字被挡下来时写进 `detail` 的占位（路径里那一段见 `WITHHELD_PATH_SEGMENT`）。 */
const WITHHELD_NAME = "(name withheld)"
/** 名字被挡下来时写进**路径**的占位：路径要仍然是一串"段"，否则下游按段解析会断。 */
const WITHHELD_PATH_SEGMENT = "<unnamed_field>"

/** 诊断详情里的名字：可以回显就带引号写出来，否则只留占位。 */
export function quotedName(name: string): string {
  return isEchoableName(name) ? `'${name}'` : WITHHELD_NAME
}

/** 字段白名单：多一个字段就拒绝 —— 模型不能自己发明"提交版本"或"授权"之类的东西。 */

export function rejectUnknownFields(value: Record<string, unknown>, allowed: readonly string[], path: string, errors: ParseError[]): void {
  for (const key of Object.keys(value)) {
    if (allowed.includes(key)) continue
    /**
     * **路径与详情都不许原样带出模型写的任意文本**（M3）：键名不是标识符形状时，
     * 连路径那一段也换成占位 —— 位置（哪个动作、哪一层容器）仍然说得清。
     */
    if (isEchoableName(key)) {
      errors.push(fail("unknown_field", `${path}.${key}`, `unexpected field '${key}'`))
      continue
    }
    errors.push(fail("unknown_field", `${path}.${WITHHELD_PATH_SEGMENT}`, `unexpected field ${WITHHELD_NAME}`))
  }
}
