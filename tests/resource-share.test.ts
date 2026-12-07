import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createProject, type Project } from '../src/core/model';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { parseResourceShareData } from '../src/core/resource-share-data';
import { defaultConfirmationPageId } from '../src/core/ui-confirmation-schema';

function selection(project: Project, keys: string[], includeAssets = true) {
  const plan = planResourceShare(project, keys, includeAssets);
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.data);
  return plan.data;
}

function blueprintWithParameter(project: Project, variableId: string) {
  const graph = createBlueprintGraph('function', '写入分数');
  const write = blueprintNodeDefaults('setVariable');
  write.properties = { variableId, value: 3, scope: project.variables.find(variable => variable.id === variableId)?.persistent ? 'player' : 'project' };
  graph.nodes.push(write);
  connectBlueprintPins(graph, graph.nodes[0].id, 'exec', write.id, 'exec_in');
  project.blueprints.push(graph);
  return graph;
}

test('蓝图只收集实际使用的参数；显式分享参数集携带其中每个参数', () => {
  const source = createProject('资源来源');
  source.assets.push({ id: 'unrelated', name: '不相关图片', kind: 'image', path: 'assets/unrelated.png' });
  source.parameterSets = [{ id: 'settings', name: '测试设置', kind: 'settings' }];
  source.variables.push({ id: 'score', name: '分数', type: 'number', initial: 0, persistent: true, parameterSetId: 'settings' },
    { id: 'other', name: '不相关参数', type: 'asset', assetKind: 'image', initial: 'unrelated', persistent: false, parameterSetId: 'settings' });
  const sourceGraph = blueprintWithParameter(source, 'score');
  const graphKey = 'blueprint:' + sourceGraph.id;
  const pack = selection(source, [graphKey]);
  assert.deepEqual(pack.body.variables?.map(variable => variable.id), ['score']);
  assert.equal(pack.body.assets, undefined);
  assert.deepEqual(pack.entries.map(entry => entry.key).sort(), [graphKey, 'parameterSet:settings'].sort());
  const setPack = selection(source, ['parameterSet:settings']);
  assert.deepEqual(setPack.body.variables?.map(variable => variable.id), ['score', 'other']);
  assert.deepEqual(setPack.body.assets?.map(asset => asset.id), ['unrelated']);

  const target = createProject('资源收件');
  target.variables.push({ id: 'score', name: '分数', type: 'number', initial: 99, persistent: false });
  blueprintWithParameter(target, 'score');
  const original = structuredClone(target);
  const merged = mergeResourceShare(target, pack);
  assert.deepEqual(target, original);
  const copied = merged.project.blueprints[1], variable = merged.project.variables[1];
  assert.notEqual(copied.id, sourceGraph.id);
  assert.notEqual(copied.name, sourceGraph.name);
  assert.notEqual(copied.nodes[1].id, sourceGraph.nodes[1].id);
  assert.equal(copied.links[0].toNodeId, copied.nodes[1].id);
  assert.notEqual(variable.id, 'score');
  assert.equal(variable.resetWithSettings, true);
  assert.equal(copied.nodes[1].properties.variableId, variable.id);
  assert.equal(copied.nodes[1].properties.scope, 'player');
  assert.equal(variable.parameterSetId, merged.project.parameterSets?.[0].id);
  assert.deepEqual(merged.keys, ['blueprint:' + copied.id]);
});

test('文件夹保留子目录与直接选择的素材，缺省依赖素材需明确匹配', () => {
  const source = createProject();
  source.assets.push({ id: 'picture', name: '图片', kind: 'image', path: 'assets/picture.png' }, { id: 'portrait', name: '立绘', kind: 'image', path: 'assets/portrait.png' });
  source.parameterSets = [{ id: 'settings', name: '测试设置', kind: 'settings' }];
  source.variables.push({ id: 'wallpaper', name: '壁纸', type: 'asset', assetKind: 'image', initial: 'picture', persistent: true, parameterSetId: 'settings' });
  source.contentBrowser = { folders: [{ id: 'library', name: '资源' }, { id: 'subfolder', parentId: 'library', name: '子目录' }, { id: 'outside', name: '其他' }],
    favorites: [], assignments: { 'parameterSet:settings': 'subfolder', 'asset:portrait': 'library', 'asset:picture': 'outside' } };
  const pack = selection(source, ['folder:library'], false);
  assert.deepEqual(pack.missingAssets, [{ id: 'picture', name: '图片', kind: 'image' }]);
  assert.deepEqual(pack.body.assets?.map(asset => asset.id), ['portrait']);
  assert.deepEqual(pack.folders.map(folder => folder.id), ['library', 'subfolder']);
  const target = createProject();
  target.assets.push({ id: 'picture', name: '声音', kind: 'audio', path: 'assets/voice.ogg' }, { id: 'replacement', name: '新图片', kind: 'image', path: 'assets/new.png' });
  target.contentBrowser = { folders: [{ id: 'destination', name: '目标' }], assignments: {}, favorites: [] };
  assert.throws(() => mergeResourceShare(target, pack), /明确选择同类型/);
  assert.throws(() => mergeResourceShare(target, pack, { assetMappings: { picture: 'picture' } }), /同类型/);
  const result = mergeResourceShare(target, pack, { assetMappings: { picture: 'replacement' }, destinationFolderId: 'destination' });
  assert.equal(result.project.variables[0].initial, 'replacement');
  const fileTree = result.project.contentBrowser!;
  assert.equal(fileTree.folders[1].parentId, 'destination');
  assert.equal(fileTree.folders[2].parentId, fileTree.folders[1].id);
  assert.equal(fileTree.assignments['parameterSet:' + result.project.parameterSets?.[0].id], fileTree.folders[2].id);
  assert.equal(fileTree.assignments['asset:replacement'], undefined);
});

test('系统页面替换需要确认，并重映射同包的界面对象和事件引用', () => {
  const source = createProject('带确认框', { confirmationLayout: true });
  source.ui.systemPageNames = { messageBox: '确认选项' };
  const key = 'ui-page:' + defaultConfirmationPageId;
  const pack = selection(source, [key]);
  assert.deepEqual(pack.systemPages, [defaultConfirmationPageId]);
  const target = createProject('原有确认框', { confirmationLayout: true });
  const previous = structuredClone(target);
  assert.throws(() => mergeResourceShare(target, pack), /明确确认/);
  const result = mergeResourceShare(target, pack, { replaceSystemPages: true });
  assert.deepEqual(target, previous);
  assert.equal(result.project.ui.components.length, source.ui.components.length);
  assert.equal(result.project.ui.systemPageNames?.messageBox, '确认选项');
  assert.equal(result.project.ui.pageInterfaces?.[defaultConfirmationPageId]?.inputs[0].id, 'message');
  const ids = new Set(result.project.ui.components.map(component => component.id));
  assert.ok(result.project.ui.components.every(component => !component.parentId || ids.has(component.parentId)));
  assert.ok(source.ui.components.every(component => !ids.has(component.id)));
});

test('资源包不会接到同编号剧情或接受伪造的清单与素材路径', () => {
  const project = createProject();
  const graph = createBlueprintGraph('function', '回到原作');
  const jump = blueprintNodeDefaults('switchScene');
  jump.properties.sceneId = project.scenes[0].id;
  graph.nodes.push(jump);
  project.blueprints.push(graph);
  assert.match(planResourceShare(project, ['blueprint:' + graph.id]).problems.join('\n'), /原作品的小章节/);
  project.assets.push({ id: 'image', name: '图片', kind: 'image', path: 'assets/image.png' });
  const valid = selection(project, ['asset:image']);
  const duplicate = structuredClone(valid);
  duplicate.body.assets!.push(structuredClone(duplicate.body.assets![0]));
  assert.throws(() => parseResourceShareData(duplicate), /重复/);
  const path = structuredClone(valid);
  path.body.assets![0].path = 'assets/share/../../outside.png';
  assert.throws(() => parseResourceShareData(path), /受控的文件槽/);
  const bogus = structuredClone(valid);
  bogus.entries[0].key = 'asset:foreign';
  assert.throws(() => parseResourceShareData(bogus), /清单与实际内容不一致/);
});
