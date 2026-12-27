import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorScriptPins, compileBehaviorScript, defaultBehaviorScript } from '../src/core/behavior-script';
import { createBlueprintGraph } from '../src/core/blueprint';
import { createProject, newNode, type Project } from '../src/core/model';
import { installRuntimeExtension } from '../src/core/runtime-extensions';
import { runtimeExtensionManifestSchema } from '../src/core/runtime-extension-schema';
import { retiredScriptDiagnostics, validateProject } from '../src/core/validate';
import { assetKindForFile, parseProject, serializeProjectForSave } from '../src/desktop/project-store';
import { authoringChoices, stageActionCatalog } from '../src/renderer/ExtensionAuthoringChoices';
import { compileGodotStory } from '../src/runtime/godot-story';

function legacyProject() {
  const project = createProject('旧作品');
  project.assets.push({ id: 'legacy_asset', name: '小游戏脚本', kind: 'script', path: 'author/game.RPY' });
  project.contentBrowser = { folders: [{ id: 'archive', name: '归档' }], assignments: { 'asset:legacy_asset': 'archive' }, favorites: ['asset:legacy_asset'] };
  return project;
}

function reopen(project: Project) {
  return parseProject(JSON.parse(serializeProjectForSave(project))).project;
}

test('禁止新增 .rpy 素材，旧素材可重开和收藏，不进入 Godot 媒体或剧情', () => {
  for (const file of ['game.rpy', 'GAME.RPY']) assert.throws(() => assetKindForFile(file), /脚本导入已停用/);
  assert.equal(assetKindForFile('image.PNG'), 'image');
  const original = legacyProject(), project = reopen(original);
  assert.deepEqual(project.assets, original.assets);
  assert.deepEqual(project.contentBrowser, original.contentBrowser);
  const story = compileGodotStory(project, {}, 'archive');
  assert.deepEqual(story.diagnostics, []);
  assert.ok(story.warnings.some(issue => issue.assetId === 'legacy_asset' && /不会执行/.test(issue.message)));
  assert.equal(story.media.has('legacy_asset'), false);
  assert.doesNotMatch(JSON.stringify(story.book), /game\.RPY/);
  assert.ok(!validateProject(project).some(issue => issue.severity === 'error' && issue.assetId === 'legacy_asset'));
});

test('脚本玩法阻止试玩和发布，改绑后保留原入口与参数，缺少原素材也不静默跳过', () => {
  const project = legacyProject(), node = newNode('minigame', project.scenes[0].id);
  assert.ok(node.kind === 'minigame');
  const passage = project.nodes.find(item => item.kind === 'passage')!;
  node.minigameId = 'legacy_game';
  node.success = node.failure = passage.next;
  passage.next = node.id;
  project.nodes.push(node);
  project.ui.customPages.push({ id: 'legacy_page', name: '小游戏', modal: true, components: [] });
  const script = { assetId: 'legacy_asset', entry: 'run_game', args: { difficulty: 3, title: '谜题' } };
  project.minigames.push({ id: node.minigameId, name: '猜谜', mode: 'script', uiPageId: 'legacy_page', script });
  const loaded = reopen(project), before = structuredClone(loaded);
  for (const issues of [validateProject(loaded), compileGodotStory(loaded, {}, 'play').diagnostics,
    compileGodotStory(loaded, { flowStart: 'launch', blueprintDebug: false }, 'release').diagnostics]) {
    assert.ok(issues.some(issue => issue.severity === 'error' && issue.nodeId === node.id && issue.assetId === script.assetId && /猜谜.*Godot.*停用/.test(issue.message)));
  }
  assert.deepEqual(loaded, before);
  assert.ok(retiredScriptDiagnostics({ ...loaded, assets: [] }).some(issue => issue.severity === 'error' && /素材缺失/.test(issue.message)));
  const graph = createBlueprintGraph('minigame', '猜谜逻辑');
  loaded.blueprints.push(graph);
  loaded.minigames[0].mode = 'blueprint';
  loaded.minigames[0].blueprintId = graph.id;
  const migrated = reopen(loaded);
  assert.deepEqual(migrated.minigames[0].script, script);
  assert.ok(!retiredScriptDiagnostics(migrated).some(issue => issue.severity === 'error'));
});

test('旧高级代码清单和禁用绑定只提示，剧情调用报错并定位原行', () => {
  const project = createProject();
  installRuntimeExtension(project, runtimeExtensionManifestSchema.parse({
    format: 'vns-runtime-extension', formatVersion: 1, platform: 'windows-renpy-8.5', id: 'verification.native', name: '旧扩展',
    author: '作者', license: '测试', description: '', version: '1.0.0',
    entries: [{ id: 'calculate', name: '计算', label: 'vnsx_verification_native_calculate', inputs: [], outputs: [] }],
    files: [{ path: 'main.rpy', sha256: '0'.repeat(64) }],
  }));
  const graph = project.blueprints.find(item => item.native)!;
  assert.equal(stageActionCatalog(project).has('blueprint'), false);
  const replacement = createBlueprintGraph('function', '普通蓝图');
  project.blueprints.push(replacement);
  assert.deepEqual(stageActionCatalog(project).get('blueprint')?.(), { kind: 'blueprint', blueprintId: replacement.id });
  project.characters.push({ id: 'actor', name: '角色', color: '#123456', expressions: [], blueprintId: graph.id, blueprintDisabled: true });
  const loaded = reopen(project);
  assert.deepEqual(loaded.runtimeExtensions, project.runtimeExtensions);
  assert.deepEqual(loaded.blueprints.find(item => item.id === graph.id)?.native, graph.native);
  assert.deepEqual(retiredScriptDiagnostics(loaded).map(issue => issue.severity), ['warning']);
  loaded.ui.customPages.push({ id: 'old_page', name: '旧页面', modal: true, components: [], onShowBlueprintId: graph.id });
  loaded.gameFlow = { schemaVersion: 1, beforeTitle: { repeat: 'launch', revision: '1', steps: [] },
    beforeNewGame: [{ kind: 'blueprint', id: 'start_step', graphId: graph.id, allowSkip: false }] };
  const bindings = retiredScriptDiagnostics(loaded);
  assert.ok(bindings.some(issue => issue.severity === 'error' && issue.ui?.customPageId === 'old_page'));
  assert.ok(bindings.some(issue => issue.severity === 'error' && issue.gameFlow?.stepId === 'start_step'));
  loaded.ui.customPages.pop();
  delete loaded.gameFlow;
  const passage = loaded.nodes.find(item => item.kind === 'passage')!, line = passage.lines[0];
  line.actions.push({ kind: 'blueprint', blueprintId: graph.id });
  const before = structuredClone(loaded);
  for (const issues of [validateProject(loaded), compileGodotStory(loaded, {}, 'native').diagnostics]) {
    assert.ok(issues.some(issue => issue.severity === 'error' && issue.nodeId === passage.id && issue.lineId === line.id && /已停用.*高级代码入口/.test(issue.message)));
  }
  assert.deepEqual(loaded, before);
});

test('保留受限 TypeScript 和同名普通文本，只拦截真实的旧素材引用', () => {
  const project = legacyProject(), graph = createBlueprintGraph('function', '受限函数');
  project.blueprints.push({ ...graph, nodes: [], links: [], script: { language: 'vns-ts', version: 1, source: defaultBehaviorScript },
    ...behaviorScriptPins(compileBehaviorScript(defaultBehaviorScript)) });
  const line = project.nodes.find(item => item.kind === 'passage')!.lines[0];
  const choices = authoringChoices(project);
  assert.equal(choices.assets.length, 0);
  assert.equal(choices.blueprints[0].script?.source, defaultBehaviorScript);
  line.text = 'legacy_asset 和 game.RPY';
  line.actions.push({ kind: 'blueprint', blueprintId: graph.id });
  assert.deepEqual(retiredScriptDiagnostics(project).map(issue => issue.severity), ['warning']);
  line.actions.push({ kind: 'unlock', assetId: 'legacy_asset' });
  assert.ok(retiredScriptDiagnostics(project).some(issue => issue.severity === 'error' && issue.lineId === line.id && issue.assetId === 'legacy_asset'));
});
