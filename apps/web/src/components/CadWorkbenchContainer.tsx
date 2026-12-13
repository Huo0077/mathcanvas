import type { ReactNode } from "react"

import type { Coordinate, DrawingSheetSpec, DrawingViewSpec, GeometryDocument } from "@draw/dsl"
import type { CreationStep } from "../draftingCommands"
import type { GeometryEditRequest } from "../draftEditing"
import type { ProjectedDrawing } from "../projectionVisuals"
import { DraftControlsRow } from "./DraftControlsRow"
import { DrawingSheetView } from "./DrawingSheetView"
import type { DrawingViewPatch } from "./DrawingViewport"
import { EngineeringDrawingView, type ProjectionSource } from "./EngineeringDrawingView"
import { EngineeringInspector, type InspectorSource } from "./EngineeringInspector"
import { EngineeringWorkbench, type CadMode } from "./EngineeringWorkbench"
import type { InspectorTab } from "./InspectorTabs"
import type { PropertiesBarProps } from "./PropertiesBar"
import { StatusBar } from "./StatusBar"

export interface CadWorkbenchContainerProps {
  document: GeometryDocument
  spatialDocument: GeometryDocument | null
  cadMode: CadMode
  onModeChange: (mode: CadMode) => void
  copilotOpen: boolean
  onToggleCopilot: () => void
  copilotDrawer: ReactNode
  leftDock: ReactNode
  inspectorWidth: number
  onInspectorResize: (width: number) => void
  inspectorTab: InspectorTab
  onInspectorTabChange: (tab: InspectorTab) => void
  sheetForCanvas: DrawingSheetSpec
  draftViewSpec: DrawingViewSpec
  activeViewId: string | null
  activeViewLabel: string | null
  activeLayerName: string
  activeLayerVisible: boolean
  activeLayerLocked: boolean
  activeSheetScale: number
  selectedLayerName: string | null
  selectedIds: string[]
  creationStep: CreationStep | null
  projectionSource: ProjectionSource
  onProjectionSourceChange: (source: ProjectionSource) => void
  cadStatusPrompt: string
  cadInspectorSources: InspectorSource[]
  propertiesBarProps: PropertiesBarProps
  engineeringDrawings: ProjectedDrawing[]
  cadDiagnosticCount: number
  showProjectionDiagnostics: boolean
  layerNotice: string | null
  onSelect: (id: string | null, additive?: boolean) => void
  onBoxSelect: (bounds: { minX: number; minY: number; maxX: number; maxY: number }, mode: "crossing" | "window") => void
  onDragEnd: (id: string, action: import("../interaction").DragAction) => void
  onEditSelected: (request: GeometryEditRequest) => void
  onViewSelect: (viewId: string) => void
  onViewLayoutChange: (viewId: string, patch: DrawingViewPatch) => void
  onCreateAt: (point: Coordinate) => void
}

/** CAD 工程工作台整体懒加载容器：将二维工程图纸、四视图投影与检查器打进独立 chunk。 */
export function CadWorkbenchContainer({
  document,
  spatialDocument,
  cadMode,
  onModeChange,
  copilotOpen,
  onToggleCopilot,
  copilotDrawer,
  leftDock,
  inspectorWidth,
  onInspectorResize,
  inspectorTab,
  onInspectorTabChange,
  sheetForCanvas,
  draftViewSpec,
  activeViewId,
  activeViewLabel,
  activeLayerName,
  activeLayerVisible,
  activeLayerLocked,
  activeSheetScale,
  selectedLayerName,
  selectedIds,
  creationStep,
  projectionSource,
  onProjectionSourceChange,
  cadStatusPrompt,
  cadInspectorSources,
  propertiesBarProps,
  engineeringDrawings,
  cadDiagnosticCount,
  showProjectionDiagnostics,
  layerNotice,
  onSelect,
  onBoxSelect,
  onDragEnd,
  onEditSelected,
  onViewSelect,
  onViewLayoutChange,
  onCreateAt
}: CadWorkbenchContainerProps) {
  const cadInspector = (
    <EngineeringInspector
      activeTab={inspectorTab}
      onTabChange={onInspectorTabChange}
      context={{
        sheetName: sheetForCanvas.name,
        viewName: activeViewLabel,
        layerName: activeLayerName,
        layerVisible: activeLayerVisible,
        layerLocked: activeLayerLocked,
        commandPrompt: cadStatusPrompt,
        unit: "mm",
        selectedLayerName
      }}
      sources={cadInspectorSources}
      properties={propertiesBarProps}
    />
  )

  const cadCanvas = (
    <>
      {cadMode === "draft" ? (
        <DrawingSheetView
          sheet={sheetForCanvas}
          views={[draftViewSpec]}
          document={document}
          selectedIds={selectedIds}
          mode="draft"
          activeViewId={draftViewSpec.id}
          ariaLabel="二维绘图视图"
          creation={creationStep}
          onDragEnd={onDragEnd}
          onBoxSelect={onBoxSelect}
          onEditSelected={onEditSelected}
          draftControlsSlot={(controls) => <DraftControlsRow controls={controls} />}
          draftControlsHandledExternally
          onSelect={onSelect}
          onViewSelect={onViewSelect}
          onViewLayoutChange={onViewLayoutChange}
          onCreateAt={onCreateAt}
        />
      ) : (
        <EngineeringDrawingView
          document={document}
          selectedIds={selectedIds}
          activeViewId={activeViewId}
          spatialDocument={spatialDocument}
          projectionSource={projectionSource}
          onProjectionSourceChange={onProjectionSourceChange}
          onSelect={onSelect}
          onViewSelect={onViewSelect}
          onViewLayoutChange={onViewLayoutChange}
        />
      )}
      {showProjectionDiagnostics && (
        <details className="engineering-drawing-diagnostics workbench-diagnostics" open>
          <summary>投影诊断 {cadDiagnosticCount} 条</summary>
          {cadDiagnosticCount > 0 ? (
            <ul>
              {engineeringDrawings
                .flatMap((drawing) => drawing.diagnostics)
                .map((diagnostic, index) => (
                  <li key={`${index}-${diagnostic}`}>{diagnostic}</li>
                ))}
            </ul>
          ) : (
            <p role="status">当前四个投影视图没有诊断信息。</p>
          )}
        </details>
      )}
    </>
  )

  return (
    <EngineeringWorkbench
      document={document}
      mode={cadMode}
      onModeChange={onModeChange}
      copilotOpen={copilotOpen}
      onToggleCopilot={onToggleCopilot}
      copilotDrawer={copilotDrawer}
      commandBar={null}
      leftDock={leftDock}
      canvas={cadCanvas}
      inspector={cadInspector}
      inspectorWidth={inspectorWidth}
      onInspectorResize={onInspectorResize}
      statusBar={
        <StatusBar
          commandPrompt={cadStatusPrompt}
          activeLayerName={activeLayerName}
          unit="mm"
          scale={activeSheetScale}
          diagnosticCount={cadDiagnosticCount}
          notice={layerNotice}
        />
      }
    />
  )
}
