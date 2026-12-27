import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RuntimeEvent } from '../src/core/bridge';
import { addGameRuntimeBuiltin, addGameRuntimeObject } from '../src/core/game-runtime';
import { createGameRuntimeBlueprint } from '../src/core/game-runtime-blueprint-authoring';
import { createProject, type Project } from '../src/core/model';
import { createStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { PreviewComponentWatch } from '../src/renderer/PreviewComponentWatch';

function render(project: Project, componentWatch?: RuntimeEvent['componentWatch']) {
  return renderToStaticMarkup(<PreviewComponentWatch project={project} paused={false} blocked={false}
    position={{ kind: 'position', message: '', componentWatch }} onAction={async () => assert.fail('渲染时不应定位蓝图')} />);
}

test('无挂载、只有内置设置或没有实际快照时不占用运行状态面板', () => {
  const project = createProject();
  const empty = { total: 0, instances: [] };
  assert.equal(render(project, empty), '');
  const host = addGameRuntimeObject(project, '声音');
  addGameRuntimeBuiltin(project, host.id, 'audioSettings');
  assert.equal(render(project, empty), '');
  createGameRuntimeBlueprint(project, host.id, 'timer');
  assert.equal(render(project), '');
});

test('在场挂载尚未进入时仍能展开已上报的零实例快照', () => {
  const project = createProject();
  createStoryObjectBlueprint(project, { kind: 'scene', sceneId: project.scenes[0].id }, 'presence');
  assert.equal(render(project), '');
  const markup = render(project, { total: 0, instances: [] });
  assert.match(markup, /aria-expanded="false"/);
  assert.match(markup, /0 个实例 · 启用 0/);
  assert.doesNotMatch(markup, /搜索组件实例|组件详情/);
});

test('折叠行按快照统计启用数，不显示私有值或内部标识', () => {
  const project = createProject();
  const instances = [true, false].map(active => {
    const host = addGameRuntimeObject(project, active ? '晨钟' : '暮鼓');
    const { graph, component } = createGameRuntimeBlueprint(project, host.id, 'timer');
    return { hostId: host.id, mountId: component.id, graphId: graph.id, active, timers: { tick: 13 }, state: {} };
  });
  const markup = render(project, { total: instances.length, instances });
  assert.match(markup, /2 个实例 · 启用 1/);
  assert.doesNotMatch(markup, /gameobject_|gamecomponent_|晨钟|暮鼓|13 次|计时秒数/);
});
