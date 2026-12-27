import assert from 'node:assert/strict';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { ensureUiVideoEvent } from '../../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { failureGamePage } from './godot-game-pages';

export function videoGamePage() {
  const { project, plan: { pageId, callId } } = failureGamePage();
  const page = project.ui.customPages.find(item => item.id === pageId)!;
  page.background = '#000000';
  const background = page.components.find(item => item.kind === 'image' && item.imageMode === 'color' && item.name === '页面背景')!;
  background.style = { ...background.style, background: page.background };
  project.assets.push(
    { id: 'signal', name: '三色信号', kind: 'video', category: 'video', path: 'assets/signal.webm' },
    { id: 'cover_art', name: '结束封面', kind: 'image', category: 'ui', path: 'assets/cover.png' },
  );
  ensureAssetAssignments(project);
  project.variables.push(
    { id: 'show_screen', name: '显示左侧画面', type: 'boolean', initial: true, persistent: false },
    { id: 'screen_width', name: '右侧画面宽度', type: 'number', initial: .25, persistent: false },
  );
  const area = { y: .375, width: .25, height: .25 };
  const left = insertUiObject(project, pageId, undefined, { ...area, x: .0625, name: '左侧放映机',
    propertyControls: { visible: { mode: 'follow', parameterId: 'show_screen' } } });
  const stretch = addUiObjectComponent(project, pageId, left.id, 'video', { name: '自动循环' });
  const center = insertUiObject(project, pageId, undefined, { ...area, x: .375, name: '中央放映机' });
  const contain = addUiObjectComponent(project, pageId, center.id, 'video', {
    name: '单次播放', loop: false, posterId: 'cover_art', style: { imageFit: 'contain' },
  });
  const right = insertUiObject(project, pageId, undefined, { ...area, x: .6875, name: '右侧放映机',
    propertyControls: { width: { mode: 'follow', parameterId: 'screen_width' } } });
  const cover = addUiObjectComponent(project, pageId, right.id, 'video', { name: '裁切播放', style: { imageFit: 'cover' } });
  return { project, page, callId, left, stretch, contain, cover };
}

export function controlledVideoGamePage() {
  const fixture = videoGamePage();
  const { project, page, stretch, contain, cover } = fixture;
  const graph = project.blueprints.find(item => item.uiPageId === page.id)!;
  project.assets.push({ id: 'signal_once', name: '单次信号', kind: 'video', category: 'video', path: 'assets/signal-once.webm' });
  ensureAssetAssignments(project);
  contain.assetId = 'signal_once';
  project.variables.push(
    { id: 'movie_ended', name: '播放结束次数', type: 'number', initial: 0, persistent: false },
    { id: 'movie_failed', name: '播放失败次数', type: 'number', initial: 0, persistent: false },
    { id: 'movie_asset', name: '事件视频', type: 'asset', assetKind: 'video', initial: 'signal', persistent: false },
    { id: 'movie_position', name: '事件位置', type: 'number', initial: -1, persistent: false },
    { id: 'movie_duration', name: '事件时长', type: 'number', initial: -1, persistent: false },
    { id: 'movie_known', name: '事件时长已知', type: 'boolean', initial: false, persistent: false },
    { id: 'movie_error', name: '事件错误信息', type: 'string', initial: '尚无反馈', persistent: false },
    { id: 'loop_ended', name: '循环视频误报结束', type: 'boolean', initial: false, persistent: false },
    { id: 'close_after_movie', name: '看完关闭页面', type: 'boolean', initial: false, persistent: false },
  );
  stretch.assetParameterId = 'movie_asset';
  function node(type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const item = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(item.properties, properties);
    graph.nodes.push(item);
    return item;
  }
  function wire(source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
    assert.equal(connectBlueprintPins(graph, source.id, output, target.id, input), undefined);
  }
  function next(source: BlueprintNode, target: BlueprintNode) {
    wire(source, source.type.startsWith('event') ? 'exec' : 'exec_out', target, 'exec_in');
    return target;
  }
  const key = (code: string) => node('eventKey', { key: 'K_' + code, pageId: page.id });
  const componentId = contain.id;
  next(graph.nodes.find(item => item.type === 'event')!, node('pauseUiVideo', { componentId }));
  const pause = next(key('p'), node('pauseUiVideo', {}));
  const owner = node('getUiObject', { pageId: page.id, objectId: contain.objectId! });
  const member = node('getUiObjectComponent', { pageId: page.id, memberId: componentId, memberKind: 'video' });
  wire(owner, 'object', member, 'object');
  wire(member, 'component', pause, 'componentId');
  wire(node('getVariable', { variableId: 'show_screen' }), 'value', pause, 'paused');
  next(key('u'), node('pauseUiVideo', { componentId, paused: false }));
  next(key('y'), node('playUiVideo', { componentId }));
  next(key('r'), node('playUiVideo', { componentId, restart: true }));
  next(key('s'), node('stopUiVideo', { componentId }));
  const pending = next(key('x'), node('stopUiVideo', { componentId }));
  next(pending, node('delay', { seconds: 1 }));
  const stop = next(key('t'), node('stopUiVideo', { componentId }));
  const replay = next(stop, node('playUiVideo', { componentId }));
  next(replay, node('pauseUiVideo', { componentId }));
  next(key('a'), node('setVariable', { variableId: 'close_after_movie', value: true }));
  next(ensureUiVideoEvent(project, graph, cover.id, page.id, 'ended'), node('setVariable', { variableId: 'loop_ended', value: true }));
  for (const trigger of ['ended', 'failed'] as const) {
    const entry = ensureUiVideoEvent(project, graph, componentId, page.id, trigger);
    const variableId = 'movie_' + trigger;
    const count = node('math', { operation: 'add', b: 1 });
    wire(node('getVariable', { variableId }), 'value', count, 'a');
    let tail = next(entry, node('setVariable', { variableId }));
    wire(count, 'result', tail, 'value');
    for (const [pin, target] of Object.entries({ assetId: 'movie_asset', position: 'movie_position', duration: 'movie_duration',
      durationKnown: 'movie_known', error: 'movie_error' })) {
      tail = next(tail, node('setVariable', { variableId: target }));
      wire(entry, pin, tail, 'value');
    }
    if (trigger === 'ended') {
      const branch = next(tail, node('branch', {}));
      wire(node('getVariable', { variableId: 'close_after_movie' }), 'value', branch, 'condition');
      const close = node('closeUiPage', { pageId: page.id, result: 'success', reason: 'completed', out_attempt: '已放映' });
      wire(branch, 'true', close, 'exec_in');
    }
  }
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { ...fixture, graph, member };
}
