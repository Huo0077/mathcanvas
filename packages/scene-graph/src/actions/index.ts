/**
 * 场景图动作编译总分派入口：将 DraftAction 路由至对应家族子模块，并将编译后的领域操作原子提交到候选文档。
 */
import { type GeometryDocument } from "@draw/dsl"
import { type DomainOperation } from "../operations"
import { type ActionContext, type ActionDiagnostic, type CompileResult, type DraftAction } from "./types"
import { compileDeleteManyAction } from "./deleteMany"
import { diagnostic } from "./actionHelpers"
import { compilePlanar, compileCreateConic } from "./planarActions"
import {
  compileSolidTemplate,
  compileSolidPrismAction,
  compileSolidSphereAction,
  compileDerivedSphereAction,
  compileSolidTetrahedronAction,
  compileSolidRoundFrustumAction,
  compileSolidRegularPyramidAction
} from "./solidBuilders"
import {
  compileSolidReflectionAction,
  compileSolidProjectionAction,
  compileSolidTranslationAction,
  compileSolidRotationAction,
  compileSolidIntersectionAction,
  compileSolidPointAction,
  compileSolidSegmentAction,
  compileSolidFaceAction,
  compileSolidUnfoldAction,
  compileSolidFoldAction,
  compileSolidPolyhedronAction
} from "./solidTransforms"
import {
  compileBindPoint,
  compileTangent,
  compileCreateGraph,
  compileFunctionAnalyze,
  compileBindCurve,
  compileSetRadiusRule,
  compileParameterSet,
  compileParameterCreate,
  compileCreateFacePoint,
  compileCreateBoundPoint,
  compileParameterSetExpression,
  compileSectionCreate,
  compileSectionMaterialize,
  compileUpdateInputs,
  compileLocus
} from "./dynamicAndFunctionActions"

export type { ActionContext, ActionDiagnostic, CompileResult, DraftAction, DraftActionId, IdAllocator } from "./types"
export { createIdAllocator, updatableInputFields } from "./actionHelpers"
export {
  compileTemplateSolid,
  templatePrimitiveFor,
  compileSolidPrism,
  compileSolidTetrahedron,
  compileSolidRegularPyramid,
  compileSolidRoundFrustum,
  compileSolidPolyhedron,
  compileSolidFace,
  compileDerivedSphereAction,
  type SolidPrismBuildResult,
  type ActionSolidBuildResult
} from "./solidBuilders"
export { foldVertexNames, compileSolidFold } from "./solidTransforms"

function compileDeleteMany(action: Extract<DraftAction, { actionId: "object.delete_many" }>, context: ActionContext): CompileResult {
  return compileDeleteManyAction(context.targetDocument, action)
}

export function compileAction(action: DraftAction, context: ActionContext): CompileResult {
  switch (action.actionId) {
    case "planar.create_point":
    case "planar.create_line":
    case "planar.create_segment":
    case "planar.create_ray":
    case "planar.create_polyline":
    case "planar.create_circle":
    case "planar.create_arc":
      return compilePlanar(action, context)
    case "planar.create_conic":
      return compileCreateConic(action, context)
    case "solid.create_template":
      return compileSolidTemplate(action, context)
    case "solid.create_prism":
      return compileSolidPrismAction(action, context)
    case "solid.create_sphere":
      return compileSolidSphereAction(action, context)
    case "derived.create_circumsphere":
    case "derived.create_insphere":
      return compileDerivedSphereAction(action, context)
    case "solid.create_round_frustum":
      return compileSolidRoundFrustumAction(action, context)
    case "solid.create_tetrahedron":
      return compileSolidTetrahedronAction(action, context)
    case "solid.create_regular_pyramid":
      return compileSolidRegularPyramidAction(action, context)
    case "solid.create_polyhedron":
      return compileSolidPolyhedronAction(action, context)
    case "solid.create_face":
      return compileSolidFaceAction(action, context)
    case "solid.create_intersection":
      return compileSolidIntersectionAction(action, context)
    case "solid.create_rotation":
      return compileSolidRotationAction(action, context)
    case "solid.create_translation":
      return compileSolidTranslationAction(action, context)
    case "solid.create_projection":
      return compileSolidProjectionAction(action, context)
    case "solid.create_reflection":
      return compileSolidReflectionAction(action, context)
    case "solid.create_point":
      return compileSolidPointAction(action, context)
    case "solid.create_segment":
      return compileSolidSegmentAction(action, context)
    case "solid.fold":
      return compileSolidFoldAction(action, context)
    case "solid.unfold":
      return compileSolidUnfoldAction(action, context)
    case "dynamic.bind_point":
      return compileBindPoint(action, context)
    case "dynamic.create_bound_point":
      return compileCreateBoundPoint(action, context)
    case "dynamic.create_face_point":
      return compileCreateFacePoint(action, context)
    case "dynamic.bind_curve":
      return compileBindCurve(action, context)
    case "dynamic.set_radius_rule":
      return compileSetRadiusRule(action, context)
    case "dynamic.create_locus":
      return compileLocus(action, context)
    case "function.create_tangent":
      return compileTangent(action, context)
    case "function.create_graph":
      return compileCreateGraph(action, context)
    case "function.analyze":
      return compileFunctionAnalyze(action, context)
    case "parameter.set":
      return compileParameterSet(action, context)
    case "parameter.create":
      return compileParameterCreate(action, context)
    case "parameter.set_expression":
      return compileParameterSetExpression(action, context)
    case "section.create":
      return compileSectionCreate(action, context)
    case "section.materialize":
      return compileSectionMaterialize(action, context)
    case "object.delete_many":
      return compileDeleteMany(action, context)
    case "object.update_inputs":
      return compileUpdateInputs(action, context)
    default:
      return { operations: [], diagnostics: [diagnostic("unknown", "unknown_action", `unregistered action '${(action as { actionId: string }).actionId}'`)], aliasToId: {} }
  }
}

export function compileActions(document: GeometryDocument, actions: DraftAction[], context: ActionContext): CompileResult {
  const base: ActionContext = { ...context, targetDocument: document }
  const operations: DomainOperation[] = []
  const diagnostics: ActionDiagnostic[] = []
  const aliasToId: Record<string, string> = {}

  for (const action of actions) {
    const result = compileAction(action, base)
    diagnostics.push(...result.diagnostics)
    Object.assign(aliasToId, result.aliasToId)
    if (result.diagnostics.length === 0) operations.push(...result.operations)
  }

  return diagnostics.length > 0 ? { operations: [], diagnostics, aliasToId } : { operations, diagnostics, aliasToId }
}
