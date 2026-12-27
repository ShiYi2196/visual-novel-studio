import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { editableUiComponent, type Project, type UiComponent } from '../core/model';
import { playerFlowAllEntries, playerFlowGroups, playerFlowMode, playerFlowView, playerFlowViews, setPlayerFlowPosition } from '../core/player-flow-content';
import { storyFlowLayout } from '../core/story-flow';
import type { UiEditScope } from '../core/ui-arrange';
import type { Commit } from './editor';
import {
  flowBrowseTrailToView, flowEnterView, flowInspectorReference, flowLocateBrowseTrail, flowValidBrowseTrail, playerFlowPreviewEntryIds,
  type FlowBrowseFrame, type FlowBrowseViewport, type FlowInspectorTarget, type UiFlowEditing,
} from './UiFlowEditing';

interface FlowSession extends Pick<UiFlowEditing, 'preview' | 'locate' | 'visualState' | 'impact' | 'region' | 'selectedPart'> {
  scope: string;
  inspector: FlowInspectorTarget;
  request: number;
  browseTrail: FlowBrowseFrame[];
}

interface DesignerFlowOptions {
  project: Project;
  viewKey: string;
  editScope: UiEditScope;
  component?: UiComponent;
  commit: Commit;
  saving?: boolean;
  onLocateStory?: (nodeId: string) => void;
}

export function useUiDesignerFlow({ project, viewKey, editScope, component, commit, saving = false, onLocateStory }: DesignerFlowOptions) {
  const [selection, setSelection] = useState<FlowSession>();
  const requestId = useRef(0);
  const mounted = useRef(true);
  const viewports = useRef(new Map<string, FlowBrowseViewport>());
  const mode = component && playerFlowMode(component);
  const scope = component ? JSON.stringify([viewKey, component.id, mode]) : undefined;
  const stored = selection?.scope === scope ? selection : undefined;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { viewports.current.clear(); }, [scope]);

  const allEntries = useMemo(() => component ? playerFlowAllEntries(project, component) : [], [project, component]);
  const allEntryIds = useMemo(() => new Set(allEntries.map(entry => entry.id)), [allEntries]);
  const groups = useMemo(() => component ? playerFlowGroups(component) : [], [component]);
  const views = useMemo(() => component ? playerFlowViews(project, component) : undefined, [project, component]);
  const progressIds = useMemo(() => component ? playerFlowPreviewEntryIds(project, component) : [], [project, component]);
  const trail = useMemo(() => views ? flowValidBrowseTrail(views.root, views.views, stored?.browseTrail ?? []) : [], [views, stored?.browseTrail]);
  const trailKey = JSON.stringify(trail);
  const groupId = trail.at(-1)?.viewId;
  const view = views && (groupId ? views.views.get(groupId) : views.root);
  const entries = view?.entries ?? [];
  const entryIds = useMemo(() => new Set(entries.map(entry => entry.id)), [entries]);
  const rawTarget = stored?.inspector;
  const graph = useMemo(() => component && rawTarget?.kind === 'edge' ? storyFlowLayout(project, component, groupId, view) : undefined,
    [project, component, groupId, rawTarget?.kind, view]);

  const resolveTarget = useCallback((target: FlowInspectorTarget) => {
    if (!component) return;
    if (target.kind === 'node' && !allEntryIds.has(target.nodeId)) return;
    if (target.kind === 'call' && !entries.some(entry => entry.callId === target.callId)) return;
    if (target.kind === 'group' && !groups.some(group => group.id === target.groupId)) return;
    if (target.kind === 'edge') {
      const layout = graph ?? storyFlowLayout(project, component, groupId, view);
      if (!layout.edges.some(edge => edge.from === target.from && edge.to === target.to)) return;
    }
    if (target.kind === 'preset' && target.presetId && !project.ui.flowStyles?.some(preset => preset.id === target.presetId)) return;
    if (target.kind === 'base' || target.kind === 'preset') {
      const nodeId = flowInspectorReference(target, allEntries);
      if (target.nodeId !== nodeId) return { ...target, nodeId };
    }
    return target;
  }, [component, allEntryIds, entries, groups, graph, project, groupId, view, allEntries]);

  const target: FlowInspectorTarget = (rawTarget && resolveTarget(rawTarget)) ?? { kind: 'map' };
  const targetKey = JSON.stringify(target);
  const validSelection = JSON.stringify(rawTarget) === targetKey ? stored : undefined;
  const context = { scope, targetKey, groupId, trailKey, saving };
  const latest = useRef(context);
  latest.current = context;
  useEffect(() => {
    if (!selection) return;
    if (selection.scope !== scope) {
      setSelection(previous => previous === selection ? undefined : previous);
      return;
    }
    if (validSelection && JSON.stringify(selection.browseTrail) === trailKey) return;
    const request = ++requestId.current;
    const previousTarget = selection.inspector;
    const sameAppearance = target.kind === 'base' && previousTarget.kind === 'base'
      || target.kind === 'preset' && previousTarget.kind === 'preset' && previousTarget.presetId === target.presetId;
    setSelection(previous => previous === selection ? {
      ...selection, browseTrail: trail, inspector: target, request, locate: undefined, impact: undefined, selectedPart: undefined,
      visualState: sameAppearance ? selection.visualState : undefined,
      region: sameAppearance ? selection.region : undefined,
    } : previous);
  }, [selection, scope, targetKey, trailKey, validSelection]);

  const updateSession = useCallback((change: (session: FlowSession) => FlowSession) => {
    if (!mounted.current || !scope || latest.current.scope !== scope) return;
    setSelection(previous => {
      const session: FlowSession = previous?.scope === scope ? previous : {
        scope, inspector: { kind: 'map' }, browseTrail: [], request: requestId.current, preview: { mode: 'all' },
      };
      const next = change(session);
      return next === session ? previous : next;
    });
  }, [scope]);
  const updateTarget = useCallback((change: (session: FlowSession) => FlowSession) => {
    if (latest.current.targetKey !== targetKey) return;
    updateSession(session => JSON.stringify(session.inspector) === targetKey ? change(session) : session);
  }, [targetKey, updateSession]);

  const inspect = useCallback((requested: FlowInspectorTarget, locate = false) => {
    if (!mounted.current || !scope || latest.current.scope !== scope || latest.current.groupId !== groupId) return;
    const inspector = resolveTarget(requested);
    if (!inspector) return;
    const request = ++requestId.current;
    updateSession(session => {
      const previous = session.inspector;
      const natural = inspector.kind === 'map' || inspector.kind === 'sources' || inspector.kind === 'group' || inspector.kind === 'call' || inspector.kind === 'edge';
      const sameTarget = JSON.stringify(previous) === JSON.stringify(inspector);
      const previousNodeId = 'nodeId' in previous ? previous.nodeId : undefined;
      const nextNodeId = 'nodeId' in inspector ? inspector.nodeId : undefined;
      const selectedPart = nextNodeId && previousNodeId === nextNodeId ? session.selectedPart ?? 0 : 0;
      let browseTrail = trail;
      if (inspector.kind === 'node' && locate && views) {
        const call = previous.kind === 'call' && entries.find(entry => entry.callId === previous.callId);
        const start = call && call.viewId && call.callId ? flowEnterView(trail, { viewId: call.viewId, callId: call.callId }) : trail;
        browseTrail = flowLocateBrowseTrail(views.root, views.views, inspector.nodeId, start) ?? trail;
      }
      return {
        ...session, browseTrail, inspector, request,
        locate: inspector.kind === 'node' && locate ? { nodeId: inspector.nodeId, request } : undefined,
        visualState: natural ? undefined : session.visualState,
        impact: sameTarget && !natural ? session.impact : undefined,
        region: sameTarget && !natural ? session.region : undefined,
        selectedPart: inspector.kind === 'map' ? undefined : selectedPart,
      };
    });
  }, [scope, groupId, resolveTarget, updateSession, trail, views, entries]);

  const setVisualState = useCallback((visualState?: UiFlowEditing['visualState']) => {
    updateTarget(session => session.visualState === visualState ? session : { ...session, visualState });
  }, [updateTarget]);
  const setImpact = useCallback((value?: UiFlowEditing['impact']) => {
    const impact = value && { nodeIds: [...new Set(value.nodeIds)].filter(id => allEntryIds.has(id)), label: value.label };
    updateTarget(session => JSON.stringify(session.impact) === JSON.stringify(impact) ? session : { ...session, impact });
  }, [updateTarget, allEntryIds]);
  const setPreview = useCallback((value: UiFlowEditing['preview']) => {
    const preview = { mode: value.mode, currentId: value.currentId && progressIds.includes(value.currentId) ? value.currentId : undefined };
    updateSession(session => JSON.stringify(session.preview) === JSON.stringify(preview) ? session : { ...session, preview });
  }, [updateSession, progressIds]);
  const setRegion = useCallback((region?: UiFlowEditing['region']) => {
    updateTarget(session => session.region === region ? session : { ...session, region });
  }, [updateTarget]);
  const setSelectedPart = useCallback((index: number) => {
    if (!Number.isInteger(index) || index < 0) return;
    updateTarget(session => {
      if (session.inspector.kind === 'map') return session;
      const selectedPart = session.inspector.kind === 'sources' ? 0 : index;
      return session.selectedPart === selectedPart ? session : { ...session, selectedPart };
    });
  }, [updateTarget]);

  const selectObject = (id?: string, additive = false) => {
    if (!additive && component && id === component.id) inspect({ kind: 'map' });
    else setSelection(undefined);
  };
  if (!component || !scope || !views) return { scope, selectObject, editing: undefined, part: undefined };

  const navigate = (browseTrail: FlowBrowseFrame[], inspector: FlowInspectorTarget = { kind: 'map' }) => {
    const request = ++requestId.current;
    updateSession(session => ({ scope, browseTrail, inspector, request, preview: session.preview }));
  };
  const enterView = (viewId: string, callId?: string) => {
    if (latest.current.scope !== scope || latest.current.trailKey !== trailKey) return;
    const requested = views.views.get(viewId);
    if (!requested) return;
    const entry = entries.find(item => (item.viewId ?? item.groupId) === viewId && (!callId || item.callId === callId));
    if (!entry && !(requested.kind === 'group' && requested.parentViewId === view?.id)) return;
    navigate(flowEnterView(trail, { viewId, ...(callId ? { callId } : {}) }));
  };
  const backView = () => {
    const departed = trail.at(-1);
    if (latest.current.scope !== scope || latest.current.trailKey !== trailKey || !departed) return;
    navigate(trail.slice(0, -1), departed.callId ? { kind: 'call', callId: departed.callId } : { kind: 'map' });
  };
  const enterGroup = (id?: string) => {
    if (!id) return backView();
    const entry = entries.find(item => item.groupId === id || item.viewId === id);
    if (entry) return enterView(entry.viewId ?? entry.groupId!);
    const candidates = [...views.views.values()].filter(item => item.kind === 'group' && item.groupId === id);
    const child = candidates.find(item => item.parentViewId === view?.id);
    if (child?.id) return enterView(child.id);
    if (latest.current.scope !== scope || !candidates[0]?.id) return;
    const browseTrail = flowBrowseTrailToView(views.root, views.views, candidates[0].id);
    if (browseTrail) navigate(browseTrail);
  };
  const locateNode = (nodeId: string) => {
    if (latest.current.scope !== scope || latest.current.targetKey !== targetKey || !allEntryIds.has(nodeId)) return;
    const request = ++requestId.current;
    const browseTrail = flowLocateBrowseTrail(views.root, views.views, nodeId, trail) ?? trail;
    setSelection(previous => previous?.scope === scope && JSON.stringify(previous.inspector) === targetKey
      ? { ...previous, browseTrail, locate: { nodeId, request } } : previous);
  };

  const movable = !component.editor?.locked && !saving && component.list?.layout === 'flow';
  const canMove = () => mounted.current && latest.current.scope === scope && latest.current.groupId === groupId && !latest.current.saving;
  const move: UiFlowEditing['move'] = (id, nodeId, position) => {
    if (!canMove() || component.id !== id || !movable || !entryIds.has(nodeId)) return;
    if (position && (!Number.isFinite(position.x) || !Number.isFinite(position.y) || position.x < 0 || position.y < 0)) return;
    commit('流程图节点位置', draft => {
      if (!canMove() || draft.id !== project.id || editScope.page !== 'custom' && draft.ui.activeInstanceId !== project.ui.activeInstanceId) return;
      const changed = editScope.page === 'custom'
        ? draft.ui.customPages?.find(item => item.id === editScope.ownerId)?.components.find(item => item.id === id)
        : editableUiComponent(draft.ui, id);
      if (!changed || changed.kind !== 'flowchart' || changed.page !== editScope.page || changed.editor?.locked || changed.list?.layout !== 'flow') return;
      if (!playerFlowView(draft, changed, groupId).entries.some(entry => entry.id === nodeId)) return;
      setPlayerFlowPosition(changed, nodeId, position, groupId);
    }, { separate: true });
  };

  const nodeId = 'nodeId' in target ? target.nodeId : undefined;
  const editing: UiFlowEditing = {
    componentId: component.id, groupId, view, browseTrail: trail, viewports: viewports.current,
    browseNames: trail.map(frame => views.views.get(frame.viewId)?.name ?? '剧情分组'),
    entryIds: mode === 'custom' || project.nodes.some(node => node.kind === 'call') ? progressIds : undefined,
    enterView, backView, enterGroup, locateSource: onLocateStory, inspector: target, inspect, nodeId,
    selectionRequest: stored?.request ?? requestId.current, locate: validSelection?.locate, locateNode,
    select: (id, locate = false) => {
      if (!id) return inspect({ kind: 'map' }, locate);
      const entry = entries.find(item => item.id === id);
      if (entry?.callId) return inspect({ kind: 'call', callId: entry.callId }, locate);
      if (entry?.groupId) return inspect({ kind: 'group', groupId: entry.groupId }, locate);
      inspect({ kind: 'node', nodeId: id }, locate);
    },
    move, movable, preview: stored?.preview ?? { mode: 'all' }, setPreview,
    visualState: validSelection?.visualState, setVisualState, impact: validSelection?.impact, setImpact,
    region: validSelection?.region, setRegion,
    selectedPart: target.kind === 'map' ? undefined : validSelection?.selectedPart ?? 0, setSelectedPart,
  };

  const partName = () => {
    switch (target.kind) {
      case 'node': return `当前节点：${allEntries.find(entry => entry.id === target.nodeId)?.name ?? '剧情节点'}`;
      case 'call': return `子剧情：${entries.find(entry => entry.callId === target.callId)?.name ?? '子剧情'}`;
      case 'group': return `显示分组：${groups.find(group => group.id === target.groupId)?.name ?? '分组'}`;
      case 'edge': return '连线来源';
      case 'base': return '本图基础外观';
      case 'preset': return `外观预设：${project.ui.flowStyles?.find(preset => preset.id === target.presetId)?.name ?? '预设'}`;
      case 'map': return view?.name ?? '子剧情';
      case 'sources': return mode === 'custom' ? '本图剧情' : '剧情来源';
    }
  };
  const returnNode = target.kind === 'base' || target.kind === 'preset' ? target.nodeId : undefined;
  const exitLabel = returnNode ? '返回当前节点' : target.kind === 'map' ? '返回上一级剧情图' : groupId ? '返回当前剧情图' : '返回整张图';
  const onExit = () => {
    if (target.kind === 'map' && groupId) return backView();
    inspect(returnNode ? { kind: 'node', nodeId: returnNode } : { kind: 'map' });
  };
  const name = partName();
  const part = target.kind !== 'map' || groupId ? {
    componentId: component.id, kind: target.kind, name, onExit, exitLabel, label: `正在编辑${name}；在属性面板中调整。`,
  } : undefined;
  return { scope, selectObject, editing, part };
}
