import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { planExtension, type ExtensionSource } from '../src/core/extensions';
import { addGameDataParameter } from '../src/core/game-data';
import { createProject, type ParameterAssetKind, type Project } from '../src/core/model';
import { changeParameterKind, changeParameterStorage, removeParameter } from '../src/core/parameter-usages';
import { projectGraphs } from '../src/core/project-resources';
import { validateProject } from '../src/core/validate';
import { adopt, control, expectCandidate, graphOf, install, pageGraphOf, pageProject, restore, sayControls, sha256 } from './helpers/extension-packages';

const about = { id: 'author.bindings', name: '作品联动', author: '测试作者', license: 'CC0' };
function pack(project: Project, version = '1.0.0', hashes: Record<string, string> = {}): ExtensionSource {
  const built = buildExtension(project, { pages: ['say'], blueprints: [] }, { ...about, version }, hashes);
  assert.deepEqual(built.problems, []);
  return { manifest: { ...built.manifest!, project: sha256(JSON.stringify(built.project)) }, project: built.project! };
}
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const follow = (mode: 'follow' | 'sync') => pageProject(sayControls(), project => {
  project.variables = [{ id: 'caption', name: '提示语', type: 'string', initial: '作者自己的提示', persistent: true }];
  project.ui.components[0].propertyControls = { text: { mode, parameterId: 'caption' } };
});
const textWork = () => {
  const project = createProject();
  project.variables = [{ id: 'headline', name: '标题', type: 'string', initial: '我的初值', persistent: true },
    { id: 'subtitle', name: '副标题', type: 'string', initial: '存档初值', persistent: false }];
  return project;
};

test('actual writes in called blueprints, control bindings, property links and page events become explicit permissions', () => {
  const author = follow('sync');
  author.variables.push({ id: 'counter', name: '计数', type: 'number', initial: 7, persistent: true },
    { id: 'clicks', name: '按钮计数', type: 'number', initial: 4, persistent: false },
    { id: 'choice', name: '设置数值', type: 'number', initial: 2, persistent: false });
  author.ui.components.push(control('go', 'say', 'button', { action: 'blueprint', blueprintId: 'runner' }),
    control('adjust', 'say', 'preference', { parameterId: 'choice' }));
  graphOf(author, 'runner', '写入计数', [{ id: 'start_runner', type: 'event' }, { id: 'store', type: 'setVariable', properties: { variableId: 'counter', scope: 'player', value: 2 } }],
    [['start_runner', 'exec', 'store', 'exec_in']]);
  pageGraphOf(author, 'page_click', '点击时', [{ id: 'pressed', type: 'eventClick', properties: { componentId: 'go' } },
    { id: 'increment', type: 'setVariable', properties: { scope: 'project', variableId: 'clicks', value: 1 } }], [['pressed', 'exec', 'increment', 'exec_in']]);
  const source = pack(author);
  assert.deepEqual(source.manifest.bindings.map(binding => [binding.id, binding.access]), ['caption', 'counter', 'clicks', 'choice'].map(id => [id, 'readWrite']));
  for (const binding of source.manifest.bindings) {
    const forged = structuredClone(source);
    forged.manifest.bindings.find(item => item.id === binding.id)!.access = 'read';
    assert.match(packageContents(forged).problems.join(), /会改写.*清单只允许读取/);
  }
  const work = textWork();
  work.variables.push({ id: 'per_save', name: '存档值', type: 'number', initial: 19, persistent: false },
    { id: 'local_count', name: '本机计数', type: 'number', initial: 8, persistent: true });
  const chosen = { caption: 'headline', counter: 'per_save', clicks: 'local_count', choice: 'per_save' };
  const adding = install(work, source, { bindings: chosen }), installed = expectCandidate(adding);
  assert.deepEqual(installed.variables, work.variables);
  assert.deepEqual(projectGraphs(installed).find(graph => graph.name === '写入计数')!.nodes[1].properties, { ...projectGraphs(source.project).find(graph => graph.id === 'runner')!.nodes[1].properties, scope: 'project', variableId: 'per_save' });
  const adopted = adopt(installed, about.id, 'page_say'), event = projectGraphs(adopted).find(graph => graph.uiPageId === 'ui:say')!;
  assert.deepEqual([event.nodes[1].properties.variableId, event.nodes[1].properties.scope], ['local_count', 'player']);
  assert.match(adding.impacts.join('\n'), /读写作品参数：按钮计数 → 本机计数（保存在本机，跨周目）/);
  const collision = structuredClone(source);
  collision.project.variables.find(variable => variable.id === 'counter')!.id = 'runner';
  collision.manifest.bindings = collision.manifest.bindings.filter(binding => binding.id !== 'counter');
  projectGraphs(collision.project).find(graph => graph.id === 'runner')!.nodes[1].properties.variableId = 'runner';
  assert.match(packageContents(collision).problems.join(), /请在清单里声明/);
});

test('picture, audio and video bindings keep the receiver defaults; explicitly used media still travels and is remapped', () => {
  const author = pageProject(sayControls()), kinds: ParameterAssetKind[] = ['image', 'audio', 'video'];
  const suffix = { image: 'png', audio: 'ogg', video: 'webm' };
  for (const kind of kinds) {
    author.assets.push({ id: `author_${kind}`, name: `作者的${kind}`, kind, path: `assets/author_${kind}.${suffix[kind]}` });
    author.variables.push({ id: `wanted_${kind}`, name: `${kind}输入`, type: 'asset', assetKind: kind, initial: `author_${kind}`, persistent: true });
  }
  author.assets.push({ id: 'new_backdrop', name: '点击后的背景', kind: 'image', path: 'assets/new.png' }, { id: 'new_sound', name: '点击后的声音', kind: 'audio', path: 'assets/new.ogg' });
  author.ui.components.push(control('portrait', 'say', 'image', { assetParameterId: 'wanted_image' }), control('movie', 'say', 'video', { assetParameterId: 'wanted_video' }));
  author.ui.components[0].visibleWhen = { kind: 'compare', variableId: 'wanted_image', operator: 'eq', value: 'new_backdrop' };
  pageGraphOf(author, 'event_sound', '更换声音', [{ id: 'after', type: 'eventPage', properties: { pageId: 'ui:say' } },
    { id: 'set_sound', type: 'setVariable', properties: { scope: 'player', variableId: 'wanted_audio', value: 'new_sound' } }], [['after', 'exec', 'set_sound', 'exec_in']]);
  const source = pack(author, '1.0.0', { 'assets/new.png': sha256('new image'), 'assets/new.ogg': sha256('new sound') });
  assert.deepEqual(source.project.assets.map(asset => asset.id).sort(), ['new_backdrop', 'new_sound']);
  assert.deepEqual(source.project.variables.map(variable => variable.initial), ['', '', '']);
  assert.deepEqual(source.manifest.bindings.map(binding => [binding.type, binding.access]), [['image', 'read'], ['audio', 'readWrite'], ['video', 'read']]);
  const work = createProject(), bindings: Record<string, string> = {};
  for (const kind of kinds) {
    work.assets.push({ id: `mine_${kind}`, name: `我的${kind}`, kind, path: `assets/mine_${kind}.${suffix[kind]}` });
    bindings[`wanted_${kind}`] = `chosen_${kind}`;
    work.variables.push({ id: `chosen_${kind}`, name: `选择的${kind}`, type: 'asset', assetKind: kind, initial: `mine_${kind}`, persistent: false });
  }
  for (const kind of kinds) for (const other of kinds.filter(item => item !== kind)) assert.equal(install(work, source, { bindings: { ...bindings, [`wanted_${kind}`]: `chosen_${other}` } }).canApply, false);
  const installed = expectCandidate(install(work, source, { bindings })), adopted = adopt(installed, about.id, 'page_say');
  const map = installed.extensions!.installed[0].idMap;
  assert.deepEqual(adopted.variables, work.variables);
  assert.deepEqual(adopted.ui.components.find(component => component.name === '扩展正文')!.visibleWhen, { kind: 'compare', variableId: 'chosen_image', operator: 'eq', value: map.new_backdrop });
  const setter = projectGraphs(adopted).find(graph => graph.uiPageId === 'ui:say')!.nodes.find(node => node.type === 'setVariable')!;
  assert.deepEqual([setter.properties.variableId, setter.properties.scope, setter.properties.value], ['chosen_audio', 'project', map.new_sound]);
  assert.deepEqual(errors(adopted), []);
});

test('the receiving author can choose an ordinary game value for reads, never for writes or outside a repeated row', () => {
  const work = createProject(), speaker = addGameDataParameter(work, 'speaker'), row = addGameDataParameter(work, 'historySpeaker');
  const reads = pack(follow('follow')), writes = pack(follow('sync'));
  const unwarranted = structuredClone(reads);
  unwarranted.manifest.bindings[0].access = 'readWrite';
  assert.match(packageContents(unwarranted).problems.join(), /扩展内容没有写入这个参数/);
  assert.deepEqual(expectCandidate(install(work, reads, { bindings: { caption: speaker } })).variables, work.variables);
  assert.match(install(work, reads, { bindings: { caption: row } }).problems.join(), /可读取的文字参数/);
  for (const id of [speaker, row]) assert.match(install(work, writes, { bindings: { caption: id } }).problems.join(), /可写入的文字参数/);
  const author = follow('follow');
  author.variables[0].source = 'historySpeaker'; author.variables[0].persistent = false;
  assert.match(buildExtension(author, { pages: ['say'], blueprints: [] }, { ...about, version: '1.0.0' }, {}).problems.join(), /重复行内/);
  author.ui.components.push(control('area', 'say', 'panel'), control('row', 'say', 'panel', { parentId: 'area', repeat: { source: 'history' } }));
  author.ui.components[0].parentId = 'row';
  const repeated = pack(author);
  assert.deepEqual(repeated.manifest.bindings, []);
  assert.deepEqual(packageContents(repeated).gameData, [{ id: 'caption', source: 'historySpeaker' }]);
});

test('upgrades expose new write permissions, reject stale kept pages, and do not change a work until applied', () => {
  const work = textWork(), read = pack(follow('follow')), write = pack(follow('sync'), '2.0.0');
  const installed = expectCandidate(install(work, read, { bindings: { caption: 'headline' } })), unchanged = structuredClone(installed);
  assert.equal(installed.schemaVersion, 5);
  assert.equal(expectCandidate(install(work, read, { bindings: { caption: 'subtitle' } })).schemaVersion, 4);
  const upgrade = install(installed, write), updated = expectCandidate(upgrade);
  assert.deepEqual(installed, unchanged);
  assert.match(upgrade.impacts.join('\n'), /权限扩大：“提示语”从只读改为可读写/);
  assert.deepEqual(updated.variables, work.variables);
  const edited = adopt(updated, about.id, 'page_say');
  edited.ui.components.find(component => component.name === '扩展正文')!.x = 0.33;
  const away = restore(edited, about.id, 'page_say'), next = pack(follow('follow'), '3.0.0');
  for (const kept of [edited, away]) {
    const before = structuredClone(kept), attempt = install(kept, next, { bindings: { caption: 'subtitle' } });
    assert.equal(attempt.canApply, false);
    assert.match(attempt.problems.join(), /本地改稿仍使用旧版的参数或写入权限/);
    assert.equal(install(kept, next).canApply, false, 'a permission decrease cannot silently keep a writer');
    assert.deepEqual(kept, before);
    assert.throws(() => changeParameterKind(kept, 'headline', 'number'), /正在使用这个参数/);
    assert.throws(() => changeParameterStorage(kept, 'headline', false), /正在使用这个参数/);
    assert.throws(() => removeParameter(kept, 'headline', 'subtitle'), /正在使用这个参数/);
    const replaced = expectCandidate(install(kept, next, { bindings: { caption: 'subtitle' }, useIncoming: ['page_say'] }));
    assert.deepEqual(replaced.extensions!.installed[0].bindings, { caption: 'subtitle' });
    assert.deepEqual(replaced.variables, work.variables);
  }
  const corrupt = structuredClone(away);
  corrupt.variables[0].source = 'speaker'; corrupt.variables[0].persistent = false;
  assert.match(errors(corrupt).join(), /缺少类型与读写权限相符的作品参数/);
  const detached = expectCandidate(planExtension(away, { kind: 'detach', packageId: about.id }));
  assert.doesNotThrow(() => changeParameterStorage(detached, 'headline', false));
});

test('the original page waiting to be restored also protects parameters used only in its event logic', () => {
  const work = textWork(), original = pageGraphOf(work, 'my_page', '原页', [{ id: 'open_page', type: 'eventPage', properties: { pageId: 'ui:say' } },
    { id: 'set_mine', type: 'setVariable', properties: { scope: 'project', variableId: 'subtitle', value: '恢复' } }], [['open_page', 'exec', 'set_mine', 'exec_in']]);
  original.uiInstanceId = 'base';
  const source = pack(follow('follow')), active = adopt(expectCandidate(install(work, source, { bindings: { caption: 'headline' } })), about.id, 'page_say');
  assert.equal(projectGraphs(active).some(graph => graph.id === original.id), false);
  assert.throws(() => changeParameterStorage(active, 'subtitle', true), /再更改保存方式/);
  assert.throws(() => removeParameter(active, 'subtitle'), /再删除/);
  const restored = restore(active, about.id, 'page_say');
  changeParameterStorage(restored, 'subtitle', true);
  assert.equal(projectGraphs(restored).find(graph => graph.id === original.id)!.nodes[1].properties.scope, 'player');
});
