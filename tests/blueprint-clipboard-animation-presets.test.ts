import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment, type BlueprintFragment } from '../src/core/blueprint-clipboard';
import { assertBlueprintFragmentIntact } from '../src/core/blueprint-clipboard-integrity';
import { pasteReviewedBlueprintFragment, reviewBlueprintFragmentPaste } from '../src/core/blueprint-clipboard-mapping';
import { createProject, projectSchema, type BlueprintGraph, type Project } from '../src/core/model';
import { uiAnimationPresetProjectFormat } from '../src/core/project-format';
import { mutateProject, projectReadSnapshot } from '../src/core/project-mutation';
import type { UiAnimationPreset } from '../src/core/ui-animation-presets';

const motion: UiAnimationPreset = { id: 'precise_movement', name: '海浪晃动', duration: .8, tracks: [
  { property: 'x', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: .8, value: .06, easing: 'ease' }] },
] };
const official = 'builtin_fade_in';
const position = { x: 160, y: 240 };

function fixture() {
  const project = createProject('不在分享文本中公开的作品名');
  const graph = createBlueprintGraph('ui', '页面事件'); graph.uiPageId = 'ui:main'; graph.uiInstanceId = 'base';
  project.blueprints.push(graph);
  project.ui.components.push({ id: 'window', kind: 'panel', objectRoot: true, page: 'main', x: 0, y: 0, width: .7, height: .6, text: '' });
  const add = (presetId: string) => {
    const node = blueprintNodeDefaults('playUiAnimationPreset');
    Object.assign(node.properties, { componentId: 'window', presetId });
    graph.nodes.push(node);
    return node;
  };
  return { project, graph, add };
}

const review = (target: { project: Project; graph: BlueprintGraph }, fragment: BlueprintFragment) => reviewBlueprintFragmentPaste(target.project, target.graph, fragment, new Map());

test('v6 聊天文本只带被选节点的作者曲线，保持连线及旧字段，导入可以一次写入图和预设', () => {
  const source = fixture(), target = fixture();
  source.project.ui.animationPresets = [structuredClone(motion), { ...motion, id: 'not_shared', name: '未分享的动画' }];
  const first = source.add(motion.id), second = source.add(motion.id), last = source.add(official);
  assert.equal(connectBlueprintPins(source.graph, first.id, 'exec_out', second.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(source.graph, second.id, 'exec_out', last.id, 'exec_in'), undefined);
  const blank = structuredClone(target.project);
  const original = captureBlueprintFragment(source.project, source.graph, [first.id, second.id, last.id]), text = serializeBlueprintFragment(original);
  const fragment = parseBlueprintFragment('```json\n' + text + '\n```');
  assert.deepEqual(fragment, original); assert.equal(fragment.version, 6);
  assert.deepEqual(fragment.animationPresets, [motion]);
  assert.equal(fragment.links.length, 2);
  assert.doesNotMatch(text, /未分享的动画|不在分享文本中公开的作品名/);
  const assessment = review(target, fragment);
  assert.deepEqual(assessment.conflicts, []);
  assert.match(assessment.warnings.join(' '), /将同时导入界面动画预设/);
  const committed = mutateProject(target.project, draft => {
    const graph = draft.blueprints.find(item => item.id === target.graph.id)!;
    const inserted = pasteReviewedBlueprintFragment(draft, graph, assessment, position);
    assertBlueprintFragmentIntact(blank.blueprints[0], projectReadSnapshot(draft).blueprints[0], assessment.fragment, inserted);
  });
  assert.deepEqual(target.project, blank);
  assert.deepEqual(committed.ui.animationPresets, [motion]);
  assert.equal(projectSchema.parse(JSON.parse(JSON.stringify(committed))).schemaVersion, uiAnimationPresetProjectFormat);
  assert.deepEqual(committed.blueprints[0].nodes.slice(1).map(node => node.properties.presetId), [motion.id, motion.id, official]);
  const officialFragment = captureBlueprintFragment(source.project, source.graph, [last.id]);
  assert.equal(officialFragment.version, 6); assert.deepEqual(officialFragment.animationPresets, []);
  assert.deepEqual(review(target, officialFragment).animationPresets, []);
});

test('跨作品同 ID 异曲线生成独立副本，重复粘贴沿用匹配副本并复核改动', () => {
  const source = fixture(), target = fixture();
  source.project.ui.animationPresets = [structuredClone(motion)];
  const sameId = { ...structuredClone(motion), duration: 1.4 };
  target.project.ui.animationPresets = [sameId];
  const node = source.add(motion.id), fragment = captureBlueprintFragment(source.project, source.graph, [node.id]);
  const first = review(target, fragment);
  assert.deepEqual(first.conflicts, []);
  assert.match(first.warnings.join(' '), /独立副本.*不覆盖/);
  const [alias] = first.animationPresets;
  assert.notEqual(alias.id, sameId.id); assert.notEqual(alias.name, sameId.name);
  assert.deepEqual(alias.tracks, motion.tracks);
  pasteReviewedBlueprintFragment(target.project, target.graph, first, position);
  assert.equal(target.graph.nodes.at(-1)!.properties.presetId, alias.id);
  assert.deepEqual(target.project.ui.animationPresets, [sameId, alias]);
  const retry = review(target, fragment);
  assert.deepEqual(retry.animationPresets, []);
  assert.equal(retry.fragment.nodes[0].properties.presetId, alias.id);
  pasteReviewedBlueprintFragment(target.project, target.graph, retry, position);
  assert.equal(target.project.ui.animationPresets.length, 2);
  target.project.ui.animationPresets[1].duration = 2;
  const changed = review(target, fragment);
  assert.notEqual(changed.reviewKey, retry.reviewKey);
  assert.notEqual(changed.animationPresets[0].id, alias.id);
  source.project.ui.animationPresets[0].duration = 2;
  const local = review(source, fragment);
  assert.deepEqual(local.animationPresets, []);
  assert.match(local.warnings.join(' '), /复制后已有修改/);
});

test('长标识产生相同副本前缀时，重贴不会把两条不同预设合成同一条', () => {
  const source = fixture(), target = fixture(), common = `preset_${'a'.repeat(41)}`;
  const first = { ...structuredClone(motion), id: `${common}_first` };
  const second = { ...structuredClone(motion), id: `${common}_second`, name: '另一段同样的晃动' };
  source.project.ui.animationPresets = [first, second];
  target.project.ui.animationPresets = [first, second].map(preset => ({ ...preset, duration: 2 }));
  const nodes = [source.add(first.id), source.add(second.id)], fragment = captureBlueprintFragment(source.project, source.graph, nodes.map(node => node.id));
  const initial = review(target, fragment);
  assert.equal(initial.animationPresets.length, 2);
  pasteReviewedBlueprintFragment(target.project, target.graph, initial, position);
  source.graph.nodes = [source.graph.nodes[0], ...[...nodes].reverse()];
  const retry = review(target, captureBlueprintFragment(source.project, source.graph, nodes.map(node => node.id)));
  assert.deepEqual(retry.animationPresets, []);
  assert.deepEqual(retry.fragment.nodes.map(node => node.properties.presetId), [...initial.animationPresets].reverse().map(preset => preset.id));
  pasteReviewedBlueprintFragment(target.project, target.graph, retry, position);
  assert.equal(target.project.ui.animationPresets.length, 4);
});

test('拒绝缺失、夹带、伪装为官方的预设，以及超过目标作品预设上限的部分粘贴', () => {
  const source = fixture(), target = fixture();
  const node = source.add(motion.id);
  assert.throws(() => captureBlueprintFragment(source.project, source.graph, [node.id]), /引用了不存在的界面动画预设/);
  source.project.ui.animationPresets = [structuredClone(motion)];
  const fragment = captureBlueprintFragment(source.project, source.graph, [node.id]);
  for (const animationPresets of [[], [motion, { ...motion, id: 'not_selected' }]]) {
    assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...fragment, animationPresets })), /界面动画预设与引用节点不对应/);
  }
  assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...fragment, animationPresets: [{ ...motion, id: official }] })), /无法识别/);
  assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...fragment, animationPresets: [{ ...motion, targetId: 'window' }] })), /无法识别/);

  target.project.ui.animationPresets = Array.from({ length: 256 }, (_, index) => ({ ...structuredClone(motion), id: `curve_${index}`, name: `预设 ${index}` }));
  const assessment = review(target, fragment), before = structuredClone(target.project);
  assert.match(assessment.conflicts.join(' '), /超过 256 项上限/);
  assert.throws(() => pasteReviewedBlueprintFragment(target.project, target.graph, assessment, position), /超过 256 项上限/);
  assert.deepEqual(target.project, before);
});

test('含预设的 v6 片段仍保留组件契约；仍能读取不含预设的 v5 片段', () => {
  const component = () => {
    const { project, graph, add } = fixture(); graph.kind = 'function'; delete graph.uiPageId; delete graph.uiInstanceId;
    graph.componentDefinition = { version: 2, state: [{ id: 'remaining', name: '剩余次数', type: 'number', initial: 0 }] };
    const state = blueprintNodeDefaults('getComponentState'); state.properties.stateId = 'remaining'; graph.nodes.push(state);
    synchronizeBlueprintSignatures(project);
    return { project, graph, state, add };
  };
  const source = component(), target = component();
  source.project.ui.animationPresets = [structuredClone(motion)];
  const animation = source.add(motion.id), stateOnly = captureBlueprintFragment(source.project, source.graph, [source.state.id]);
  assert.equal(stateOnly.version, 5);
  assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(stateOnly)), stateOnly);
  const combined = parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(source.project, source.graph, [source.state.id, animation.id])));
  assert.equal(combined.version, 6);
  assert.equal(combined.componentReferences?.[source.state.id]?.kind, 'state');
  assert.deepEqual(review(target, combined).conflicts, []);
  target.graph.componentDefinition = { version: 2 };
  assert.match(review(target, combined).conflicts.join(' '), /没有声明该实例状态/);
  assert.throws(() => parseBlueprintFragment(JSON.stringify({ ...combined, componentReferences: undefined })), /组件契约与引用节点不对应/);
});
