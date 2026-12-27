import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import {
  KNOWN_BLUEPRINT_FRAGMENT_FEATURES,
  captureBlueprintFragment,
  parseBlueprintFragment,
  pasteBlueprintFragment,
  serializeBlueprintFragment,
  toLegacyBlueprintFragment,
} from '../src/core/blueprint-clipboard';
import {
  KNOWN_PROJECT_FEATURES,
  PROJECT_FEATURE_DESCRIPTORS,
  detectProjectFeatures,
  hasDirtyProjectBranch,
  isKnownProjectFeature,
  projectFeatureVersionProblem,
  unknownProjectFeatures,
} from '../src/core/format/feature-catalog';
import { createProject, projectSchema } from '../src/core/model';
import {
  PROJECT_FORMAT_RULES,
  pageAndBindingFormat,
  projectContentVersionProblem,
  uiAnimationPresetProjectFormat,
  withAuthorWorkflowFormat,
} from '../src/core/project-format';
import { loadProject, parseProject, UnsupportedProjectFormatError } from '../src/desktop/project-store';
import { withUiEditFormat } from '../src/renderer/project-history-format';

test('能力声明表、格式规则表与剪贴板白名单均无重复 ID、无原型键且深度不可变', () => {
  assert.equal(new Set(KNOWN_PROJECT_FEATURES).size, KNOWN_PROJECT_FEATURES.length);
  assert.equal(new Set(PROJECT_FEATURE_DESCRIPTORS.map(d => d.id)).size, PROJECT_FEATURE_DESCRIPTORS.length);
  assert.equal(new Set(PROJECT_FORMAT_RULES.map(r => r.id)).size, PROJECT_FORMAT_RULES.length);
  assert.equal(new Set(KNOWN_BLUEPRINT_FRAGMENT_FEATURES).size, KNOWN_BLUEPRINT_FRAGMENT_FEATURES.length);
  assert.ok(Object.isFrozen(KNOWN_PROJECT_FEATURES));
  assert.ok(Object.isFrozen(PROJECT_FEATURE_DESCRIPTORS));
  assert.ok(Object.isFrozen(PROJECT_FORMAT_RULES));
  assert.ok(Object.isFrozen(KNOWN_BLUEPRINT_FRAGMENT_FEATURES));
  for (const descriptor of PROJECT_FEATURE_DESCRIPTORS) {
    assert.equal(isKnownProjectFeature(descriptor.id), true);
    assert.equal(Object.hasOwn(descriptor, '__proto__'), false);
    assert.ok(Object.isFrozen(descriptor));
    assert.ok(Object.isFrozen(descriptor.branches));
    if (descriptor.zodPathKeywords) assert.ok(Object.isFrozen(descriptor.zodPathKeywords));
  }
  for (const rule of PROJECT_FORMAT_RULES) {
    assert.equal(Object.hasOwn(rule, '__proto__'), false);
    assert.ok(Object.isFrozen(rule));
    assert.ok(Object.isFrozen(rule.branches));
  }
  assert.equal(isKnownProjectFeature('__proto__'), false);
  assert.equal(isKnownProjectFeature(''), false);
  assert.equal(isKnownProjectFeature('runtime.future.v9'), false);
  assert.deepEqual(
    unknownProjectFeatures(['__proto__', '', 'runtime.future.v9', KNOWN_PROJECT_FEATURES[0]]),
    ['__proto__', '', 'runtime.future.v9'],
  );
});

test('未知或非法的 requiredFeatures 在 parseProject 入口第一时间抛出 UnsupportedProjectFormatError', () => {
  const base = createProject('格式校验');
  for (const invalid of [
    ['runtime.future.v9'],
    ['__proto__'],
    [''],
    [123],
    'runtime.future.v9',
    { 'runtime.future.v9': true },
  ]) {
    assert.throws(
      () => parseProject({ ...base, schemaVersion: 49, requiredFeatures: invalid }),
      UnsupportedProjectFormatError,
    );
  }
});

test('loadProject 遇到未知 requiredFeatures 时即便存在完全合法的 .autosave 恢复稿也绝不回退覆盖', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-feature-'));
  t.after(async () => { await fs.rm(directory, { recursive: true, force: true }); });
  const file = path.join(directory, 'project.vns.json');
  const validProject = createProject('合法恢复稿');
  const primaryPayload = JSON.stringify({ ...validProject, schemaVersion: 49, requiredFeatures: ['runtime.future.v9'] });
  await fs.writeFile(file, primaryPayload, 'utf8');
  // 写入一份完全合法且时间戳更新的 .autosave 恢复稿，验证绝不会被静默回退
  await fs.writeFile(
    `${file}.autosave`,
    JSON.stringify({ savedAt: Date.now() + 60_000, projectDirty: true, project: validProject }),
    'utf8',
  );
  await assert.rejects(() => loadProject(file), UnsupportedProjectFormatError);
  assert.equal(await fs.readFile(file, 'utf8'), primaryPayload);
});

test('requiredFeatures 严格要求去重且与工程实际正文匹配，拒绝虚报和预留能力自报', () => {
  const project = createProject('能力一致性');
  const graph = createBlueprintGraph('function', '动画图');
  const playPreset = blueprintNodeDefaults('playUiAnimationPreset');
  playPreset.properties.presetId = 'fadeIn';
  graph.nodes.push(playPreset);
  project.blueprints = [graph];
  project.schemaVersion = uiAnimationPresetProjectFormat;

  assert.deepEqual(detectProjectFeatures(project), ['blueprint.animation-presets.v1']);
  const valid = parseProject({ ...project, requiredFeatures: ['blueprint.animation-presets.v1'] }).project;
  assert.deepEqual(valid.requiredFeatures, ['blueprint.animation-presets.v1']);

  // 重复声明必须拒绝
  assert.throws(
    () => parseProject({ ...project, requiredFeatures: ['blueprint.animation-presets.v1', 'blueprint.animation-presets.v1'] }),
    UnsupportedProjectFormatError,
  );
  // 声明与正文不符（包括无真实载荷的预留能力）必须拒绝
  assert.throws(
    () => parseProject({ ...project, schemaVersion: 49, requiredFeatures: ['blueprint.interaction.v1'] }),
    UnsupportedProjectFormatError,
  );
  assert.throws(
    () => parseProject({ ...project, schemaVersion: 49, requiredFeatures: ['runtime.pixi2d.v1'] }),
    UnsupportedProjectFormatError,
  );
  assert.throws(
    () => parseProject({ ...project, schemaVersion: 49, requiredFeatures: ['blueprint.ir.v1'] }),
    UnsupportedProjectFormatError,
  );
  assert.match(projectFeatureVersionProblem({ ...project, requiredFeatures: ['runtime.pixi2d.v1'] })!, /不匹配/);
});

test('普通工程解析不平白注入 requiredFeatures，空数组规范化为不保留', () => {
  const ordinary = createProject('普通作品');
  const parsed = parseProject(ordinary).project;
  assert.equal(Object.hasOwn(parsed, 'requiredFeatures'), false);
  assert.deepEqual(detectProjectFeatures(parsed), []);
  assert.equal(projectFeatureVersionProblem(parsed), undefined);

  const parsedEmpty = projectSchema.parse({ ...ordinary, requiredFeatures: [] });
  assert.equal(parsedEmpty.requiredFeatures, undefined);
  assert.equal('requiredFeatures' in JSON.parse(JSON.stringify(parsedEmpty)), false);
});

test('脏分支短路与全量 pageAndBindingFormat 保持一致且不误扫未变更分支', () => {
  const before = createProject('脏分支基准');
  const graph = createBlueprintGraph('function', '动画预设图');
  const playPreset = blueprintNodeDefaults('playUiAnimationPreset');
  graph.nodes.push(playPreset);
  const next = { ...before, blueprints: [graph] };

  assert.equal(pageAndBindingFormat(next), uiAnimationPresetProjectFormat);
  assert.equal(withAuthorWorkflowFormat(next, before).schemaVersion, uiAnimationPresetProjectFormat);
  assert.equal(withUiEditFormat(before, next).schemaVersion, uiAnimationPresetProjectFormat);
  assert.match(projectContentVersionProblem(next)!, /工程格式 24/);

  // 仅修改无关分支时，脏分支判定精准短路
  const onlyNameChanged = { ...before, name: '改名不改蓝图' };
  assert.equal(hasDirtyProjectBranch(onlyNameChanged, before, ['ui', 'blueprints', 'timelinePresets', 'extensions']), false);
  assert.equal(withAuthorWorkflowFormat(onlyNameChanged, before), onlyNameChanged);
  assert.equal(withAuthorWorkflowFormat(before, before), before);
});

test('剪贴板 v8 信封支持显式 opt-in、附件精确校验、纯适配回退与未知能力拒绝，且 v1–v7 零回归', () => {
  const project = createProject('剪贴板测试');
  const graph = createBlueprintGraph('function', '测试蓝图');
  const delay = blueprintNodeDefaults('delay');
  delay.id = 'delay_v8';
  delay.properties.seconds = 0.5;
  const assetVar = blueprintNodeDefaults('getVariable');
  assetVar.id = 'asset_var_v8';
  assetVar.properties = { scope: 'project', variableId: 'hero_bg' };
  assetVar.pins = assetVar.pins.map(pin => pin.id === 'value' ? { ...pin, dataType: 'asset' } : pin);
  project.variables.push({ id: 'hero_bg', name: '主背景', type: 'asset', assetKind: 'image', initial: '', persistent: false });

  const presetNode = blueprintNodeDefaults('playUiAnimationPreset');
  presetNode.id = 'preset_v8';
  presetNode.properties.presetId = 'custom_fade';
  project.ui.animationPresets = [{
    id: 'custom_fade',
    name: '自定义渐显',
    duration: 0.4,
    tracks: [{ property: 'opacity', keys: [{ time: 0, value: 0, easing: 'linear' }, { time: 0.4, value: 1, easing: 'linear' }] }],
  }];

  graph.nodes.push(delay, assetVar, presetNode);
  assert.equal(connectBlueprintPins(graph, graph.nodes[0].id, 'exec', delay.id, 'exec_in'), undefined);
  project.blueprints = [graph];

  // 1. 默认 capture 维持 v1/v2/v6 既有版本（零回归）
  const legacyDelay = captureBlueprintFragment(project, graph, [delay.id]);
  assert.equal(legacyDelay.version, 1);
  const legacyAsset = captureBlueprintFragment(project, graph, [assetVar.id]);
  assert.equal(legacyAsset.version, 2);

  // 2. 显式 opt-in v8：无附件普通片段
  const v8Plain = captureBlueprintFragment(project, graph, [delay.id], { requiredFeatures: ['blueprint.fragment.v8'] });
  assert.equal(v8Plain.version, 8);
  assert.deepEqual(v8Plain.requiredFeatures, ['blueprint.fragment.v8']);
  assert.equal(v8Plain.attachments, undefined);
  assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(v8Plain)), v8Plain);
  assert.equal(toLegacyBlueprintFragment(v8Plain).version, 1);

  const targetGraph = createBlueprintGraph('function', '粘贴目标');
  const pasted = pasteBlueprintFragment(targetGraph, v8Plain, { x: 100, y: 120 });
  assert.equal(pasted.nodeIds.length, 1);
  assert.equal(v8Plain.nodes[0].id, delay.id);

  // 3. 显式 opt-in v8：带素材变量 + 动画预设双附件
  const v8Rich = captureBlueprintFragment(project, graph, [assetVar.id, presetNode.id], {
    requiredFeatures: ['blueprint.fragment.v8'],
  });
  assert.equal(v8Rich.version, 8);
  assert.deepEqual(v8Rich.requiredFeatures, [
    'blueprint.fragment.v8',
    'blueprint.asset-variables.v1',
    'blueprint.animation-presets.v1',
  ]);
  assert.deepEqual(v8Rich.attachments?.assetVariableKinds, { [assetVar.id]: 'image' });
  assert.equal(v8Rich.attachments?.animationPresets?.length, 1);
  assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(v8Rich)), v8Rich);
  const projected = toLegacyBlueprintFragment(v8Rich);
  assert.equal(projected.version, 6);

  // 4. v8 反例：未知 feature / 重复 feature / 虚报 feature / 缺失或多余 attachment 全部拒绝
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Plain, requiredFeatures: ['blueprint.fragment.v8', 'runtime.future.v9'] })),
    /不支持的能力/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Plain, requiredFeatures: ['blueprint.fragment.v8', '__proto__'] })),
    /不支持的能力/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Plain, requiredFeatures: ['blueprint.fragment.v8', 'blueprint.fragment.v8'] })),
    /能力声明重复/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Plain, requiredFeatures: ['blueprint.fragment.v8', 'blueprint.animation-presets.v1'] })),
    /能力与节点内容不匹配/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Plain, attachments: {} })),
    /未使用的附带契约/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Plain, attachments: { assetVariableKinds: { [delay.id]: 'image' } } })),
    /素材变量类型表/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Rich, attachments: { animationPresets: v8Rich.attachments!.animationPresets } })),
    /素材变量类型表/,
  );
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...v8Rich, attachments: { assetVariableKinds: v8Rich.attachments!.assetVariableKinds } })),
    /动画预设/,
  );
  // 原有版本拒绝语义不变：不存在的 version 9 直接拒绝
  assert.throws(
    () => parseBlueprintFragment(JSON.stringify({ ...legacyDelay, version: 9 })),
    /不支持这个蓝图片段版本/,
  );
});
