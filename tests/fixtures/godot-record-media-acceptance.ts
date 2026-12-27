import assert from 'node:assert/strict';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { projectSchema, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, ensureUiVideoEvent } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { addUiRepeatContent } from '../../src/core/ui-repeat-authoring';
import { validateProject } from '../../src/core/validate';
import { panelMediaProject } from './godot-panel-media-acceptance';
import { calculate } from './godot-ui-events';

export function recordMediaProject() {
  const project = panelMediaProject();
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, history: { layout: 'custom' }, save: { layout: 'custom' },
    gallery: { layout: 'custom' }, musicRoom: { layout: 'custom' }, voiceCollection: { layout: 'custom' } };
  project.assets.push(
    { id: 'harbor', name: '港口', kind: 'image', category: 'scene', path: 'assets/harbor.png' },
    { id: 'bay', name: '海湾', kind: 'image', category: 'scene', path: 'assets/bay.png' },
    { id: 'theme', name: '潮声', kind: 'audio', category: 'bgm', path: 'assets/theme.wav' },
    { id: 'reading', name: '航道通报', kind: 'audio', category: 'voice', path: 'assets/reading.wav' },
  );
  ensureAssetAssignments(project);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  for (const assetId of ['harbor', 'bay', 'theme', 'reading']) passage.lines[0].actions.push({ kind: 'unlock', assetId });

  function component(pageId: string, kind: UiComponent['kind'], patch: Partial<UiComponent>) {
    const root = insertUiAuthoringObject(project, pageId, kind, patch);
    const member = uiObjectMembers(project.ui.components, root.id).find(item => item.kind === kind);
    assert.ok(member);
    return member;
  }
  function button(pageId: string, text: string, action: UiComponent['action'], x: number, y: number) {
    return component(pageId, 'button', { text, tooltip: text, action, x, y, width: .18, height: .09,
      style: { background: '#206359', textColor: '#ffffff', fontSize: 24, radius: 8 } });
  }
  button('ui:main', '开始航行', 'start', .41, .36);
  button('ui:main', '画廊', 'gallery', .41, .5);

  function page(role: 'history' | 'save' | 'gallery' | 'musicRoom' | 'voiceCollection', name: string,
    kind: 'historyList' | 'saveSlots' | 'galleryEntries' | 'musicTrackList' | 'voiceCollection', list: UiComponent['list']) {
    const pageId = 'ui:' + role;
    (project.ui.pageVariables ??= {})[pageId] = [
      { id: 'channel', name: '频道', type: 'number', initial: 1 },
      { id: 'shows', name: '显示次数', type: 'number', initial: 0 },
      { id: 'ticks', name: '校时次数', type: 'number', initial: 0 },
      { id: 'completed', name: '旗语完成次数', type: 'number', initial: 0 },
      { id: 'ended', name: '视频结束次数', type: 'number', initial: 0 },
      { id: 'position', name: '视频结束位置', type: 'number', initial: 0 },
      { id: 'skin', name: '旗语皮肤', type: 'string', initial: '' },
    ];
    component(pageId, 'text', { text: name, x: .07, y: .06, width: .42, height: .1, style: { fontSize: 32 },
      propertyControls: { text: { mode: 'follow', stack: { version: 1, type: 'string', base: { kind: 'template',
        parts: [name, ' · 频道 ', { kind: 'pageState', pageId, variableId: 'channel' }] } } } } });
    const frame = { y: .25, width: .25, height: .25 };
    const video = component(pageId, 'video', { ...frame, x: .125, assetId: 'signal', loop: false, style: { imageFit: 'stretch' } });
    const area = { x: .1, y: .55, width: .8, height: .4 };
    if (kind === 'galleryEntries') {
      const viewport = insertUiObject(project, pageId, undefined, { ...area, name: '画廊列表' });
      const row = insertUiObject(project, pageId, undefined, { name: '图片', parentId: viewport.id, x: 0, y: 0, width: 1, height: .8 });
      row.repeat = { source: kind, pageSize: 1 };
      row.list = list;
      addUiRepeatContent(project, row.id);
    } else {
      component(pageId, kind, { ...area, list });
    }
    const skin = role === 'save' || role === 'musicRoom' ? 'alternate' : 'default';
    const spine = component(pageId, 'spine', { ...frame, x: .625, assetId: 'rig_a', spine: { skin, animation: 'swing', autoplay: false, loop: false } });
    const status = component(pageId, 'text', { text: '正在播放', x: .39, y: .18, width: .22, height: .08,
      style: { fontSize: 24, align: 'center' } });
    const pause = button(pageId, '暂停播放', undefined, .41, .28);
    button(pageId, '返回', 'return', .41, .4);
    if (role === 'gallery') button(pageId, '音乐鉴赏', 'music', .72, .06);
    if (role === 'musicRoom') button(pageId, '语音收藏', 'voiceCollection', .72, .06);

    const graph = createUiEventGraph(project, pageId, name);
    const owner = { pageId, uiInstanceId: graph.uiInstanceId! };
    function node(type: BlueprintNode['type'], properties: BlueprintNode['properties'], source?: BlueprintNode) {
      const item = blueprintNodeDefaults(type, graph.nodes.length);
      Object.assign(item.properties, properties);
      graph.nodes.push(item);
      if (source) {
        const output = source.type.startsWith('event') ? 'exec' : 'exec_out';
        assert.equal(connectBlueprintPins(graph, source.id, output, item.id, 'exec_in'), undefined);
      }
      return item;
    }
    function caption(source: BlueprintNode, value: string) {
      return node('setUiProperty', { componentId: status.id, property: 'text', value, writeMode: 'override' }, source);
    }
    const shown = calculate(graph, graph.nodes[0], 'shows', 'add', 1, true);
    node('playSpine', { componentId: spine.id, animation: 'swing', loop: false, restart: true }, shown);
    const timer = node('eventTimer', { ...owner, interval: 2, repeat: false });
    calculate(graph, caption(timer, '校时完成'), 'ticks', 'add', 1, true);
    if (role === 'history') {
      const review = button(pageId, '复核记录', undefined, .72, .06);
      const request = ensureUiClickEvent(project, graph, review.id, pageId);
      const changed = calculate(graph, request, 'channel', 'add', 1, true);
      caption(node('delay', { seconds: .5 }, changed), '记录已复核');
    }
    const click = ensureUiClickEvent(project, graph, pause.id, pageId);
    const key = node('eventKey', { ...owner, key: 'K_k' });
    for (const [entry, paused] of [[click, true], [key, false]] as const) {
      const light = node('pauseUiVideo', { componentId: video.id, paused }, entry);
      const flag = node('pauseSpine', { componentId: spine.id, paused }, light);
      const label = caption(flag, paused ? '已暂停' : '已续播');
      if (!paused) calculate(graph, label, 'channel', 'add', 1, true);
    }
    const ended = ensureUiVideoEvent(project, graph, video.id, pageId, 'ended');
    const completed = ensureUiSpineEvent(project, graph, spine.id, pageId, 'completed');
    for (const [event, pin, counter] of [[ended, 'position', 'ended'], [completed, 'skin', 'completed']] as const) {
      const write = node('setVariable', { scope: 'page', pageId, variableId: pin, value: pin === 'position' ? 0 : '' }, event);
      assert.equal(connectBlueprintPins(graph, event.id, pin, write.id, 'value'), undefined);
      calculate(graph, write, counter, 'add', 1, true);
    }
  }

  page('history', '航程回顾', 'historyList', { historyRowHeight: 72 });
  page('save', '存档与读档', 'saveSlots', { columns: 2, rows: 1, pageCount: 2, fixedAutoSlot: true, navigation: 'bottom', showDelete: false });
  page('gallery', '画廊', 'galleryEntries', { galleryGroups: [
    { id: 'port', name: '港口', assetIds: ['harbor'] }, { id: 'coast', name: '海湾', assetIds: ['bay'] },
  ] });
  page('musicRoom', '音乐鉴赏', 'musicTrackList', { assetIds: ['theme'], itemHeight: 80 });
  page('voiceCollection', '语音收藏', 'voiceCollection', { assetIds: ['reading'], itemHeight: 80 });
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
