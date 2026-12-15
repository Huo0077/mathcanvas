/**
 * 场景图动作编译共享辅助：ID 分配、别名解析、实体引用查找与基础校验工具。
 */
import { type GeometryDocument, type PrimitiveSpec } from "@draw/dsl"
import { type ActionDiagnostic, type IdAllocator } from "./types"

export function diagnostic(actionKey: string, code: string, message: string): ActionDiagnostic {
  return { actionKey, code, message }
}

/**
 * 幂等分配器工厂：同一个 `(kind, alias)` 永远得到同一个 id，且**绝不发出已被占用的 id**。
 *
 * `taken` 是目标文档里**已经存在**的 id（`primitives` 的 id）。少了这一步，计数器会从 1
 * 重新数起 —— 在一个已经有 `solid-1` 的画布上，Agent 新建的第一个立体又被分配成 `solid-1`，
 * `validatePatch` 判 `duplicate object id`，整轮运行以 `compile_failed` 结束
 * （真实现场：账本 `run-6-mubf109e`，见 `draftStore.test.ts` 同名用例）。
 *
 * 手工路径的 `nextPrimitiveId`（`App.tsx`）一直是"扫已有 id 取下一个空位"，这里与它对齐：
 * 分配器不该是"第二份、更弱的一份" id 规则。占用集**允许稀疏**（`point-1`、`point-3` 都占着）。
 */
export function createIdAllocator(taken: Iterable<string> = []): IdAllocator {
  const known = new Map<string, string>()
  const counters = new Map<string, number>()
  const used = new Set<string>(taken)
  return {
    allocate(kind, alias) {
      const key = `${kind}\u0000${alias}`
      const existing = known.get(key)
      if (existing !== undefined) return existing
      let next = counters.get(kind) ?? 0
      let id = `${kind}-${next + 1}`
      while (used.has(id)) {
        next += 1
        id = `${kind}-${next + 1}`
      }
      counters.set(kind, next + 1)
      known.set(key, id)
      // 已经发出去的 id 也进占用集：跨 kind 的重名（若将来出现）同样不该撞。
      used.add(id)
      return id
    }
  }
}

export function findPrimitive(document: GeometryDocument, id: string): PrimitiveSpec | undefined {
  return document.primitives.find((primitive) => primitive.id === id)
}

export function isFinitePoint(point: { x: number; y: number } | undefined): point is { x: number; y: number } {
  return point !== undefined && Number.isFinite(point.x) && Number.isFinite(point.y)
}

export const SOLID_TYPES = new Set(["cube", "pyramid", "cylinder", "cone", "polyhedron3"])

/** 允许通过动作层修改的字段白名单（§7.3 的"几何只改注册输入字段"）。 */
export const UPDATABLE_INPUT_FIELDS = new Set(["label", "visible", "locked", "x", "y", "radius", "expression", "stroke", "fill", "strokeWidth", "opacity"])

/**
 * 同一份白名单的对外出口（Fix round 1 / I14）。 传输层（`@draw/agent-core` 的 `schemas.ts`）曾经自己手抄了一份更窄的列表，
 * 于是模型合法地"把点挪到 (1,2)"会被 `unknown_field` 拒绝，并浪费掉唯一一次修复 —— 正是 `schemas.ts` 头注释警告的"两份真源必然分叉"。
 */
export function updatableInputFields(): readonly string[] {
  return [...UPDATABLE_INPUT_FIELDS]
}
