import { useState, type ReactNode } from 'react';
import { Undo2, Redo2 } from 'lucide-react';
import { Blueprint, type BlueprintProps } from './Blueprint';
import { TextPreview } from './StoryPreview';
import { useStorySplit } from './StorySplit';
import { usePreviewPerformanceSplit } from './usePreviewPerformanceSplit';
import './story-flow-editor.css';
import './story-authoring-controls.css';

const noTextLocations: never[] = [];

export function StoryFlowEditor({ modeControls, assetUrl, onNotice, onUndo, onRedo, canUndo, canRedo, suspended, ...canvas }: BlueprintProps & {
  modeControls: ReactNode;
  assetUrl: (id?: string) => string | undefined;
  onNotice: (message: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  suspended?: boolean;
}) {
  const split = useStorySplit({ storageKey: 'vns:story-flow-split', defaultRatio: .68, label: '调整流程画布与预览宽度' });
  const previewSplit = usePreviewPerformanceSplit('vns:flow-preview-height', 48);
  const [inspectorHost, setInspectorHost] = useState<HTMLDivElement | null>(null);
  return <section className="story-flow-editor" aria-label="剧本流程编辑">
    <div className="text-editor-toolbar">
      {modeControls}<div className="spacer" />
      <button type="button" className="icon-button" title="撤销（Ctrl+Z）" aria-label="撤销流程修改" disabled={!canUndo} onClick={onUndo}><Undo2 size={15} /></button>
      <button type="button" className="icon-button" title="重做（Ctrl+Y）" aria-label="重做流程修改" disabled={!canRedo} onClick={onRedo}><Redo2 size={15} /></button>
    </div>
    <div className="story-flow-editor-layout" ref={split.root} style={split.style}>
      <Blueprint {...canvas} storyEditing inspectorHost={inspectorHost} />
      {split.divider}
      <aside className="story-flow-editor-sidebar preview-performance-split" aria-label="流程预览与属性" ref={previewSplit.root} style={previewSplit.style}>
        <div className="story-flow-editor-preview">
          <TextPreview project={canvas.project} source="" sourceMap={noTextLocations} nodeSelection={canvas.selectedNodeId}
            selection={canvas.selectedNodeId && canvas.selectedLineId ? { nodeId: canvas.selectedNodeId, lineId: canvas.selectedLineId } : undefined}
            assetUrl={assetUrl} commit={canvas.commit} onNotice={onNotice} suspended={suspended} allowSuspend />
        </div>
        {previewSplit.divider}
        <div className="story-flow-editor-inspector" ref={setInspectorHost} />
      </aside>
    </div>
  </section>;
}
