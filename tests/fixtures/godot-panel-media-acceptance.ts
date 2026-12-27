import assert from 'node:assert/strict';
import { spineFixtureAssets } from '../../scripts/lib/ui-spine-fixture';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, projectSchema, type BlueprintNode, type UiComponent } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, ensureUiVideoEvent } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, uiObjectMembers } from '../../src/core/ui-objects';
import { validateProject } from '../../src/core/validate';
import { calculate } from './godot-ui-events';

export function panelMediaProject() {
  const project = createProject('海峡值班室', { confirmationLayout: true });
  project.ui.menuShortcutPage = 'pause';
  project.ui.pages = { say: { layout: 'custom' }, pause: { layout: 'custom' }, preferences: { layout: 'custom' },
    voiceSettings: { layout: 'custom' }, staff: { layout: 'custom' } };
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines = [
    { id: 'watch', text: '请确认航道，再查看各站的信号。', actions: [], textPresentation: { speed: 'instant' } },
    { id: 'depart', text: '船队离开了海峡。', actions: [], textPresentation: { speed: 'instant' } },
  ];
  const rig = spineFixtureAssets.find(asset => asset.id === 'rig_a')!;
  project.assets.push(structuredClone(rig), { id: 'signal', name: '三色灯', kind: 'video', category: 'video', path: 'assets/signal.webm' });
  ensureAssetAssignments(project);
  project.variables.push({ id: 'missing_motion', name: '缺失的旗语', type: 'string', initial: 'missing_swing', persistent: false });

  function page(role: 'say' | 'pause' | 'preferences' | 'voiceSettings' | 'staff', name: string, channel: number) {
    const pageId = 'ui:' + role;
    const prefix = role.toLowerCase() + '_';
    (project.ui.pageVariables ??= {})[pageId] = [{ id: 'channel', name: '频道', type: 'number', initial: channel }];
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
    function component(kind: UiComponent['kind'], patch: Partial<UiComponent>) {
      const root = insertUiAuthoringObject(project, pageId, kind, patch);
      const member = uiObjectMembers(project.ui.components, root.id).find(item => item.kind === kind);
      assert.ok(member);
      return member;
    }
    function button(text: string, offset: number, action?: UiComponent['action'], top = .79) {
      return component('button', { text, tooltip: text, action, x: offset, y: top, width: .2, height: .1,
        style: { background: '#206359', textColor: '#ffffff', fontSize: 24, radius: 8 } });
    }
    const row = { x: .1, width: .8, height: .1, style: { align: 'center' as const, fontSize: 28 } };
    component('text', { ...row, y: .08, text: name, propertyControls: { text: { mode: 'follow', stack: {
      version: 1, type: 'string', base: { kind: 'template', parts: [name, ' · 频道 ', { kind: 'pageState', pageId, variableId: 'channel' }] },
    } } } });
    const status = component('text', { ...row, y: .51, text: role === 'say' ? '待确认' : '正在播放' });
    function caption(source: BlueprintNode, value: string) {
      return node('setUiProperty', { componentId: status.id, property: 'text', value, writeMode: 'override' }, source);
    }
    const resume = node('eventKey', { ...owner, key: 'K_k' });
    if (role === 'say') {
      component('text', { ...row, y: .72, height: .18, text: '', binding: 'dialogue' });
      calculate(graph, caption(resume, '航道已确认'), 'channel', 'add', 1, true);
      caption(node('eventTimer', { ...owner, interval: 3, repeat: false }), '航道复核完成');
      return;
    }

    for (const [suffix, initial] of Object.entries({ shows: 0, ticks: 0, completed: 0, ended: 0, position: 0, skin: '',
      failures: 0, video_error: '', spine_error: '' })) {
      const id = prefix + suffix;
      project.variables.push({ id, name: id, type: typeof initial === 'number' ? 'number' : 'string', initial, persistent: false });
    }
    const frame = { y: .25, width: .25, height: .25 };
    const video = component('video', { ...frame, x: .125, assetId: 'signal', loop: false, style: { imageFit: 'stretch' } });
    const skin = role === 'pause' || role === 'voiceSettings' ? 'alternate' : 'default';
    const spine = component('spine', { ...frame, x: .625, assetId: rig.id, spine: { skin, animation: 'swing', autoplay: false, loop: false } });
    const play = { componentId: spine.id, animation: 'swing', loop: false, restart: true };
    const shown = calculate(graph, graph.nodes[0], prefix + 'shows', 'add', 1);
    node('playSpine', play, shown);
    const timer = node('eventTimer', { ...owner, interval: 2, repeat: false });
    calculate(graph, caption(timer, '校时完成'), prefix + 'ticks', 'add', 1);
    const click = ensureUiClickEvent(project, graph, button('暂停视频', .04).id, pageId);
    caption(node('pauseUiVideo', { componentId: video.id, paused: true }, click), '视频已暂停');
    const flag = addUiObjectComponent(project, pageId, spine.objectId!, 'button', { name: '暂停旗语', tooltip: '暂停旗语' });
    node('pauseSpine', { componentId: spine.id, paused: true }, ensureUiClickEvent(project, graph, flag.id, pageId));
    const continued = node('playUiVideo', { componentId: video.id, restart: false }, resume);
    const waving = node('pauseSpine', { componentId: spine.id, paused: false }, continued);
    calculate(graph, caption(waving, '已续播'), 'channel', 'add', 1, true);
    const invalid = node('playSpine', play, node('eventKey', { ...owner, key: 'K_x' }));
    const missing = node('getVariable', { variableId: 'missing_motion' });
    assert.equal(connectBlueprintPins(graph, missing.id, 'value', invalid.id, 'animation'), undefined);

    function record(event: BlueprintNode, pin: string, field: string, counter: string) {
      const source = pin === 'position' ? node('delay', { seconds: .5 }, event) : event;
      const save = node('setVariable', { variableId: prefix + field, value: pin === 'position' ? 0 : '' }, source);
      assert.equal(connectBlueprintPins(graph, event.id, pin, save.id, 'value'), undefined);
      calculate(graph, save, prefix + counter, 'add', 1);
    }
    record(ensureUiVideoEvent(project, graph, video.id, pageId, 'ended'), 'position', 'position', 'ended');
    record(ensureUiSpineEvent(project, graph, spine.id, pageId, 'completed'), 'skin', 'skin', 'completed');
    record(ensureUiVideoEvent(project, graph, video.id, pageId, 'failed'), 'error', 'video_error', 'failures');
    record(ensureUiSpineEvent(project, graph, spine.id, pageId, 'failed'), 'error', 'spine_error', 'failures');

    if (role === 'pause') {
      button('设置', .28, 'preferences');
      button('存档', .52, 'save');
      button('读档', .52, 'load', .65);
    }
    if (role === 'preferences') {
      button('角色音量', .28, 'voiceSettings');
      button('制作人员', .52, 'staff').confirmBeforeClick = { inputs: { message: '查看制作人员？' } };
    }
    if (role === 'voiceSettings') component('preference', { ...row, y: .63, preference: 'characterVolume', text: '旁白音量' });
    if (role === 'staff') component('staffRoll', { ...row, y: .63, text: '编剧　江澄　　美术　林汐' });
    button(role === 'pause' ? '继续游戏' : '返回', .76, 'return');
  }

  page('say', '航行日志', 70);
  page('pause', '暂停菜单', 10);
  page('preferences', '设置', 20);
  page('voiceSettings', '角色音量', 30);
  page('staff', '制作人员', 40);
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
