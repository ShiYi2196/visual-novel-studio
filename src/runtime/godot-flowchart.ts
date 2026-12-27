import type { Diagnostic, Project, VariableValue } from '../core/model';
import { resolveFlowchartSource } from '../core/ui-menu-content';
import { uiPageInputValues } from '../core/ui-page-interface';
import { uiPage } from '../core/ui-pages';
import { godotFlowLayout } from './godot-flow-layout';
import { prepareGodotNavigationPanel, type GodotPanelEvents } from './godot-panel';
import type { godotConfirmations } from './godot-ui-confirmation';
import { godotPanelBackground, projectGodotPage } from './godot-ui-page';
import type { GodotMediaRequest } from './godot-visuals';

interface FlowchartNode {
  id: string;
  name: string;
  members: { id: string; scenes?: string[] }[];
  captionId?: string;
  next: { id: string; from: string; to: string }[];
}

interface FlowchartResources {
  requireMedia: GodotMediaRequest;
  warnings: Diagnostic[];
  values: Readonly<Record<string, VariableValue>>;
  restartPrompt?: ReturnType<typeof godotConfirmations>['restartPrompt'];
  events?: GodotPanelEvents;
}

export function prepareGodotFlowchart(project: Project, resources?: FlowchartResources, source = resolveFlowchartSource(project)) {
  if (!source.graph) return;
  const { pageId, projection, control, entries, playable, graph } = source;
  const scenes = new Map<string, string[]>();
  for (const scene of project.scenes) {
    const ids = scenes.get(scene.chapterId) ?? [];
    ids.push(scene.id);
    scenes.set(scene.chapterId, ids);
  }
  const members = new Map(entries.map(({ id, owner }) => {
    const scope = owner?.kind === 'chapter' ? scenes.get(owner.id) : owner?.kind === 'scene' ? [owner.id] : undefined;
    return [id, scope ? { id, scenes: scope } : { id }];
  }));
  const nodes = new Map<string, FlowchartNode>();
  const linked = new Set<string>();
  for (const view of [graph.root, ...graph.views.values()]) {
    if (view.kind === 'group') continue;
    for (const entry of view.entries) {
      if (nodes.has(entry.id)) continue;
      const sources = entry.callId ? [{ id: entry.callId }] : (entry.memberIds ?? [entry.id]).map(id => members.get(id)!);
      nodes.set(entry.id, { id: entry.id, name: entry.name, members: sources, next: [],
        ...(entry.sourceEntryId ? { captionId: entry.sourceEntryId } : {}) });
    }
    for (const edge of view.edges) {
      for (const { from, to } of edge.endpoints ?? []) {
        const key = JSON.stringify([edge.from, edge.to, from, to]);
        if (linked.has(key)) continue;
        linked.add(key);
        nodes.get(edge.from)!.next.push({ id: edge.to, from, to });
      }
    }
  }
  if (!nodes.size) return;
  const chartNodes = [...nodes.values()];
  if (control?.list?.layout !== 'flow' || !resources || !graph.root.entries.length) {
    const audio = projection.components.find(component => component.audioSource);
    const page = audio && uiPage(project, pageId);
    if (audio && page && resources && resources.warnings.length < 100) {
      resources.warnings.push({ code: 'preview.godot.flowchart', severity: 'warning',
        message: '页面「' + page.name + '」的剧情进度列表不播放音源，请将「玩家剧情图」改为有可用条目的分支图。',
        ui: { page: page.kind, componentId: audio.id, ...(!page.template ? { customPageId: pageId } : {}) } });
    }
    return { nodes: chartNodes };
  }
  const { requireMedia, warnings, values, restartPrompt, events } = resources;
  const confirmJump = control.list.confirmJump !== false;
  try {
    const prepared = prepareGodotNavigationPanel(project, pageId, projection.components, requireMedia, events, (collect, components) => {
      const inputs = uiPageInputValues(project, pageId, {}, true);
      const surface = projectGodotPage(project, pageId, 'flowchart', collect, warnings, values, events, { ...projection, components }, { inputs });
      const rendered = surface.hostedPage(control.id, new Set(['return', 'close']), (component, frame) => ({
        graph: godotFlowLayout(playable, { ...component, width: frame.width / project.width, height: frame.height / project.height }, collect, graph),
        ...surface.sounds(component),
      }));
      if (!rendered || !rendered.layers.some(layer => 'graph' in layer && layer.graph)) {
        surface.warn(control, '无法显示分支图，使用剧情进度列表');
        return;
      }
      const background = godotPanelBackground(project, pageId, 'flowchart', collect);
      const page = { ...rendered, ...background, ...surface.fields(), onShow: surface.onShow(), inputs };
      let confirmation;
      if (confirmJump && restartPrompt && entries.some(entry => entry.action !== 'inspect')) {
        try {
          confirmation = restartPrompt();
        } catch (error) {
          surface.warn(control, `剧情中无法确认重玩，保留当前进度：${error instanceof Error ? error.message : '确认页面不可用'}`);
        }
      }
      return { page, confirmJump, ...(confirmation ? { confirmation } : {}) };
    });
    if (!prepared) return { nodes: chartNodes };
    return { nodes: chartNodes, ...prepared };
  } catch (error) {
    const page = uiPage(project, pageId);
    if (page && warnings.length < 100) {
      warnings.push({ code: 'preview.godot.flowchart', severity: 'warning',
        message: `页面「${page.name}」无法显示分支图，${error instanceof Error ? error.message : String(error)}，使用剧情进度列表。`,
        ui: { page: page.kind, componentId: control.id, ...(!page.template ? { customPageId: pageId } : {}) } });
    }
    return { nodes: chartNodes };
  }
}

export function godotFlowReplayStarts(chart: ReturnType<typeof prepareGodotFlowchart>) {
  const starts = new Set<string>();
  if (!chart || !('page' in chart)) return starts;
  for (const layer of chart.page.layers) {
    if (!('graph' in layer) || !layer.graph || layer.graph.lockUnread) continue;
    for (const view of layer.graph.views) for (const node of view.nodes) {
      if (node.callId) starts.add(node.callId);
      else if (!node.viewId && !node.inspect) starts.add(node.id);
    }
  }
  return starts;
}
