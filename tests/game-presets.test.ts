import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { removeCustomUiPage } from '../src/core/game-flow';
import { gamePresetCall, removeGamePreset, saveGamePreset, type GamePresetStoryNode } from '../src/core/game-presets';
import { createProject, newNode, projectSchema, type Project } from '../src/core/model';
import { collectUiPageUsages } from '../src/core/ui-page-usages';
import { removeUiPageParameter } from '../src/core/ui-page-interface';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { textAssistance } from '../src/core/text-completion';
import { refreshTextReferenceNames } from '../src/core/text-document';
import { resolveGamePresetLayout, type GamePresetLayout } from '../src/core/game-preset-layout';
import { compileProject } from '../src/runtime/compiler';
import { control, expectCandidate, graphOf, packageSource, pageGraphOf, sha256 } from './helpers/extension-packages';

const packageId = 'tests.investigation';
const metadata = { id: packageId, name: '调查包', version: '1.0.0', author: '作者', license: '允许使用' };
function investigation() {
  const project = createProject('调查样例');
  project.assets = [{ id: 'clue_art', name: '线索图', kind: 'image', path: 'assets/clue.png' }];
  project.ui.customPages = [{ id: 'investigation', name: '调查页', modal: true, components: [control('finish', 'custom', 'button', { text: '确认' })] }];
  project.ui.pageInterfaces = { investigation: { version: 1,
    inputs: [
      { id: 'question', name: '调查问题', direction: 'input', dataType: 'string', required: true },
      { id: 'art', name: '线索图', direction: 'input', dataType: 'asset', required: false },
      { id: 'attempts', name: '次数', direction: 'input', dataType: 'number', required: false, defaultValue: 2 },
    ], outputs: [{ id: 'points', name: '得分', direction: 'output', dataType: 'number', required: false, defaultValue: 0 }],
  } };
  pageGraphOf(project, 'investigate_ui', '调查逻辑', [
    { id: 'clicked', type: 'eventClick', properties: { componentId: 'finish' } },
    { id: 'close', type: 'closeUiPage', properties: { pageId: 'investigation', result: 'failure', reason: 'completed', out_points: 4 } },
  ], [['clicked', 'exec', 'close', 'exec_in']], 'investigation');
  synchronizeBlueprintSignatures(project);
  saveGamePreset(project, { id: 'clue_search', pageId: 'investigation', name: '寻线索', inputs: { question: '找钥匙', art: 'clue_art' } });
  return project;
}

function storyCall(project: Project, presetId: string): GamePresetStoryNode {
  const node = newNode('minigame', project.scenes[0].id);
  if (node.kind !== 'minigame') throw new Error('应创建小游戏节点');
  const start = project.nodes[0], following = project.nodes[1];
  if (start.kind !== 'start') throw new Error('应有剧情入口');
  Object.assign(node, { template: 'preset', name: '当面调查', presetId, presetInputs: { attempts: 0 }, presetOutputs: { points: 'score' },
    success: following.id, failure: following.id, cancel: following.id });
  project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false });
  project.nodes.splice(1, 0, node);
  start.next = node.id;
  return node;
}

test('preset values and explicit story inputs reach the typed page; invalid results and removal are rejected', () => {
  const project = investigation(), node = storyCall(project, 'clue_search'), call = gamePresetCall(project, node);
  assert.deepEqual(call.inputs, { question: '找钥匙', art: 'clue_art', attempts: 0 });
  assert.deepEqual(call.outputs.map(output => [output.id, output.variable.id, output.fallback]), [['points', 'score', 0]]);
  assert.equal(collectUiPageUsages(project).get('investigation')?.some(usage => usage.storyNodeId === node.id), true);
  assert.throws(() => removeGamePreset(project, 'clue_search'), /当面调查/);
  assert.throws(() => removeCustomUiPage(project, 'investigation'), /寻线索/);
  assert.throws(() => removeUiPageParameter(project, 'investigation', 'outputs', 'points'), /仍接收此结果/);
  assert.throws(() => gamePresetCall(project, { ...node, presetInputs: { attempts: '无效' } }), /类型/);
  assert.throws(() => gamePresetCall(project, { ...node, presetOutputs: { points: 'missing' } }), /可写/);
  assert.throws(() => saveGamePreset(project, { ...call.preset, inputs: { art: 'clue_art' } }), /缺少页面输入/);
  assert.deepEqual(project.gamePresets?.[0], call.preset);
  assert.equal(project.schemaVersion, 19);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 18 }).success, false);
});

test("creating and installing a package imports a self-contained game page, not its author's story", () => {
  const source = investigation();
  const built = buildExtension(source, { pages: [], blueprints: [], gamePresets: ['clue_search'] }, metadata, { 'assets/clue.png': sha256('clue') });
  assert.deepEqual(built.problems, []);
  assert.ok(built.project && built.manifest);
  const pack = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  assert.deepEqual(packageContents(pack).resources.map(resource => resource.kind).sort(), ['asset', 'gamePage', 'gamePreset']);
  const target = createProject('接收作品');
  target.ui.customPages.push({ id: 'investigation', name: '本地同编号页', modal: true, components: [] });
  const originalNodes = target.nodes.length;
  const add = (project: Project) => planExtension(project, { kind: 'install', packageId }, pack);
  const installed = expectCandidate(add(target));
  assert.equal(installed.nodes.length, originalNodes);
  const record = installed.extensions!.installed[0], preset = installed.gamePresets![0], page = installed.ui.customPages.find(item => item.id === preset.pageId)!;
  assert.notEqual(preset.id, 'clue_search');
  assert.notEqual(page.id, 'investigation');
  assert.equal(preset.inputs?.art, record.idMap.clue_art);
  assert.deepEqual(installed.ui.pageInterfaces?.[page.id]?.inputs.map(input => input.id), ['question', 'art', 'attempts']);
  const graph = installed.blueprints.find(item => item.uiPageId === page.id)!;
  assert.equal(graph.nodes.find(node => node.type === 'eventClick')?.properties.componentId, page.components[0].id);
  assert.equal(graph.nodes.find(node => node.type === 'closeUiPage')?.properties.pageId, page.id);
  assert.equal(extensionResourceModified(installed, packageId, 'investigation'), false);
  assert.equal(add(installed).changed, false);
  const removed = expectCandidate(planExtension(installed, { kind: 'remove', packageId }));
  assert.deepEqual(removed.ui.customPages, target.ui.customPages);
  assert.equal(removed.gamePresets, undefined);
  storyCall(installed, preset.id);
  assert.match(planExtension(installed, { kind: 'remove', packageId }).problems.join(), /仍被剧情/);
  const detached = expectCandidate(planExtension(installed, { kind: 'detach', packageId }));
  assert.deepEqual(detached.gamePresets, installed.gamePresets);
  assert.equal(detached.extensions?.installed.length, 0);
});

test('a custom game page travels only with its offered preset, not as a loose blueprint dependency', () => {
  const source = investigation();
  graphOf(source, 'open_investigation', '直接打开调查页', [{ id: 'open_page', type: 'showUiPage', properties: { pageId: 'investigation' } }]);
  const preset = draftExtension(source, { pages: [], blueprints: [], gamePresets: ['clue_search'] }, metadata);
  assert.deepEqual(preset.problems, []);
  assert.deepEqual(preset.manifest?.provides, [{ kind: 'gamePreset', id: 'clue_search', name: '寻线索' }]);
  assert.equal(preset.contents?.resources.find(resource => resource.id === 'investigation')?.kind, 'gamePage');

  for (const gamePresets of [[], ['clue_search']]) {
    const unsafe = buildExtension(source, { pages: [], blueprints: ['open_investigation'], gamePresets }, metadata, { 'assets/clue.png': sha256('clue') });
    assert.match(unsafe.problems.join('\n'), /蓝图“直接打开调查页”用到了自定义页面“调查页”，扩展暂时不能携带自定义页面/);
    assert.equal(unsafe.manifest, undefined);
    assert.equal(unsafe.project, undefined);
    assert.equal(unsafe.files, undefined);
  }

  source.ui.customPages.push({ id: 'extra_room', name: '无接口调查页', modal: true, components: [] });
  saveGamePreset(source, { id: 'extra_preset', name: '附加调查', pageId: 'extra_room' });
  graphOf(source, 'loose_room', '普通页面引用', [{ id: 'literal_page', type: 'literal', properties: { value: 'extra_room' } }]).nodes[0].pins.find(pin => pin.id === 'value')!.dataType = 'ui';
  const loose = draftExtension(source, { pages: [], blueprints: ['loose_room'], gamePresets: ['extra_preset'] }, metadata);
  assert.match(loose.problems.join('\n'), /蓝图“普通页面引用”用到了自定义页面“无接口调查页”/);
  assert.equal(loose.manifest, undefined);
});

test('compiler calls the managed game page and writes the project contract only when it completes', () => {
  const project = investigation(), node = storyCall(project, 'clue_search');
  const compiled = compileProject(project);
  assert.equal(compiled.diagnostics.some(item => item.severity === 'error'), false, JSON.stringify(compiled.diagnostics));
  const story = compiled.files['game/story.rpy'];
  assert.match(story, new RegExp(`call vn_bp_page_investigation\\(.+ from vn_preset_page_${node.id}`));
  assert.match(story, /"question": "找钥匙"/);
  assert.match(story, /if vn_minigame_result != "cancel":\s+\$ vn_parameter_set_many\(\{"score": vn_ui_interface_result/);
  assert.match(story, /if vn_minigame_result == "failure":/);
});

test('a package update cannot remove an input an existing story call still passes', () => {
  const source = investigation();
  const offer = { kind: 'gamePreset' as const, id: 'clue_search', name: '寻线索' };
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId }, packageSource(packageId, '1.0.0', source, [offer])));
  storyCall(installed, installed.gamePresets![0].id);
  source.ui.pageInterfaces!.investigation.inputs = source.ui.pageInterfaces!.investigation.inputs.filter(input => input.id !== 'attempts');
  synchronizeBlueprintSignatures(source);
  const update = planExtension(installed, { kind: 'install', packageId }, packageSource(packageId, '1.1.0', source, [offer]));
  assert.equal(update.canApply, false);
  assert.match(update.problems.join(), /页面输入定义已不存在/);
});

const authoredLayout: GamePresetLayout = { title: '调查记录', description: '记录目击线索', sections: [
  { title: '关卡设置', fields: [{ inputId: 'attempts', label: '允许调查次数' }, { inputId: 'question', multiline: true, help: '一行一条线索' }] },
  { title: '后续', fields: [] },
] };

test('preset form authoring preserves order and presentation through packaging and guards layout-only input ports', () => {
  const source = investigation(), preset = source.gamePresets![0];
  saveGamePreset(source, { ...preset, editorLayout: authoredLayout });
  const sections = resolveGamePresetLayout(source.ui.pageInterfaces!.investigation.inputs, source.gamePresets![0].editorLayout);
  assert.deepEqual(sections.map(section => [section.title, section.fields.map(entry => [entry.field.inputId, entry.multiline])]), [
    ['关卡设置', [['attempts', false], ['question', true]]], ['后续', []], ['其他输入', [['art', false]]],
  ]);
  const offer = { kind: 'gamePreset' as const, id: preset.id, name: preset.name };
  const packed = buildExtension(source, { pages: [], blueprints: [], gamePresets: [preset.id] }, metadata, { 'assets/clue.png': sha256('clue') });
  assert.deepEqual(packed.problems, []);
  assert.deepEqual(packed.project?.gamePresets?.[0].editorLayout, authoredLayout);
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId }, packageSource(packageId, '1.0.0', source, [offer])));
  assert.deepEqual(installed.gamePresets?.[0].editorLayout, authoredLayout);
  assert.throws(() => removeUiPageParameter(source, 'investigation', 'inputs', 'attempts'), /填写页仍使用此输入/);
  assert.throws(() => saveGamePreset(source, { ...preset, editorLayout: { ...authoredLayout, sections: [{ title: '关卡设置', fields: [{ inputId: 'attempts', multiline: true }] }] } }), /不是文字/);
  assert.throws(() => saveGamePreset(source, { ...preset, editorLayout: { ...authoredLayout, sections: [{ title: '关卡设置', fields: [{ inputId: 'unknown' }] }] } }), /页面输入已不存在/);
  saveGamePreset(source, { ...preset, editorLayout: { ...authoredLayout, sections: [{ title: '关卡设置', fields: [{ inputId: 'question', multiline: true }] }] } });
  removeUiPageParameter(source, 'investigation', 'inputs', 'attempts');
  const update = planExtension(installed, { kind: 'install', packageId }, packageSource(packageId, '1.1.0', source, [offer]));
  assert.equal(update.canApply, false);
  assert.match(update.problems.join(), /页面输入定义已不存在.*次数.*寻线索/);
});

test('a package update cannot remove a page result still bound to a story parameter', () => {
  const source = investigation(), offer = { kind: 'gamePreset' as const, id: 'clue_search', name: '寻线索' };
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId }, packageSource(packageId, '1.0.0', source, [offer])));
  storyCall(installed, installed.gamePresets![0].id);
  removeUiPageParameter(source, 'investigation', 'outputs', 'points');
  delete source.blueprints.find(graph => graph.id === 'investigate_ui')!.nodes.find(node => node.id === 'close')!.properties.out_points;
  synchronizeBlueprintSignatures(source);
  const update = planExtension(installed, { kind: 'install', packageId }, packageSource(packageId, '1.1.0', source, [offer]));
  assert.equal(update.canApply, false);
  assert.match(update.problems.join(), /页面结果定义已不存在.*得分.*寻线索/);
});

test('text calls preserve identity, typed arguments, result binding and distinct exit transitions', () => {
  const project = investigation(), node = storyCall(project, 'clue_search');
  node.failure = project.nodes[3].id;
  delete node.cancel;
  node.transitions = { failure: { mode: 'dissolve', duration: .3 } };
  node.presetInputs = { attempts: 0, question: '去问“阿月”，\n认准【score】', art: 'clue_art' };
  project.gamePresets![0].name = '调查，夜班';
  project.variables[0].name = '当面分数（甲、乙）';
  const text = projectToText(project);
  assert.match(text, /@玩法预设："调查，夜班【clue_search】"/);
  assert.match(text, /@玩法结果：得分【points】=当面分数（甲、乙）【score】/);
  assert.match(text, /@玩法成功：第一段【/);
  assert.match(text, /@玩法失败：返回标题界面【/);
  assert.doesNotMatch(text, /@玩法取消/);
  const parsed = applyTextScript(project, text);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(parsed.project.nodes.find(item => item.id === node.id), node);
  const withoutOriginal = { ...project, nodes: project.nodes.filter(item => item.id !== node.id) };
  const recreated = applyTextScript(withoutOriginal, text);
  assert.deepEqual(recreated.issues, []);
  const call = recreated.project.nodes.find(item => item.id === node.id);
  assert.ok(call?.kind === 'minigame');
  assert.deepEqual([call.success, call.failure, call.cancel, call.transitions, call.presetInputs, call.presetOutputs], [node.success, node.failure, node.cancel, node.transitions, node.presetInputs, node.presetOutputs]);
  const rendered = refreshTextReferenceNames(project, text);
  assert.equal(rendered, text);
  project.gamePresets![0].name = '夜班调查';
  assert.match(refreshTextReferenceNames(project, text), /@玩法预设："夜班调查【clue_search】"/);
});

test('text authors can use readable preset names and receive actionable ambiguity, binding and branch diagnostics', () => {
  const project = investigation();
  project.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0, persistent: false });
  const text = '# 段落：当面调查\n@玩法预设：寻线索，调查问题="喊一声，开门！"，次数=0\n@玩法结果：得分=分数\n@玩法成功：下一段\n@玩法取消：无\n# 段落：下一段\n旁白：走吧。';
  const parsed = applyTextScript(project, text);
  assert.deepEqual(parsed.issues, []);
  const node = parsed.project.nodes.find(item => item.kind === 'minigame');
  assert.ok(node?.kind === 'minigame');
  assert.deepEqual(node.presetInputs, { question: '喊一声，开门！', attempts: 0 });
  assert.deepEqual(node.presetOutputs, { points: 'score' });
  assert.equal(node.success, parsed.project.nodes.find(item => item.name === '下一段')?.id);
  assert.equal(node.cancel, undefined);
  const source = '@玩法预设：寻线索，次';
  assert.equal(textAssistance(project, source, source.length, true)?.items.some(item => item.insertText === '次数【attempts】='), true);
  assert.match(applyTextScript(project, text.replace('得分=分数', '得分=没有此参数')).issues.map(issue => issue.message).join(), /找不到作品参数/);
  assert.match(applyTextScript(project, text.replace('次数=0', '次数=多次')).issues.map(issue => issue.message).join(), /类型不匹配/);
  assert.match(applyTextScript(project, text.replace('@玩法取消：无', '@玩法成功：无')).issues.map(issue => issue.message).join(), /不能重复填写/);
  saveGamePreset(project, { ...project.gamePresets![0], id: 'second_investigation' });
  assert.match(applyTextScript(project, text).issues.map(issue => issue.message).join(), /玩法预设不存在或名称有歧义/);
});
