import assert from 'node:assert/strict';
import test from 'node:test';
import { godotComponentsFixture } from '../scripts/lib/godot-components-fixture';
import { createRuntimeComponentExecutor } from '../src/core/runtime-component-transaction';
import { runtimeObjectPlan } from '../src/core/runtime-object-plan';
import { attachStoryObjectBlueprint } from '../src/core/story-object-authoring';
import { compileGodotStory } from '../src/runtime/godot-story';

function fixture() {
  const project = godotComponentsFixture();
  const source = project.gameRuntime!.objects[0].components[0].behavior!;
  const scene = attachStoryObjectBlueprint(project, { kind: 'scene', sceneId: project.scenes[0].id }, source.graphId);
  scene.behavior.id = 'scene_counter';
  scene.behavior.inputs = structuredClone(source.inputs);
  return project;
}

test('三种宿主共用挂载和事件顺序，场景与常驻组件各有独立状态', () => {
  const project = fixture();
  const original = structuredClone(project);
  const { mounts, problems } = runtimeObjectPlan(project);
  assert.deepEqual(problems, []);
  assert.deepEqual(mounts.map(item => item.id), ['counter_a', 'counter_b', 'listener', 'scene_counter']);
  assert.deepEqual(mounts.map(item => item.scope), ['runtime', 'runtime', 'runtime', 'story']);
  assert.deepEqual(mounts[3].target, { kind: 'scene', sceneId: project.scenes[0].id });
  assert.notEqual(mounts[0].state, mounts[3].state);
  assert.equal(mounts[0].fields.current.id, 'value_a');
  assert.equal(mounts[1].fields.current.id, 'value_b');
  assert.equal(mounts[0].events[1].interval, .5);
  assert.equal(mounts[2].events[0].message, 'counter.ready');
  assert.deepEqual(createRuntimeComponentExecutor(project).problems, []);
  const { book, diagnostics } = compileGodotStory(project, {}, 'scope');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(project, original);
});

test('关闭挂载和宿主后仅保留有效对象，跨作用域标识冲突不会被后注册者覆盖', () => {
  const project = fixture();
  const [first, second] = project.gameRuntime!.objects;
  first.components[0].enabled = false;
  second.enabled = false;
  assert.deepEqual(runtimeObjectPlan(project).mounts.map(item => item.id), ['listener', 'scene_counter']);
  assert.deepEqual(runtimeObjectPlan(project, { scope: 'story' }).mounts.map(item => item.id), ['scene_counter']);
  assert.deepEqual(runtimeObjectPlan(project, { active: new Set() }).mounts.map(item => item.id), ['scene_counter']);
  project.storyObjects![0].components[0].id = 'listener';
  const collision = runtimeObjectPlan(project);
  assert.match(collision.problems.join(' '), /实例标识重复/);
  assert.deepEqual(collision.mounts, []);
  assert.match(createRuntimeComponentExecutor(project).problems.join(' '), /实例标识重复/);
});

test('关闭的挂载不参与事件检查，失效的目标和未授权的字段不会进入运行清单', () => {
  const project = fixture();
  const object = project.storyObjects![0];
  object.target = { kind: 'scene', sceneId: 'missing' };
  const binding = project.gameRuntime!.objects[0].components[0].behavior!;
  binding.inputs.current = { source: 'variable', variableId: 'value_a', access: 'read' };
  const plan = runtimeObjectPlan(project);
  assert.match(plan.problems.join(' '), /目标已不存在/);
  assert.match(plan.problems.join(' '), /甲钟塔.*允许修改/);
  assert.deepEqual(plan.mounts.map(item => item.id), ['counter_b', 'listener']);
  binding.enabled = false;
  object.components[0].enabled = false;
  assert.deepEqual(runtimeObjectPlan(project).problems, []);
});
