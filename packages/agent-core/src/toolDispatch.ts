import type { Recovery, ToolResult } from "./contracts"
import type { SceneTools } from "./tools/sceneTools"
import { isReadToolId, parseReadToolInput, toolInputs, type ReadToolId } from "./readToolSchemas"

/**
 * 工具分发：在它之前，"接上 `ToolPort`"是一句空话：`ToolCallRequest` 只有`run` / `toolCallId`
 * / `actionCount` / `signal` —— 没有工具名，也没有参数，端口根本无从执行任何工具。
 */

export interface ToolDispatcherDependencies {
  scene: SceneTools
}

export interface ToolDispatcher {
  call(toolId: string, input: Record<string, unknown>): ToolResult<unknown>
}

/** 分发器认识的工具名。 它与 `toolRegistry.ts` 的目录是两份不同的东西，而且是刻意的： 目录回答"模型能看到什么"，这张表回答"宿主真的能执行什么"。 */
export const DISPATCHABLE_TOOL_IDS: readonly ReadToolId[] = Object.keys(toolInputs) as ReadToolId[]

/** 目录里声明了、但宿主还没实现的工具。列出来是为了给出可执行的下一步。 */
const DECLARED_BUT_UNIMPLEMENTED: readonly string[] = [
  "scene.measure",
  "scene.check_relations",
  "scene.check_section",
  "scene.capabilities",
  "cad.inspect_drawing",
  "run.explain_refusal"
]

function failure(code: string, summary: string, nextActions: string[] = []): ToolResult<unknown> {
  const recovery: Recovery = code === "invalid_arguments"
    ? { rootCauseHint: summary, safeRetry: "revise_input", stopCondition: "stop if the required arguments are still unavailable" }
    : { rootCauseHint: summary, safeRetry: "none", stopCondition: "stop using this tool unless it appears in the published tool list" }
  return { status: "error", summary, next_actions: nextActions, artifacts: [], payload: null, diagnostics: [{ code, severity: "error", message: summary }], recovery }
}

function readString(input: Record<string, unknown>, key: string): string | null {
  const value = input[key]
  return typeof value === "string" && value.length > 0 ? value : null
}

export function createToolDispatcher(dependencies: ToolDispatcherDependencies): ToolDispatcher {
  return {
    call(toolId, input) {
      const { scene } = dependencies
      if (isReadToolId(toolId)) {
        const parsed = parseReadToolInput(toolId, input)
        if (!parsed.ok) return failure("invalid_arguments", parsed.errors.map((error) => `${error.path}: ${error.detail}`).join("; "), ["revise the read-tool arguments"])
        input = parsed.value
      }

      switch (toolId) {
        case "scene.inspect": {
          const documentId = readString(input, "documentId")
          if (!documentId) return failure("invalid_arguments", "scene.inspect needs a documentId", ["call scene.inspect with the target document's id"])
          const limit = typeof input.limit === "number" ? input.limit : undefined
          return scene.inspect(documentId, limit)
        }

        case "scene.search_entities": {
          const documentId = readString(input, "documentId")
          const query = readString(input, "query")
          if (!documentId || !query) return failure("invalid_arguments", "scene.search_entities needs a documentId and a query", ["call scene.search_entities with a label, id or type fragment"])
          const limit = typeof input.limit === "number" ? input.limit : undefined
          return scene.searchEntities(documentId, query, limit)
        }

        case "scene.describe_entities": {
          const documentId = readString(input, "documentId")
          const entityIds = Array.isArray(input.entityIds) ? input.entityIds.filter((id): id is string => typeof id === "string") : []
          if (!documentId || entityIds.length === 0) return failure("invalid_arguments", "scene.describe_entities needs a documentId and at least one entityId", ["use scene.search_entities to find valid ids first"])
          return scene.describeEntities(documentId, entityIds)
        }

        case "scene.dependencies": {
          const documentId = readString(input, "documentId")
          const entityId = readString(input, "entityId")
          if (!documentId || !entityId) return failure("invalid_arguments", "scene.dependencies needs a documentId and an entityId", ["use scene.search_entities to find valid ids first"])
          return scene.dependencies(documentId, entityId)
        }

        default:
          // 目录声明了但没实现：如实说"还没实现"，并给出可执行的下一步。
          if (DECLARED_BUT_UNIMPLEMENTED.includes(toolId)) {
            return failure("tool_not_implemented", `${toolId} is declared but not implemented yet`, ["use scene.inspect or scene.search_entities instead", "tell the user this reading is not available yet"])
          }
          // 其余一概不认：包括目录里唯一的写工具 `draft.confirm_commit`。
          return failure("unknown_tool", `no such tool: ${toolId}`, ["only the tools listed in the run context are available"])
      }
    }
  }
}
