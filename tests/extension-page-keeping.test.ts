import assert from 'node:assert/strict';
import test from 'node:test';
import { synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { buildExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { parseExtensionManifest, planExtension, type ExtensionSource } from '../src/core/extensions';
import { keepPageVariation, scopedLogic, visiblePage } from '../src/core/extension-pages';
import { gameDataParameter } from '../src/core/game-data';
import { createProject, effectiveUiComponents, type BlueprintGraph, type BlueprintNode, type Project, type UiAnimationClip } from '../src/core/model';
import { parameterExtensionReaders, removeParameter } from '../src/core/parameter-usages';
import { projectGraphs, setProjectGraphs } from '../src/core/project-resources';
import { createUiEventGraph, uiGraphOnPage } from '../src/core/ui-logic';
import { validateProject } from '../src/core/validate';
import { adopt, control, expectCandidate, install, livelyPage, restore, sayControls, sha256 } from './helpers/extension-packages';

const about: ExtensionMetadata = { id: 'author.lively-page', name: '会动的对话页', version: '1.0.0', author: '作者', license: '可自由使用' };
const chosen: ExtensionSelection = { pages: ['say'], blueprints: [] };
function packaged(project: Project, version = about.version): ExtensionSource {
  const built = buildExtension(project, chosen, { ...about, version }, {});
  assert.deepEqual(built.problems, []);
  return { manifest: parseExtensionManifest({ ...built.manifest!, project: sha256(JSON.stringify(built.project)) }), project: built.project! };
}
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const nodeOf = (graph: BlueprintGraph, type: BlueprintNode['type']) => { const node = graph.nodes.find(item => item.type === type); assert.ok(node); return node; };
const given = (project: Project, key: string) => { const id = project.extensions?.installed[0]?.idMap[key]; assert.ok(id, key); return id!; };
const detach = { kind: 'detach' as const, packageId: about.id }, remove = { kind: 'remove' as const, packageId: about.id };
const scheme = (project: Project, name: string) => { const found = project.ui.instances?.find(item => item.name === name); assert.ok(found, name); return found!; };
/** The event graphs of the dialogue page that run while `schemeId` is the scheme in use. */
function running(project: Project, schemeId: string): BlueprintGraph[] {
  const viewing = { ...project, ui: { ...project.ui, activeInstanceId: schemeId } };
  return projectGraphs(viewing).filter(graph => graph.uiPageId === 'ui:say' && uiGraphOnPage(viewing, graph, 'ui:say'));
}
function nightWork(components: Project['ui']['components'] = []) {
  const work = createProject('别人的作品');
  work.ui.instances = [{ id: 'night', name: '夜间方案', components, ...(components.length ? { pages: { say: { layout: 'custom' as const } } } : {}) }];
  work.ui.activeInstanceId = 'night';
  return work;
}

test('a parameter an added extension reads cannot be deleted while the extension is in the work', () => {
  const source = packaged(livelyPage().project);
  const installed = expectCandidate(install(createProject('别人的作品'), source)), own = gameDataParameter(installed, 'speaker')!;
  assert.deepEqual(parameterExtensionReaders(installed, own.id), ['会动的对话页']);
  const attempt = structuredClone(installed);
  assert.throws(() => removeParameter(attempt, own.id), /扩展“会动的对话页”正在使用这个参数。请先在「扩展」里移除它，或保留内容并解除关联，再删除。/);
  assert.deepEqual(attempt, installed, 'a refused deletion changes nothing');

  // A parameter the work was asked to provide is read in the same way.
  const bound = structuredClone(installed);
  bound.variables.push({ id: 'mood', name: '心情', type: 'number', initial: 0, persistent: false });
  bound.extensions!.installed[0].bindings = { asked: 'mood' };
  assert.deepEqual(parameterExtensionReaders(bound, 'mood'), ['会动的对话页']);
  assert.throws(() => removeParameter(bound, 'mood'), /请先在「扩展」里移除它/);

  // Once the extension is let go, the parameter is the work's own to delete.
  const kept = expectCandidate(planExtension(adopt(installed, about.id, 'page_say'), detach));
  assert.deepEqual(parameterExtensionReaders(kept, own.id), []);
  removeParameter(kept, own.id);
  assert.equal(kept.variables.some(variable => variable.id === own.id), false);
});

test('a record that names a parameter no longer in the work is reported, and the extension can still be removed', () => {
  const source = packaged(livelyPage().project), blank = createProject('别人的作品');
  const installed = expectCandidate(install(blank, source));
  // A work saved before deletion was refused, or edited by hand.
  const stale = structuredClone(installed);
  stale.variables = [];
  assert.deepEqual(errors(stale), ['扩展“会动的对话页”读取的游戏数据已不在作品里，它的内容无法再采用。请在「扩展」里移除它后重新添加。']);
  const removed = expectCandidate(planExtension(stale, remove));
  assert.deepEqual([removed.extensions, removed.variables, errors(removed)], [undefined, [], []]);
  assert.deepEqual(errors(adopt(expectCandidate(install(removed, source)), about.id, 'page_say')), []);
});

test('an update that keeps the adopter\'s version of a page keeps the game values that version reads', () => {
  const author = livelyPage(), first = packaged(author.project);
  // The next version drops the link to the speaker and reads no value of the game.
  const next = structuredClone(author.project);
  setProjectGraphs(next, projectGraphs(next).filter(graph => graph.id !== author.link.id));
  next.variables = [];
  synchronizeBlueprintSignatures(next);
  const second = packaged(next, '2.0.0');

  const blank = createProject('别人的作品'), installed = expectCandidate(install(blank, first)), own = gameDataParameter(installed, 'speaker')!;
  const edited = adopt(installed, about.id, 'page_say');
  nodeOf(projectGraphs(edited).find(graph => graph.id === given(edited, `page_say/graph/${author.graph.id}`))!, 'setVariable').properties.value = 5;
  const expected = { parameters: { [author.speaker]: own.id }, added: [own.id] };

  const keeping = install(edited, second), kept = expectCandidate(keeping);
  assert.match(keeping.impacts.join('\n'), /保留本地修改：对话页（基准 v1\.0\.0）。/);
  assert.deepEqual(kept.extensions!.installed[0].gameData, expected, 'the kept page still reads the speaker through the extension');
  assert.deepEqual(kept.variables, [own]);
  assert.throws(() => removeParameter(structuredClone(kept), own.id), /请先在「扩展」里移除它/);

  // The same holds when their version is put away with the extension rather than in use.
  const away = expectCandidate(install(restore(edited, about.id, 'page_say'), second));
  assert.deepEqual(away.extensions!.installed[0].gameData, expected);
  assert.deepEqual(errors(adopt(away, about.id, 'page_say')), []);

  // Taking the new version lets the value go, and removing the extension leaves the work as it was.
  const replacing = install(kept, second, { useIncoming: ['page_say'] }), replaced = expectCandidate(replacing);
  assert.match(replacing.impacts.join('\n'), /移除随扩展加入的游戏数据参数：当前说话人。/);
  assert.deepEqual([replaced.variables, replaced.extensions!.installed[0].gameData], [[], undefined]);
  const removed = expectCandidate(planExtension(restore(replaced, about.id, 'page_say'), remove));
  assert.deepEqual({ ...removed, schemaVersion: blank.schemaVersion }, blank);

  // An unchanged page simply follows the update.
  const followed = expectCandidate(install(adopt(installed, about.id, 'page_say'), second));
  assert.deepEqual([followed.variables, followed.extensions!.installed[0].gameData], [[], undefined]);
});

test('a page kept on letting an extension go runs only its own event graphs', () => {
  const source = packaged(livelyPage().project);
  // The scheme that adopted the page holds the page's graphs, so what it had before derives from the scheme above it.
  const work = nightWork(), mine = createUiEventGraph(work, 'ui:say', '夜间');
  const adopted = adopt(expectCandidate(install(work, source)), about.id, 'page_say');
  const brought = projectGraphs(adopted).filter(graph => graph.uiInstanceId === 'night').map(graph => graph.id);
  const letting = planExtension(adopted, detach), kept = expectCandidate(letting);
  const before = scheme(kept, '采用前 · 对话页');
  assert.equal(before.baseUiId, undefined);
  assert.deepEqual(running(kept, before.id).map(graph => [graph.name, graph.uiInstanceId]), [[mine.name, before.id]]);
  assert.deepEqual(running(kept, 'night').map(graph => graph.id), brought, 'the adopting scheme goes on with the page it kept');
  assert.match(letting.impacts.join('\n'), /原布局另存为“采用前 · 对话页”方案。它以“基础界面”为上级，其他页面沿用那里的样子，不带上“夜间方案”的页面事件。/);
  assert.deepEqual([errors(kept), errors({ ...kept, ui: { ...kept.ui, activeInstanceId: before.id } })], [[], []]);

  // A page not in use is kept as a copy, which does not take up the events of the scheme being worked in.
  const own = nightWork(), theirs = createUiEventGraph(own, 'ui:say', '夜间');
  const copied = expectCandidate(planExtension(expectCandidate(install(own, source)), detach)), copy = scheme(copied, '项目副本 · 对话页');
  assert.equal(copy.baseUiId, undefined);
  assert.deepEqual(running(copied, copy.id).map(graph => graph.uiInstanceId), [copy.id, copy.id]);
  assert.deepEqual(running(copied, 'night').map(graph => graph.id), [theirs.id]);
});

test('a page kept on letting an extension go still derives from the scheme it was in when nothing there changes it', () => {
  // A page without logic, adopted by a scheme with a page of its own.
  const plain = createProject('扩展工程');
  plain.ui.components = sayControls();
  plain.ui.pages = { say: { layout: 'custom' } };
  const source = packaged(plain);
  const work = nightWork([control('night_note', 'say', 'text', { name: '夜间正文', text: '夜' }), control('night_body', 'say', 'text', { binding: 'dialogue', y: 0.7 })]);
  const letting = planExtension(adopt(expectCandidate(install(work, source)), about.id, 'page_say'), detach), kept = expectCandidate(letting);
  const before = scheme(kept, '采用前 · 对话页');
  assert.equal(before.baseUiId, 'night');
  assert.doesNotMatch(letting.impacts.join('\n'), /为上级/);
  const shown = (project: Project, id: string) => effectiveUiComponents({ ...project.ui, activeInstanceId: id }).filter(component => component.page === 'say').map(component => component.id).sort();
  assert.deepEqual(shown(kept, before.id), ['night_body', 'night_note']);
  assert.deepEqual(errors(kept), []);

  // A copy made while that scheme is being worked in derives from it too.
  const copied = expectCandidate(planExtension(expectCandidate(install(work, source)), detach));
  assert.equal(scheme(copied, '项目副本 · 对话页').baseUiId, 'night');
});

test('an extension can be let go when the adopting scheme only inherited the page', () => {
  const source = packaged(livelyPage().project);
  const work = nightWork();
  work.ui.components = [...work.ui.components, control('own_note', 'say', 'text', { name: '我的正文', text: '我的' }), control('own_body', 'say', 'text', { binding: 'dialogue', y: 0.7 })];
  work.ui.pages = { ...work.ui.pages, say: { layout: 'custom' } };
  const adopted = adopt(expectCandidate(install(work, source)), about.id, 'page_say');
  assert.deepEqual(adopted.ui.instances![0].hiddenComponentIds, ['own_note', 'own_body']);
  // The night scheme hides the base controls now, so the earlier page is kept under the base interface, which still shows them.
  const kept = expectCandidate(planExtension(adopted, detach)), before = scheme(kept, '采用前 · 对话页');
  assert.equal(before.baseUiId, undefined);
  const shown = effectiveUiComponents({ ...kept.ui, activeInstanceId: before.id }).filter(component => component.page === 'say').map(component => component.id).sort();
  assert.deepEqual(shown, ['own_body', 'own_note']);
  assert.deepEqual([errors(kept), errors({ ...kept, ui: { ...kept.ui, activeInstanceId: before.id } })], [[], []]);
});

test('detaching after deleting the adopting scheme preserves colliding independent controls, events and animations', () => {
  const author = livelyPage(), source = packaged(author.project), original = livelyPage('night').project;
  original.ui.instances![0].components = original.ui.components;
  original.ui.instances![0].pages = original.ui.pages;
  original.ui.components = []; original.ui.pages = {};
  const ownPage = visiblePage(original, 'night', 'say');
  const adopted = adopt(expectCandidate(install(original, source)), about.id, 'page_say');
  const extensionPage = visiblePage(adopted, 'night', 'say');
  adopted.ui.instances = [{ id: 'unrelated', name: '不相关方案', components: [...structuredClone(ownPage.components), ...structuredClone(extensionPage.components)], pages: { say: { layout: 'custom' } } }];
  delete adopted.ui.activeInstanceId;
  const separateLogic = scopedLogic({ graphs: [...ownPage.logic!.graphs, ...extensionPage.logic!.graphs], animations: [...ownPage.logic!.animations, ...extensionPage.logic!.animations], variables: [] }, 'unrelated');
  separateLogic.graphs.forEach((graph, index) => { graph.name = `不相关事件 ${index + 1}`; });
  setProjectGraphs(adopted, separateLogic.graphs); adopted.ui.animations = separateLogic.animations;
  const beforeAttempt = structuredClone(adopted), unrelated = structuredClone(adopted.ui.instances[0]);
  const result = planExtension(adopted, detach), kept = expectCandidate(result);
  assert.deepEqual(adopted, beforeAttempt);
  assert.deepEqual(kept.ui.instances?.find(item => item.id === 'unrelated'), unrelated);
  assert.deepEqual(running(kept, 'unrelated'), separateLogic.graphs);
  assert.deepEqual(kept.ui.animations?.filter(clip => clip.uiInstanceId === 'unrelated'), separateLogic.animations);
  assert.deepEqual(kept.ui.pageVariables, adopted.ui.pageVariables);
  const used = new Set(unrelated.components.map(component => component.id));
  for (const name of ['采用前 · 对话页', '项目副本 · 对话页']) {
    const found = scheme(kept, name), controls = new Set(found.components.map(component => component.id));
    assert.ok(found.components.every(component => !used.has(component.id)));
    const graphs = running(kept, found.id);
    const clips: UiAnimationClip[] = kept.ui.animations!.filter(clip => clip.uiInstanceId === found.id);
    assert.equal(graphs.length, 2); assert.equal(clips.length, 1);
    const click = graphs.flatMap(graph => graph.nodes).find(node => node.type === 'eventClick')!;
    const animation = graphs.flatMap(graph => graph.nodes).find(node => node.type === 'playUiAnimation')!;
    assert.ok(controls.has(String(click.properties.componentId)));
    assert.equal(animation.properties.animationId, clips[0].id);
    assert.ok(clips[0].tracks.every(track => controls.has(track.componentId)));
    assert.deepEqual(errors({ ...kept, ui: { ...kept.ui, activeInstanceId: found.id } }), []);
  }
  const copy = scheme(kept, '项目副本 · 对话页'), credits = kept.extensions?.credits?.find(credit => credit.id === about.id);
  assert.ok(credits?.pages?.some(page => page.schemeId === copy.id && page.slot === 'say'));
  assert.ok(copy.components.every(component => credits?.resourceIds.includes(component.id)));
  assert.ok(copy.components.every(component => !used.has(component.id)));
  assert.deepEqual(expectCandidate(planExtension(adopted, detach)), kept, 'the reviewed identities must match the submitted operation');
});

test('keeping ordinary live page logic never moves it out of the existing scheme', () => {
  const { project } = livelyPage('night');
  const source = visiblePage(project, 'night', 'say'), originalGraphs = structuredClone(projectGraphs(project));
  const originalAnimations = structuredClone(project.ui.animations);
  let serial = 0;
  const kept = keepPageVariation(project, '保留普通页面', 'kept_ordinary', 'base', 'say', source, () => `kept_identity_${++serial}`);
  for (const graph of originalGraphs) assert.deepEqual(projectGraphs(project).find(item => item.id === graph.id), graph);
  for (const clip of originalAnimations!) assert.deepEqual(project.ui.animations?.find(item => item.id === clip.id), clip);
  assert.ok(kept.logic?.graphs.every(graph => !originalGraphs.some(item => item.id === graph.id)));
  assert.ok(kept.logic?.animations.every(clip => !originalAnimations!.some(item => item.id === clip.id)));
  assert.deepEqual(kept.components, source.components, 'inherited controls keep their stable identity');
  assert.deepEqual(errors(project), []);
});
