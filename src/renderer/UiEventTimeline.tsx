import { projectEditSnapshot } from '../core/project-mutation';
import type { BlueprintSelection } from '../core/ai-selection';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BlueprintGraph, Project } from '../core/model';
import { synchronizeBlueprintSignatures } from '../core/blueprint';
import { performanceTimeline, timelinePreviewLayout } from '../core/performance-timeline';
import type { BlueprintFocus } from './BlueprintGraphEditor';
import { BlueprintGraphEditor, PerformanceTimeline } from './lazy-graph-editors';
import type { OpenBlueprintGraph } from './blueprint-navigation';
import { TextPreview } from './StoryPreview';
import { createTimelinePreviewClock } from '../core/timeline-preview-clock';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import './performance-workspace.css';

/** Timeline edits stay in the UI draft; explicit module visits use the host navigation guard. */
export function UiEventTimeline({ onOpenGraph, project, graph, commit: commitDraft, assetUrl, navigation, focus, onOpenTimeline, onNotice, onActiveSelection }: {
  project: Project; graph: BlueprintGraph; commit: Commit; assetUrl: AssetUrl; navigation: ReactNode;
  onOpenGraph?: OpenBlueprintGraph; focus?: BlueprintFocus; onOpenTimeline: (id: string, ownerId: string, callNodeId?: string) => void;
  onNotice: (message: string) => void;
  onActiveSelection?: (selection?: BlueprintSelection) => void;
}) {
  const [graphView, setGraphView] = useState(false);
  const [viewFocus, setViewFocus] = useState<BlueprintFocus>();
  useEffect(()=>{if(focus?.restore || focus?.selection?.active()){setGraphView(true);setViewFocus(focus);}},[focus]);
  const selection = useRef<BlueprintSelection>(undefined);
  const select = useCallback((value?: BlueprintSelection) => {
    if (value) selection.current = value;
    onActiveSelection?.(value);
  }, [onActiveSelection]);
  const switchView = (value: boolean) => {
    if (selection.current) setViewFocus(previous => ({ ...selection.current!, request: (previous?.request ?? focus?.request ?? 0) + 1 }));
    setGraphView(value);
  };
  const clock = useMemo(createTimelinePreviewClock, [project.id, graph.id]);
  const [playbackRequest, setPlaybackRequest] = useState(0);
  const model = useMemo(() => performanceTimeline(project, graph), [project, graph]);
  const commit: Commit = useCallback((label, edit) => commitDraft(label, draft => {
    const before = projectEditSnapshot(draft);
    edit(draft); synchronizeBlueprintSignatures(draft, before);
  }), [commitDraft]);
  const currentFocus = useMemo(() => viewFocus ?? (focus?.graphId === graph.id ? focus : { graphId: graph.id, request: 0 }), [graph.id, focus, viewFocus]);
  const previewProject = useMemo<Project>(() => ({ ...timelinePreviewLayout(project, graph, model), entryId: 'ui_timeline_preview', nodes: [...project.nodes, {
    id: 'ui_timeline_preview', name: '界面调用的演出预览', kind: 'passage', sceneId: project.scenes[0]?.id ?? '', x: 0, y: 0,
    lines: [{ id: 'ui_timeline_preview_line', text: '', silent: true, actions: [{ kind: 'blueprint', blueprintId: graph.id }] }],
  }] }), [project, graph, model]);
  const preview = useMemo(() => <section className="performance-preview">
    <TextPreview key={graph.id} clock={clock} embeddedTimeline minimumDuration={Math.max(5, model.until + 2)} playbackRequest={playbackRequest}
      project={previewProject} source="" sourceMap={[]} selection={{ nodeId: 'ui_timeline_preview', lineId: 'ui_timeline_preview_line' }}
      nodeSelection="ui_timeline_preview" assetUrl={assetUrl} onNotice={onNotice} />
  </section>, [model, clock, playbackRequest, previewProject, assetUrl, onNotice]);
  return <section className="ui-event-timeline" aria-label="界面事件的演出时间轴">
    <div className="workspace-toolbar">{navigation}<strong>{graph.name}</strong><div className="spacer" />
      <button className="text-button" onClick={() => switchView(!graphView)}>{graphView ? '返回时间轴编辑' : '查看组件连线'}</button>
    </div>
    <p className="ui-event-timeline-help">演出时间轴：安排画面、文字、角色和声音。控制界面控件，请返回事件图连接“设置属性”等节点。</p>
    {graphView ? <BlueprintGraphEditor onOpenGraph={onOpenGraph} fixedGraph project={project} commit={commit} focus={currentFocus} onOpenTimeline={onOpenTimeline} onActiveSelection={select} />
      : <div className="performance-workspace-timeline"><PerformanceTimeline project={project} graph={graph} model={model} commit={commit} assetUrl={assetUrl}
        focus={currentFocus} clock={clock} onTogglePlayback={() => setPlaybackRequest(value => value + 1)} onBlueprint={() => switchView(true)} onNotice={onNotice} onActiveSelection={select}
        onOpenTimeline={(id, callNodeId) => onOpenTimeline(id, graph.id, callNodeId)} preview={preview} /></div>}
  </section>;
}
