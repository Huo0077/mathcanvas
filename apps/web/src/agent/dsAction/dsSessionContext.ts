/**
 * DS 动作会话共享上下文类型定义：统一封装探索画布快照、分支状态桶、坐标表与统一失败回执工厂接口。
 */
import type { Coordinate, GeometryDocument, Vector3 } from "@draw/dsl"
import type { DsActionName } from "@draw/agent-core"
import type { PlanarConic } from "@draw/geometry-kernel"
import type { DraftAction } from "@draw/scene-graph"
import type { createSpeculativeCanvas } from "../speculativeCanvas"
import type { DsActionRawResult, DsActionStateSlice } from "./dsActionSchemas"

export type SpeculativeCanvasInstance = ReturnType<typeof createSpeculativeCanvas>
export type SpeculativeCanvasSnapshot = ReturnType<SpeculativeCanvasInstance["snapshot"]>

export interface DsActionSliceTarget {
  readonly scopeId: string
  readonly stateId?: string
  readonly branchId?: string
}

export interface DsActionBranchBucket {
  scopeId: string
  stateId?: string
  branchId: string
  actions: DraftAction[]
}

export interface DsActionRefSnapshot {
  points2: Map<string, Coordinate>
  points3: Map<string, Vector3>
  lines2: Map<string, { a: Coordinate; b: Coordinate }>
  conics2: Map<string, PlanarConic>
  branchPoints2: Map<string, Map<string, Coordinate>>
  branchPoints3: Map<string, Map<string, Vector3>>
  branchLines2: Map<string, Map<string, { a: Coordinate; b: Coordinate }>>
  branchConics2: Map<string, Map<string, PlanarConic>>
}

export interface DsActionSessionOptions {
  readonly workspace: GeometryDocument["workspace"]
  readonly baseDocument: GeometryDocument
  readonly runId?: string
  readonly problemText?: string
}

export interface DsActionSessionFlags {
  sawInfeasibleConicPerp: boolean
  inSessionCertRejections: number
  lastPreCertRejectedHash: string | null
  sawHigherMathQuery: boolean
}

export interface DsActionSessionContext {
  readonly options: DsActionSessionOptions
  readonly flags: DsActionSessionFlags
  readonly speculative: SpeculativeCanvasInstance
  readonly entities: Map<string, { id: string; kind: string; scopeId: string; stateId: string }>
  readonly explicitDeclarations: Map<string, Set<string>>
  readonly points2: Map<string, Coordinate>
  readonly points3: Map<string, Vector3>
  readonly pointLabelByKey: Map<string, string>
  readonly intersectionRecords: Array<{ branch: string; pairKey: string; id: string; label: string; pt: Coordinate }>
  readonly lines2: Map<string, { a: Coordinate; b: Coordinate }>
  readonly conics2: Map<string, PlanarConic>
  readonly branchPoints2: Map<string, Map<string, Coordinate>>
  readonly branchPoints3: Map<string, Map<string, Vector3>>
  readonly branchLines2: Map<string, Map<string, { a: Coordinate; b: Coordinate }>>
  readonly branchConics2: Map<string, Map<string, PlanarConic>>
  readonly sharedBranchlessActions: DraftAction[]
  readonly branchActionBuckets: Map<string, DsActionBranchBucket>
  readonly branchCanvases: Map<string, SpeculativeCanvasInstance>
  readonly symbolicDisplays: Map<string, { symbol: "a"; displayScale: number }>
  readonly pendingEdgeBoundPoints: Map<string, {
    actionKey: string
    id: string
    label: string
    fromId: string
    toId: string
    ratio: number
    is3d: boolean
  }>
  readonly relations: Array<{ kind: string; targets: string[] }>
  readonly recordedSlices: DsActionStateSlice[]
  readonly sliceHistory: Array<{
    slices: DsActionStateSlice[]
    sharedActions: DraftAction[]
    branchBuckets: Array<[string, DsActionBranchBucket]>
  }>
  readonly branchHistory: Map<string, Array<{
    stepIndex: number
    refs: DsActionRefSnapshot
    slices: DsActionStateSlice[]
    buckets: Array<[string, DsActionBranchBucket]>
  }>>
  readonly pointHistory: Array<DsActionRefSnapshot>
  readonly canonicalizePointLabel: (raw: string) => string
  readonly resolvePointLabel: (key: string) => string
  readonly getTargetCanvas: (branchId?: string) => SpeculativeCanvasInstance
  readonly snapshotRefs: () => DsActionRefSnapshot
  readonly restoreRefs: (saved: DsActionRefSnapshot) => void
  readonly restoreBranchRefs: (saved: DsActionRefSnapshot, branchId: string) => void
  readonly readP2: (key: string, branchId?: string) => Coordinate | undefined
  readonly writeP2: (key: string, val: Coordinate, branchId?: string) => void
  readonly readP3: (key: string, branchId?: string) => Vector3 | undefined
  readonly writeP3: (key: string, val: Vector3, branchId?: string) => void
  readonly readL2: (key: string, branchId?: string) => { a: Coordinate; b: Coordinate } | undefined
  readonly writeL2: (key: string, val: { a: Coordinate; b: Coordinate }, branchId?: string) => void
  readonly readC2: (key: string, branchId?: string) => PlanarConic | undefined
  readonly writeC2: (key: string, val: PlanarConic, branchId?: string) => void
  readonly upsertSlice: (slice: DsActionStateSlice) => void
  readonly failRepairable: (action: DsActionName, blockerCode: string, repairHint: string) => DsActionRawResult
  readonly failBlocked: (action: DsActionName, blockerCode: string, repairHint: string) => DsActionRawResult
  readonly stageDraftAction: (
    actionName: DsActionName,
    draftAction: DraftAction,
    entityId?: string,
    position?: Coordinate,
    sliceTarget?: DsActionSliceTarget
  ) => DsActionRawResult
}

export interface DsActionDispatchArgs {
  readonly name: DsActionName
  readonly input: Record<string, unknown>
  readonly snap: SpeculativeCanvasSnapshot
  readonly stepSeq: number
  readonly branchHint?: string
}
