import assert from 'node:assert/strict';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import type { BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiVideoEvent, uiPageComponents } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { calculate } from './godot-ui-events';
import { controlledVideoGamePage } from './godot-ui-page-video';

export function videoSystemControls() {
  const { project, page, callId, contain } = controlledVideoGamePage();
  const titleId = 'ui:main';
  const endingId = 'ui:gameOver';
  const hudId = 'video_canvas';
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, gameOver: { layout: 'custom' } };
  project.ui.customPages.push({ id: hudId, name: '常驻画布', modal: false, components: [] });
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻对象', pageId: hudId, objects: [] };
  project.assets.push(
    { id: 'title_movie', name: '标题视频', kind: 'video', category: 'video', path: 'assets/title.webm' },
    { id: 'ending_movie', name: '结束页视频', kind: 'video', category: 'video', path: 'assets/ending.webm' },
    { id: 'ending_cover', name: '结束页封面', kind: 'image', category: 'ui', path: 'assets/ending-cover.png' },
    { id: 'hud_movie', name: '常驻视频', kind: 'video', category: 'video', path: 'assets/hud.webm' },
    { id: 'system_loop', name: '循环对照', kind: 'video', category: 'video', path: 'assets/loop.webm' },
    { id: 'system_cover', name: '系统页封面', kind: 'image', category: 'ui', path: 'assets/system-cover.png' },
  );
  ensureAssetAssignments(project);

  function button(pageId: string, text: string, left: number, top: number, width: number, action?: 'start' | 'return') {
    const owner = insertUiAuthoringObject(project, pageId, 'button', { name: text, text, action, x: left, y: top, width, height: .095 });
    const member = uiPageComponents(project, pageId).find(item => item.objectId === owner.id && item.kind === 'button');
    assert.ok(member);
    return member.id;
  }

  function controls(pageId: string, scope: 'title' | 'ending' | 'hud', name: string, posterId = 'system_cover') {
    const assetId = scope + '_movie';
    const area = { y: .375, width: .25, height: .25 };
    const screen = insertUiObject(project, pageId, undefined, { ...area, name: '受控视频', x: .1875 });
    const target = addUiObjectComponent(project, pageId, screen.id, 'video', {
      name: '单次播放', assetId, posterId, loop: false, style: { imageFit: 'stretch' },
    });
    const other = insertUiObject(project, pageId, undefined, { ...area, name: '循环对照', x: .5625 });
    const mirror = addUiObjectComponent(project, pageId, other.id, 'video', {
      name: '循环播放', assetId: 'system_loop', loop: true, style: { imageFit: 'stretch' },
    });
    const graph = createUiEventGraph(project, pageId, name + '视频控制');
    function append(source: BlueprintNode, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
      const node = blueprintNodeDefaults(type, graph.nodes.length);
      Object.assign(node.properties, properties);
      graph.nodes.push(node);
      const output = source.type.startsWith('event') ? 'exec' : 'exec_out';
      assert.equal(connectBlueprintPins(graph, source.id, output, node.id, 'exec_in'), undefined);
      return node;
    }

    const buttons: Record<string, string> = {};
    const commands = [
      ['play', '播放', 'playUiVideo', { restart: false }],
      ['pause', '暂停', 'pauseUiVideo', { paused: true }],
      ['resume', '继续', 'pauseUiVideo', { paused: false }],
      ['stop', '停止', 'stopUiVideo', {}],
      ['restart', '从头重播', 'playUiVideo', { restart: true }],
    ] as const;
    for (const [index, [key, text, type, settings]] of commands.entries()) {
      buttons[key] = button(pageId, text, .06 + index * .18, .16, .16);
      const click = ensureUiClickEvent(project, graph, buttons[key], pageId);
      append(click, type, { componentId: target.id, ...settings });
    }

    const guardId = scope + '_loop_event';
    project.variables.push({ id: guardId, name: name + '循环视频误报', type: 'boolean', initial: false, persistent: false });
    for (const trigger of ['ended', 'failed'] as const) {
      const guard = ensureUiVideoEvent(project, graph, mirror.id, pageId, trigger);
      append(guard, 'setVariable', { variableId: guardId, value: true });
      const event = ensureUiVideoEvent(project, graph, target.id, pageId, trigger);
      const prefix = scope + '_' + trigger + '_';
      const fields = [
        ['assetId', 'asset', { type: 'asset', assetKind: 'video', initial: 'signal' }],
        ['position', 'position', { type: 'number', initial: -1 }],
        ['duration', 'duration', { type: 'number', initial: -1 }],
        ['durationKnown', 'known', { type: 'boolean', initial: trigger === 'failed' }],
        ['error', 'error', { type: 'string', initial: '尚无反馈' }],
      ] as const;
      let tail = event;
      for (const [pin, field, definition] of fields) {
        const variableId = prefix + field;
        project.variables.push({ id: variableId, name: variableId, persistent: false, ...definition });
        tail = append(tail, 'setVariable', { variableId });
        assert.equal(connectBlueprintPins(graph, event.id, pin, tail.id, 'value'), undefined);
      }
      const count = prefix + 'count';
      project.variables.push({ id: count, name: count, type: 'number', initial: 0, persistent: false });
      calculate(graph, tail, count, 'add', 1);
    }
    return { pageId, scope, name, assetId, posterId, componentId: target.id, mirrorId: mirror.id, buttons };
  }

  const title = controls(titleId, 'title', '标题页');
  title.buttons.start = button(titleId, '开始游戏', .37, .79, .26, 'start');
  const ending = controls(endingId, 'ending', '结束页', 'ending_cover');
  ending.buttons.return = button(endingId, '返回标题', .37, .79, .26, 'return');
  const hud = controls(hudId, 'hud', '常驻画布');
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, plan: { title, ending, hud, callId, pageId: page.id, componentId: contain.id } };
}
