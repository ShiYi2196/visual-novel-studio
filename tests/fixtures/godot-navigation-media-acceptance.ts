import assert from 'node:assert/strict';
import { node } from '../../scripts/lib/page-blueprint-fixtures';
import { connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { projectSchema, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, ensureUiVideoEvent } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { uiObjectMembers } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';
import { panelMediaProject } from './godot-panel-media-acceptance';
import { calculate } from './godot-ui-events';

export function navigationMediaProject() {
  const project = panelMediaProject();
  project.ui.pages = { ...project.ui.pages, chapterSelect: { layout: 'custom' }, flowchart: { layout: 'custom' } };
  project.chapters[0].name = '海峡值守';
  project.chapters.push({ id: 'voyage', name: '远航' });
  project.scenes.push({ id: 'sea', chapterId: 'voyage', name: '外海' });
  const watch = project.nodes.find(item => item.kind === 'passage')!;
  const ending = project.nodes.find(item => item.kind === 'end')!;
  ending.sceneId = 'sea';
  ending.x = 820;
  project.nodes.splice(project.nodes.indexOf(ending), 0, {
    id: 'offshore', kind: 'passage', name: '驶向外海', sceneId: 'sea', x: 560, y: 120, next: ending.id, lines: watch.lines.splice(1),
  });
  watch.next = 'offshore';

  function component(pageId: string, kind: UiComponent['kind'], patch: Partial<UiComponent>) {
    const root = insertUiAuthoringObject(project, pageId, kind, patch);
    const member = uiObjectMembers(project.ui.components, root.id).find(item => item.kind === kind);
    assert.ok(member);
    return member;
  }
  function button(pageId: string, text: string, left: number, top: number, action?: UiComponent['action']) {
    return component(pageId, 'button', { text, tooltip: text, action, x: left, y: top, width: .18, height: .09,
      style: { background: '#206359', textColor: '#ffffff', fontSize: 24, radius: 8 } });
  }
  button('ui:pause', '章节选择', .29, .65, 'chapterSelect');
  button('ui:say', '章节选择', .29, .29, 'chapterSelect');
  button('ui:say', '剧情流程图', .53, .29, 'flowchart');

  function page(role: 'chapterSelect' | 'flowchart', name: string, channel: number) {
    const pageId = 'ui:' + role;
    const defaults = { channel, shows: 0, ticks: 0, ended: 0, position: 0, completed: 0, skin: '', failures: 0, video_error: '', spine_error: '' };
    (project.ui.pageVariables ??= {})[pageId] = Object.entries(defaults).map(([id, initial]) => ({
      id, name: id, initial, type: typeof initial === 'number' ? 'number' : 'string',
    }));
    component(pageId, 'text', { text: name, x: .1, y: .05, width: .8, height: .1, style: { fontSize: 32, align: 'center' },
      propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template',
        parts: [name, ' · 频道 ', { kind: 'pageState', pageId, variableId: 'channel' }] } } } } });
    const area = { x: .17, y: .55, width: .66, height: .4 };
    if (role === 'chapterSelect') {
      component(pageId, 'chapterList', { ...area, list: { rows: 1, columns: 1, lockUnread: true, showProgress: true, confirmJump: true } });
    } else {
      component(pageId, 'flowchart', { ...area, list: { layout: 'flow', itemWidth: 350, itemHeight: 68, gapX: 120, gapY: 12,
        showProgress: true, confirmJump: true, flowContent: { mode: 'custom', custom: {
          entries: [{ nodeId: project.entryId, name: '进港', action: 'inspect' }, { nodeId: watch.id, name: '海峡值守', action: 'replay' },
            { nodeId: 'offshore', name: '驶向外海', action: 'replay' }],
          groups: [{ id: 'harbor', name: '港内航线', nodeIds: [project.entryId, watch.id] }],
        } } } });
    }
    const frame = { y: .25, width: .25, height: .25 };
    const video = component(pageId, 'video', { ...frame, layer: -1, x: .125, assetId: 'signal', loop: false, style: { imageFit: 'stretch' } });
    const skin = role === 'flowchart' ? 'alternate' : 'default';
    const spine = component(pageId, 'spine', { ...frame, x: .625, assetId: 'rig_a', spine: { skin, animation: 'swing', autoplay: false, loop: false } });
    const status = component(pageId, 'text', { text: '正在播放', x: .39, y: .18, width: .22, height: .08, style: { fontSize: 24, align: 'center' } });
    const pause = button(pageId, '暂停播放', .41, .28);
    pause.shortcut = 'K_k';
    button(pageId, '返回', .41, .4, 'return');

    const graph = createUiEventGraph(project, pageId, name);
    const owner = { pageId, uiInstanceId: graph.uiInstanceId! };
    const local = { scope: 'page', pageId };
    function step(source: BlueprintNode, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
      const target = node(graph, type, properties);
      const output = source.type.startsWith('event') ? 'exec' : 'exec_out';
      assert.equal(connectBlueprintPins(graph, source.id, output, target.id, 'exec_in'), undefined);
      return target;
    }
    function caption(source: BlueprintNode, value: string) {
      return step(source, 'setUiProperty', { componentId: status.id, property: 'text', value, writeMode: 'override' });
    }
    const play = { componentId: spine.id, animation: 'swing', loop: false, restart: true };
    step(calculate(graph, graph.nodes[0], 'shows', 'add', 1, true), 'playSpine', play);
    const timer = node(graph, 'eventTimer', { ...owner, interval: 2, repeat: false });
    calculate(graph, caption(timer, '校时完成'), 'ticks', 'add', 1, true);
    const click = ensureUiClickEvent(project, graph, pause.id, pageId);
    const resume = node(graph, 'eventKey', { ...owner, key: 'K_RIGHT' });
    for (const [entry, paused] of [[click, true], [resume, false]] as const) {
      const light = step(entry, 'pauseUiVideo', { componentId: video.id, paused });
      const flag = step(light, 'pauseSpine', { componentId: spine.id, paused });
      const label = caption(flag, paused ? '已暂停' : '已续播');
      if (!paused) calculate(graph, label, 'channel', 'add', 1, true);
    }
    for (const key of ['K_k', 'K_ESCAPE']) {
      step(node(graph, 'eventKey', { ...owner, key }), 'setVariable', { ...local, variableId: 'channel', value: -1 });
    }
    const invalid = step(node(graph, 'eventKey', { ...owner, key: 'K_x' }), 'playSpine', play);
    const missing = node(graph, 'getVariable', { variableId: 'missing_motion' });
    assert.equal(connectBlueprintPins(graph, missing.id, 'value', invalid.id, 'animation'), undefined);

    function snapshot(event: BlueprintNode, pin: string, variableId: keyof typeof defaults, counter: string) {
      const write = step(event, 'setVariable', { ...local, variableId, value: defaults[variableId] });
      assert.equal(connectBlueprintPins(graph, event.id, pin, write.id, 'value'), undefined);
      calculate(graph, write, counter, 'add', 1, true);
    }
    snapshot(ensureUiVideoEvent(project, graph, video.id, pageId, 'ended'), 'position', 'position', 'ended');
    snapshot(ensureUiSpineEvent(project, graph, spine.id, pageId, 'completed'), 'skin', 'skin', 'completed');
    snapshot(ensureUiVideoEvent(project, graph, video.id, pageId, 'failed'), 'error', 'video_error', 'failures');
    snapshot(ensureUiSpineEvent(project, graph, spine.id, pageId, 'failed'), 'error', 'spine_error', 'failures');
  }

  page('chapterSelect', '章节选择', 1);
  page('flowchart', '剧情流程图', 5);
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
