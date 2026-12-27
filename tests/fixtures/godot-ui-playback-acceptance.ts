import assert from 'node:assert/strict';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { addGameRuntimeUiObject } from '../../src/core/game-runtime-ui';
import type { BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { addUiAnimationTrack, createUiAnimationClip } from '../../src/core/ui-animation-clips';
import { addUiAudioSource } from '../../src/core/ui-audio-source';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject, uiObjectRoot } from '../../src/core/ui-objects';
import { failureGamePage } from './godot-game-pages';

export const playbackTones = [
  { id: 'signal_tone', name: '双路信号', frequency: 440 },
  { id: 'relay_tone', name: '常驻中继', frequency: 330 },
  { id: 'override_tone', name: '手动换音', frequency: 660 },
  { id: 'dynamic_tone', name: '动态换音', frequency: 523 },
];

export function uiPlaybackProject() {
  const { project, plan: { pageId, callId, buttons } } = failureGamePage();
  project.name = '信号室 · 声画联动';
  project.playerDefaults = { masterVolume: .5, soundVolume: .5, ambientVolume: .75 };
  for (const { id, name } of playbackTones) {
    project.assets.push({ id, name, kind: 'audio', category: 'sound', path: 'assets/' + id + '.wav' });
  }
  ensureAssetAssignments(project);
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  const graph = project.blueprints.find(item => item.uiPageId === pageId)!;
  const title = page.components.find(item => item.kind === 'text' && item.name === '页面标题')!;
  const background = page.components.find(item => item.kind === 'image' && item.name === '页面背景')!;
  title.text = project.name;
  uiObjectRoot(page.components, title.id)!.y = .09;
  uiObjectRoot(page.components, buttons.close)!.x = .675;
  graph.nodes.find(item => item.type === 'closeUiPage')!.properties.result = 'success';
  page.background = '#081526';
  background.style = { ...background.style, background: page.background };

  function marker(name: string, left: number, top: number, color: string, opacity: number) {
    const owner = insertUiObject(project, pageId, undefined, { name, x: left, y: top, width: .125, height: .125 });
    owner.style = { opacity };
    const surface = addUiObjectComponent(project, pageId, owner.id, 'image', {
      name, imageMode: 'color', style: { background: color, borderWidth: 0, radius: 12 },
    });
    insertUiObject(project, pageId, 'text', { text: name, x: .125, y: top - .06, width: .75, height: .055,
      style: { textColor: color, fontSize: 22 } });
    return { owner, surfaceId: surface.id };
  }
  const signal = marker('命名动画    正放 W    往返 G    循环 F    停止 D        单属性    移动 M    到终点 N', .125, .3125, '#19edff', 1);
  const echo = marker('相对预设    向右偏移 37.5%    不透明度减半', .25, .5, '#ffb420', .75);
  insertUiObject(project, pageId, 'text', { x: .04, y: .85, width: .92, height: .08,
    text: '音效    暂停 P    继续 U    重播 R    停止 S    对照 B    换音 O          常驻    播放 H    暂停 J    继续 K',
    style: { align: 'center', fontSize: 20, textColor: '#c1d1e4' } });
  const main = addUiAudioSource(project, pageId, signal.owner.id);
  const peer = addUiAudioSource(project, pageId, echo.owner.id);
  Object.assign(main.audioSource!, { assetId: 'signal_tone', autoplay: true, loop: true, volume: .8 });
  Object.assign(peer.audioSource!, { assetId: 'signal_tone', loop: true, volume: .4 });
  const { root } = addGameRuntimeUiObject(project, '常驻中继');
  const hudPageId = project.gameRuntime!.pageId!;
  Object.assign(root, { x: .075, y: .15, width: .32, height: .09 });
  addUiObjectComponent(project, hudPageId, root.id, 'text', { text: '信号室  ·  常驻中继', style: { textColor: '#19edff', fontSize: 26 } });
  const relay = addUiAudioSource(project, hudPageId, root.id);
  Object.assign(relay.audioSource!, { assetId: 'relay_tone', mixer: 'ambient', loop: true, volume: .6 });
  const hudGraph = createUiEventGraph(project, hudPageId, '常驻画布入场');
  const appear = blueprintNodeDefaults('animateUiProperty');
  Object.assign(appear.properties, { componentId: root.id, property: 'x', value: .1, duration: 0 });
  hudGraph.nodes.push(appear);
  assert.equal(connectBlueprintPins(hudGraph, hudGraph.nodes[0].id, 'exec', appear.id, 'exec_in'), undefined);
  const speaker = insertUiObject(project, 'ui:say', undefined, { name: '对白音源', width: 0, height: 0 });
  const dialogue = addUiAudioSource(project, 'ui:say', speaker.id);
  Object.assign(dialogue.audioSource!, { assetId: 'signal_tone', autoplay: true, loop: true, volume: .1 });

  const clip = createUiAnimationClip(project, pageId);
  clip.name = '信号横移';
  clip.duration = 1;
  addUiAnimationTrack(clip, signal.owner, 'x').keys[1].value = .75;
  addUiAnimationTrack(clip, signal.owner, 'opacity').keys[1].value = .5;
  project.ui.animationPresets = [{ id: 'relay_shift', name: '回声偏移', duration: 1, tracks: [
    { property: 'x', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: 1, value: .375, easing: 'linear' }] },
    { property: 'opacity', keys: [{ time: 0, value: 1, easing: 'linear' }, { time: 1, value: .5, easing: 'linear' }] },
  ] }];
  project.variables.push(
    { id: 'shown', name: '显示事件已继续', type: 'boolean', initial: false, persistent: false },
    { id: 'reverse_position', name: '倒放后的位置', type: 'number', initial: -1, persistent: false },
    { id: 'forward_opacity', name: '正放后的不透明度', type: 'number', initial: -1, persistent: false },
    { id: 'preset_done', name: '预设已结束', type: 'boolean', initial: false, persistent: false },
    { id: 'playback_asset', name: '动态音频素材', type: 'asset', assetKind: 'audio', initial: 'signal_tone', persistent: false },
  );

  function node(type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const created = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(created.properties, properties);
    graph.nodes.push(created);
    synchronizeBlueprintNodeValuePins(project, graph, created);
    return created;
  }
  function append(previous: BlueprintNode, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const action = node(type, properties);
    const output = previous.type.startsWith('event') ? 'exec' : 'exec_out';
    assert.equal(connectBlueprintPins(graph, previous.id, output, action.id, 'exec_in'), undefined);
    return action;
  }
  function readAfter(previous: BlueprintNode, property: 'x' | 'opacity', variableId: string) {
    const read = node('getUiProperty', { componentId: signal.owner.id, property });
    const write = append(previous, 'setVariable', { variableId });
    assert.equal(connectBlueprintPins(graph, read.id, 'value', write.id, 'value'), undefined);
  }
  function button(text: string, left: number) {
    const owner = insertUiAuthoringObject(project, pageId, 'button', {
      name: text, text, action: undefined, x: left, y: .7, width: .2, height: .1,
      style: { background: '#244569', hoverBackground: '#326591', textColor: '#ffffff', fontSize: 26 },
    });
    const input = page.components.find(item => item.objectId === owner.id && item.kind === 'button')!;
    return { id: input.id, event: ensureUiClickEvent(project, graph, input.id, pageId) };
  }
  const key = (code: string) => node('eventKey', { key: 'K_' + code, pageId, uiInstanceId: graph.uiInstanceId ?? '' });
  const reverse = button('倒放至起点', .125);
  const preset = button('播放相对预设', .4);
  const animationId = clip.id;
  const show = graph.nodes.find(item => item.type === 'event')!;
  const start = append(show, 'playUiAnimation', { animationId, playMode: 'forward', wait: false });
  append(start, 'setVariable', { variableId: 'shown', value: true });
  readAfter(append(reverse.event, 'playUiAnimation', { animationId, playMode: 'reverse', wait: true }), 'x', 'reverse_position');
  readAfter(append(key('w'), 'playUiAnimation', { animationId, playMode: 'forward', wait: true }), 'opacity', 'forward_opacity');
  append(key('g'), 'playUiAnimation', { animationId, playMode: 'pingpong', wait: false });
  append(key('f'), 'playUiAnimation', { animationId, playMode: 'forward', loops: 0, wait: false });
  append(key('d'), 'stopUiAnimationPlayback', { animationId, finish: false });
  const horizontal = { componentId: signal.owner.id, property: 'x' };
  append(key('m'), 'animateUiProperty', { ...horizontal, value: .75, duration: 1, easing: 'linear', wait: false });
  append(key('n'), 'stopUiAnimation', { ...horizontal, finish: true });
  const shift = append(preset.event, 'playUiAnimationPreset', { componentId: echo.owner.id, presetId: 'relay_shift', wait: true });
  append(shift, 'setVariable', { variableId: 'preset_done', value: true });

  append(key('b'), 'playAudio', { componentId: peer.id });
  append(key('p'), 'pauseAudio', { componentId: main.id, paused: true });
  append(key('u'), 'pauseAudio', { componentId: main.id, paused: false });
  append(key('r'), 'playAudio', { componentId: main.id, restart: true });
  append(key('s'), 'stopAudio', { componentId: main.id });
  append(key('o'), 'playAudio', { componentId: main.id, assetId: 'override_tone' });
  const dynamicAudio = append(key('y'), 'playAudio', { componentId: peer.id });
  assert.equal(connectBlueprintPins(graph, node('getVariable', { variableId: 'playback_asset' }).id, 'value', dynamicAudio.id, 'assetId'), undefined);
  append(key('h'), 'playAudio', { componentId: relay.id });
  append(key('j'), 'pauseAudio', { componentId: relay.id, paused: true });
  append(key('k'), 'pauseAudio', { componentId: relay.id, paused: false });
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, plan: {
    pageId, callId, hudPageId, animationId, mainId: main.id, peerId: peer.id, relayId: relay.id,
    hudRootId: root.id, dialogueId: dialogue.id,
    signalId: signal.owner.id, signalSurface: signal.surfaceId, echoId: echo.owner.id, echoSurface: echo.surfaceId,
    buttons: { ...buttons, reverse: reverse.id, preset: preset.id },
  } };
}
