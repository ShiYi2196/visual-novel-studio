import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema } from '../src/core/model';
import { addGameRuntimeBuiltin, unboundPlayerPreferences } from '../src/core/game-runtime';
import { addGameRuntimeUiObject } from '../src/core/game-runtime-ui';
import { playerPreferenceKeys } from '../src/core/preferences';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { contentKindNames, contentRemovalSelection, contentState, createContentFolder, folderTrail, moveContent, moveContentFolder, moveContentSelection, projectContent, removeContentFolder, removeContentSelection, renameContent, uiPageContentKey } from '../src/core/content-browser';
import { queryContent } from '../src/core/content-query';
import { createCustomUiPage, removeCustomUiPage } from '../src/core/game-flow';
import { uiPageGraphs } from '../src/core/ui-logic';
import { parameterResetsWithSettings, storyParametersId } from '../src/core/parameter-sets';

test('资源列表仅列参数集，参数数量和内置组完整，旧单参数收藏不再产生条目', () => {
  const project = createProject();
  project.variables = [
    { id: 'progress', name: '进度值', type: 'number', initial: 2, persistent: false },
    { id: 'sound', name: '环境音', type: 'number', initial: 1, persistent: true, parameterSetId: 'audio_group' },
  ];
  project.parameterSets = [{ id: 'audio_group', name: '音效参数', kind: 'settings' }];
  project.contentBrowser = { folders: [], assignments: {}, favorites: ['variable:progress', 'parameterSet:audio_group'] };
  const before = structuredClone(project), items = projectContent(project);
  assert.equal(items.filter(item => item.kind === 'variable').length, 0);
  assert.equal(items.filter(item => item.kind === 'parameterSet').length, 3);
  assert.match(items.find(item => item.key === 'parameterSet:parameters_story')!.detail, /^1 项参数/);
  assert.deepEqual(queryContent(project, items, { kinds: [], scope: 'favorites', query: '' }).visible.map(item => item.key), ['parameterSet:audio_group']);
  assert.deepEqual(project, before);
});

test('游戏设置计数包含未被常驻组件接管的内置项，普通参数只计一次', () => {
  const project = createProject();
  const count = () => projectContent(project).find(item => item.key === 'parameterSet:parameters_game')!.detail;
  const all = playerPreferenceKeys.length;
  assert.equal(count(), all + ' 项参数 · 游戏设置');
  addGameRuntimeUiObject(project, '背景音乐');
  assert.equal(count(), all + ' 项参数 · 游戏设置');

  const { object, root } = addGameRuntimeUiObject(project, '声音');
  const component = addGameRuntimeBuiltin(project, object.id, 'audioSettings');
  component.builtin!.fields = { musicVolume: { source: 'parameter', parameterId: 'music' }, soundVolume: { source: 'constant', value: .6 } };
  project.variables.push({ id: 'music', name: '配乐', type: 'number', initial: .5, persistent: true, parameterSetId: 'parameters_game' });
  assert.equal(count(), (all - 1) + ' 项参数 · 游戏设置');
  assert.deepEqual(unboundPlayerPreferences(project, ['musicVolume', 'soundVolume', 'voiceVolume']), ['voiceVolume']);
  component.enabled = false;
  assert.equal(count(), (all + 1) + ' 项参数 · 游戏设置');
  component.enabled = true;
  root.active = false;
  assert.deepEqual(unboundPlayerPreferences(project), playerPreferenceKeys);
});

test('删除参数集或归档目录保留成员及剧情引用，并保留旧恢复设置行为', () => {
  const project = createProject();
  project.parameterSets = [{ id: 'audio_group', name: '音效参数', kind: 'settings' }];
  project.variables = [{ id: 'sound', name: '环境音', type: 'number', initial: 1, persistent: true, parameterSetId: 'audio_group' }];
  const graph = createBlueprintGraph('function', '使用参数'), node = blueprintNodeDefaults('getVariable');
  node.properties.variableId = 'sound'; graph.nodes.push(node); project.blueprints.push(graph);
  const folder = createContentFolder(project, '音效参数目录')!;
  moveContent(project, ['parameterSet:audio_group', 'parameterSet:parameters_story'], folder);
  assert.equal(contentRemovalSelection(project, ['folder:' + folder]).retainedParameters, 1);
  const graphs = structuredClone(project.blueprints);
  assert.equal(removeContentSelection(project, ['folder:' + folder]), 1);
  assert.equal(project.variables.length, 1);
  assert.equal(project.variables[0].id, 'sound');
  assert.equal(project.variables[0].parameterSetId, storyParametersId);
  assert.ok(parameterResetsWithSettings(project, project.variables[0]));
  assert.deepEqual(project.blueprints, graphs);
  assert.equal(removeContentSelection(project, ['parameterSet:parameters_story']), 0);
  assert.equal(projectContent(project).filter(item => item.kind === 'parameterSet').length, 2);
});

test('剧情小章节不进入资源目录、搜索或旧收藏；同名背景素材仍保留', () => {
  const project = createProject(), scene = project.scenes[0];
  project.assets.push({ id: 'background', name: scene.name, kind: 'image', category: 'scene', path: 'background.png' });
  const folder = createContentFolder(project, '旧章节归档')!;
  contentState(project).assignments['scene:' + scene.id] = folder;
  contentState(project).favorites = ['scene:' + scene.id, 'asset:background'];
  const before = structuredClone(project), items = projectContent(project);
  assert.equal(Object.hasOwn(contentKindNames, 'scene'), false);
  assert.ok(!items.some(item => item.key.startsWith('scene:')));
  assert.deepEqual(queryContent(project, items, { kinds: [], query: scene.name, scope: 'all' }).visible.map(item => item.key), ['asset:background']);
  assert.deepEqual(queryContent(project, items, { kinds: [], query: '', scope: 'favorites' }).visible.map(item => item.key), ['asset:background']);
  assert.deepEqual(queryContent(project, items, { kinds: [], query: '', scope: 'folder', folderId: folder }).visible, []);
  assert.deepEqual(project, before);
});

test('旧场景归档与过期资源操作不会删除剧情或跳转引用', () => {
  const project = createProject(), scene = project.scenes[0];
  const graph = createBlueprintGraph('function', '继续剧情'), target = blueprintNodeDefaults('switchScene');
  target.properties.sceneId = scene.id; graph.nodes.push(target); project.blueprints.push(graph);
  const folder = createContentFolder(project, '旧章节归档')!;
  contentState(project).assignments['scene:' + scene.id] = folder;
  contentState(project).favorites = ['scene:' + scene.id];
  const before = structuredClone(project);
  assert.equal(moveContent(project, ['scene:' + scene.id], folder), 0);
  assert.equal(removeContentSelection(project, ['scene:' + scene.id]), 0);
  assert.deepEqual(project, before);
  assert.equal(removeContentFolder(project, folder), 0);
  assert.deepEqual(project.scenes, before.scenes); assert.deepEqual(project.nodes, before.nodes);
  assert.deepEqual(project.chapters, before.chapters); assert.deepEqual(project.blueprints, before.blueprints);
  assert.equal(project.entryId, before.entryId);
  assert.deepEqual(project.contentBrowser!.folders, []);
  assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).scenes, before.scenes);
});

test('content organization persists without changing resource identities, physical paths or blueprint references', () => {
  const project = createProject();
  project.assets.push({ id: 'shared', name: '方院', kind: 'image', path: 'assets/scene.png' });
  const graph = createBlueprintGraph('function', '换景'); graph.id = 'shared'; project.blueprints.push(graph);
  const root = createContentFolder(project, '场景')!, child = createContentFolder(project, '第一章', root)!;
  moveContent(project, ['asset:shared'], child); moveContent(project, ['blueprint:shared'], root);
  contentState(project).favorites = ['asset:shared', 'blueprint:shared'];
  renameContent(project, projectContent(project).find(item => item.key === 'asset:shared')!, '雨中方院');
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  assert.equal(reopened.assets[0].path, 'assets/scene.png');
  assert.equal(reopened.assets[0].id, 'shared'); assert.equal(reopened.assets[0].name, '雨中方院');
  assert.equal(reopened.blueprints[0].name, '换景');
  assert.deepEqual(reopened.contentBrowser, JSON.parse(JSON.stringify(project.contentBrowser)));
  assert.deepEqual(folderTrail(reopened, child).map(folder => folder.name), ['场景', '第一章']);
  moveContent(reopened, ['not-a-resource'], root);
  assert.equal(reopened.contentBrowser!.assignments['not-a-resource'], undefined);
});

test('folders reject cycles and sibling collisions and deleting one removes its complete subtree', () => {
  const project = createProject(); project.assets.push({ id: 'picture', name: '图', path: 'image.png', kind: 'image' });
  const parent = createContentFolder(project, '剧情')!, child = createContentFolder(project, '场景', parent)!;
  const sibling = createContentFolder(project, '场景')!;
  moveContent(project, ['asset:picture'], parent);
  assert.equal(createContentFolder(project, '场景'), undefined);
  assert.equal(moveContentFolder(project, parent, child), false);
  assert.equal(moveContentFolder(project, child, child), false);
  assert.equal(moveContentFolder(project, child), false);
  assert.equal(moveContentFolder(project, child, 'missing'), false);
  removeContentFolder(project, parent);
  assert.equal(project.assets.length, 0);
  assert.equal(project.contentBrowser!.assignments['asset:picture'], undefined);
  assert.equal(project.contentBrowser!.folders.find(folder => folder.id === child), undefined);
  assert.equal(project.contentBrowser!.folders.find(folder => folder.id === sibling)!.name, '场景');
  assert.equal(project.contentBrowser!.folders.length, 1);
});

test('older projects need no migration and damaged folder chains cannot trap the resource browser', () => {
  const project = projectSchema.parse(createProject()); assert.equal(project.contentBrowser, undefined);
  project.contentBrowser = { folders: [{ id: 'first', name: '甲', parentId: 'second' }, { id: 'second', name: '乙', parentId: 'first' }], assignments: {}, favorites: [] };
  assert.equal(folderTrail(project, 'first').length, 2);
  assert.equal(folderTrail(project, 'missing').length, 0);
});

test('recursive deletion protects references outside the selection and never partly removes a folder', () => {
  const project = createProject();
  project.assets.push({ id: 'used', name: '在用图片', path: 'assets/used.png', kind: 'image' }, { id: 'unused', name: '闲置图片', path: 'assets/unused.png', kind: 'image' });
  const folder = createContentFolder(project, '素材')!;
  moveContent(project, ['asset:used', 'asset:unused'], folder);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].actions.push({ kind: 'background', assetId: 'used', transition: 'none' });
  const before = structuredClone(project);
  assert.throws(() => removeContentSelection(project, ['asset:used', 'asset:unused', 'folder:' + folder]), /仍被/);
  assert.deepEqual(project, before);
  assert.throws(() => removeContentSelection(project, ['asset:unused', 'folder:' + folder]), /仍被/);
  assert.deepEqual(project, before);
  removeContentSelection(project, ['asset:unused']);
  assert.deepEqual(project.assets.map(asset => asset.id), ['used']);
  assert.equal(project.assets[0].path, 'assets/used.png');
  assert.equal(project.contentBrowser!.assignments['asset:used'], folder);
  assert.equal(project.contentBrowser!.assignments['asset:unused'], undefined);
  assert.equal(passage.lines[0].actions.at(-1)!.kind, 'background');
});

test('mixed folder and resource moves retain identities and blueprint renaming updates invocations only', () => {
  const project = createProject(), graph = createBlueprintGraph('effect', '庭院入场');
  project.blueprints.push(graph);
  project.scriptText = { format: 'vns-text-1', content: '@庭院入场\n旁白：庭院入场' };
  const child = createContentFolder(project, '演出')!, destination = createContentFolder(project, '章节')!;
  const other = createContentFolder(project, '图片', child)!;
  assert.equal(moveContentSelection(project, ['folder:' + child, 'folder:' + other, 'blueprint:' + graph.id], destination), 2);
  assert.deepEqual(folderTrail(project, other).map(folder => folder.name), ['章节', '演出', '图片']);
  renameContent(project, projectContent(project).find(item => item.id === graph.id)!, '雨中入场');
  assert.match(project.scriptText.content, /@雨中入场【/);
  assert.match(project.scriptText.content, /旁白：庭院入场/);
  assert.equal(project.contentBrowser!.assignments['blueprint:' + graph.id], destination);
});

test('界面蓝图按名称和类型发现；同名页面与图使用各自的稳定身份', () => {
  const project = createProject();
  const first = createCustomUiPage(project, '雨夜界面');
  const second = createCustomUiPage(project, '另一页'); second.name = first.name;
  const graph = createBlueprintGraph('function', first.name); graph.id = first.id; project.blueprints.push(graph);
  const snapshot = structuredClone(project);
  const items = projectContent(project);
  const eventIds = project.blueprints.filter(item => item.kind === 'ui').map(item => item.id);
  assert.equal(eventIds.length, 2);
  assert.ok(eventIds.every(id => !items.some(item => item.key === 'blueprint:' + id)));
  assert.equal(uiPageGraphs(project, first.id).find(item => item.kind === 'ui')?.id, eventIds[0]);
  assert.equal(uiPageGraphs(project, second.id).find(item => item.kind === 'ui')?.id, eventIds[1]);
  const result = queryContent(project, items, { kinds: ['uiPage'], query: '雨夜界面', scope: 'all' });
  assert.deepEqual(result.visible.map(item => item.key), [uiPageContentKey(first.id), uiPageContentKey(second.id)]);
  assert.ok(items.some(item => item.key === 'blueprint:' + first.id));
  assert.ok(items.some(item => item.key === uiPageContentKey('ui:main') && item.kind === 'uiPage'));
  assert.deepEqual(project, snapshot);
  const key = uiPageContentKey(first.id);
  renameContent(project, items.find(item => item.key === key)!, '新页面名称');
  assert.equal(first.name, '新页面名称');
  assert.equal(first.id, snapshot.ui.customPages[0].id);
  assert.deepEqual(project.blueprints, snapshot.blueprints);
  assert.deepEqual(project.ui.customPages[0].components, snapshot.ui.customPages[0].components);
  assert.equal(removeContentSelection(project, [key]), 0);
  const native = uiPageContentKey('ui:main'), nativeItem = items.find(item => item.key === native)!;
  renameContent(project, nativeItem, '雨夜书斋');
  assert.equal(projectContent(project).find(item => item.key === native)?.name, '雨夜书斋');
  assert.deepEqual(project.ui.systemPageNames, { main: '雨夜书斋' });
  const folder = createContentFolder(project, '页面归档')!;
  assert.equal(moveContent(project, [key, native], folder), 2);
  assert.equal(project.contentBrowser?.assignments[key], folder);
  assert.equal(moveContent(project, [key]), 1);
  assert.equal(project.contentBrowser?.assignments[key], undefined);
  moveContent(project, [key], folder);
  assert.equal(contentRemovalSelection(project, ['folder:' + folder]).unfiledPages, 2);
  removeContentFolder(project, folder);
  assert.equal(project.ui.customPages[0].name, '新页面名称');
  assert.equal(project.contentBrowser?.assignments[key], undefined);
});

test('同名专属事件图仅从所属页进入，共享或被公共蓝图调用时恢复独立入口和原归档', () => {
  const project = createProject();
  const first = createCustomUiPage(project, '双生页面'), second = createCustomUiPage(project, first.name);
  const firstGraph = uiPageGraphs(project, first.id).find(graph => graph.kind === 'ui')!;
  const secondGraph = uiPageGraphs(project, second.id).find(graph => graph.kind === 'ui')!;
  firstGraph.name = secondGraph.name = '同名事件';
  const publicGraph = createBlueprintGraph('function', firstGraph.name);
  const timeline = createBlueprintGraph('effect', firstGraph.name);
  timeline.timeline = { tracks: [], clips: [] }; timeline.uiPageId = first.id;
  project.blueprints.push(publicGraph); project.timelinePresets!.push(timeline);
  const key = 'blueprint:' + firstGraph.id, folderId = createContentFolder(project, '旧事件归档')!;
  contentState(project).assignments[key] = folderId;
  contentState(project).favorites = [key];
  const snapshot = structuredClone(project);
  const matching = () => queryContent(project, projectContent(project), { kinds: ['blueprint', 'timeline'], query: firstGraph.name, scope: 'all' }).matching.map(item => item.key);
  assert.deepEqual(matching(), ['blueprint:' + publicGraph.id, 'timeline:' + timeline.id]);
  assert.deepEqual(project, snapshot);
  assert.equal(contentRemovalSelection(project, ['folder:' + folderId]).items.length, 0);

  second.onShowBlueprintId = firstGraph.id;
  assert.deepEqual(matching(), [key, 'blueprint:' + publicGraph.id, 'timeline:' + timeline.id]);
  assert.deepEqual(queryContent(project, projectContent(project), { kinds: [], query: '', scope: 'folder', folderId }).visible.map(item => item.key), [key]);
  delete second.onShowBlueprintId;
  const call = blueprintNodeDefaults('callFunction'); call.properties.graphId = firstGraph.id;
  publicGraph.nodes.push(call);
  assert.deepEqual(matching(), [key, 'blueprint:' + publicGraph.id, 'timeline:' + timeline.id]);
});

test('正式删除自定义页面只清理该页面的归档和收藏', () => {
  const project = createProject();
  const first = createCustomUiPage(project, '要删除的页面'), second = createCustomUiPage(project, '仍在使用的页面');
  const firstKey = uiPageContentKey(first.id), secondKey = uiPageContentKey(second.id);
  const folder = createContentFolder(project, '页面归档')!;
  moveContent(project, [firstKey, secondKey], folder);
  contentState(project).favorites = [firstKey, secondKey];
  removeCustomUiPage(project, first.id);
  assert.deepEqual(project.ui.customPages.map(page => page.id), [second.id]);
  assert.deepEqual(project.contentBrowser?.assignments, { [secondKey]: folder });
  assert.deepEqual(project.contentBrowser?.favorites, [secondKey]);
});
