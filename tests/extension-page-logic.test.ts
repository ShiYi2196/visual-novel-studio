import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { createBlueprintVariable } from '../src/core/blueprint-state';
import { buildExtension, draftExtension, type ExtensionMetadata, type ExtensionSelection } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { visiblePage } from '../src/core/extension-pages';
import { extensionResourceModified, parseExtensionManifest, planExtension, type ExtensionSource } from '../src/core/extensions';
import { addGameDataParameter, gameDataParameter } from '../src/core/game-data';
import { createProject, type BlueprintGraph, type BlueprintNode, type Project, type UiAnimationClip } from '../src/core/model';
import { withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectGraphs } from '../src/core/project-resources';
import { createUiAnimationClip } from '../src/core/ui-animation-clips';
import { createUiEventGraph } from '../src/core/ui-logic';
import { listUiParameterBindings, markUiParameterBindingGraph, uiParameterBindingMarker } from '../src/core/ui-parameter-links';
import { addUiRepeatContent } from '../src/core/ui-repeat-authoring';
import { validateProject } from '../src/core/validate';
import { parseProject } from '../src/desktop/project-store';
import { adopt, control, expectCandidate, graphOf, install, livelyPage, packageSource, pageGraphOf, pageProject, restore, runAfter, sayControls, sayPage, sha256 } from './helpers/extension-packages';

const about: ExtensionMetadata = { id: 'author.lively-page', name: '会动的对话页', version: '1.0.0', author: '作者', license: '可自由使用' };
const chosen: ExtensionSelection = { pages: ['say'], blueprints: [] };
/** The package an author would write out for a page of `project`: its dialogue page unless another is chosen. */
function packaged(project: Project, version = about.version, id = about.id, selection = chosen): ExtensionSource {
  const built = buildExtension(project, selection, { ...about, id, version }, {});
  assert.deepEqual(built.problems, []);
  return { manifest: parseExtensionManifest({ ...built.manifest!, project: sha256(JSON.stringify(built.project)) }), project: built.project! };
}
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const graphById = (project: Project, id: string) => { const graph = projectGraphs(project).find(item => item.id === id); assert.ok(graph, `找不到蓝图 ${id}`); return graph; };
const nodeOf = (graph: BlueprintGraph, type: BlueprintNode['type']) => { const node = graph.nodes.find(item => item.type === type); assert.ok(node, `“${graph.name}”里没有 ${type} 节点`); return node; };
/** The identity the work gave to what the package calls `key`. */
function given(project: Project, key: string, packageId = about.id): string {
  const id = project.extensions?.installed.find(record => record.id === packageId)?.idMap[key];
  assert.match(id ?? '', /^ext_[a-z0-9_]+$/, key);
  return id!;
}
const stamp = (graph: BlueprintGraph) => nodeOf(graph, 'event').properties[uiParameterBindingMarker];
/** Whether the editor would still take the graph for the parameter link it generated. */
function linked(graph: BlueprintGraph): boolean {
  const again = structuredClone(graph);
  markUiParameterBindingGraph(again);
  return typeof stamp(graph) === 'string' && stamp(again) === stamp(graph);
}
const scopes = (graph: BlueprintGraph) => [...new Set([graph.uiInstanceId, ...graph.nodes.flatMap(node => Object.hasOwn(node.properties, 'uiInstanceId') ? [node.properties.uiInstanceId] : [])])];
const adoptPage = { kind: 'adopt' as const, packageId: about.id, resourceId: 'page_say' };
const remove = (packageId = about.id) => ({ kind: 'remove' as const, packageId });

test('a page takes what it does into a package and into the work that adopts it, and leaves nothing behind', () => {
  const author = livelyPage();
  assert.deepEqual(errors(author.project), []);
  const draft = draftExtension(author.project, chosen, about);
  assert.deepEqual(draft.problems, []);
  assert.deepEqual(draft.manifest!.bindings, [], 'a value the game supplies is not asked of the adopting work');
  assert.deepEqual(draft.contents!.gameData, [{ id: author.speaker, source: 'speaker' }]);

  // The package is an ordinary project that keeps the page's logic where any project does, written for the base interface.
  const source = packaged(author.project), held = source.project;
  assert.deepEqual(projectGraphs(held).map(graph => [graph.id, graph.uiPageId, graph.uiInstanceId]), [[author.graph.id, 'ui:say', 'base'], [author.link.id, 'ui:say', 'base']]);
  assert.deepEqual(held.ui.pageVariables, { 'ui:say': [author.count] });
  assert.deepEqual(held.ui.animations, [author.clip]);
  assert.deepEqual(held.variables.map(variable => [variable.id, variable.source]), [[author.speaker, 'speaker']]);
  assert.deepEqual(errors(held), []);
  assert.deepEqual(packageContents({ ...source, project: parseProject(JSON.parse(JSON.stringify(held))).project }), packageContents(source), 'the package reads back from its file as the same content');

  const blank = createProject('别人的作品');
  const adding = install(blank, source), installed = expectCandidate(adding);
  assert.match(adding.impacts.join('\n'), /读取游戏数据：当前说话人（为作品添加这项只读参数）。/);
  assert.match(adding.impacts.join('\n'), /“对话页”带有 2 张事件蓝图、1 个页面变量、1 段界面动画，采用时随页面一起生效。/);
  // Adding only records: the pages in use and the work's blueprints are as they were.
  assert.deepEqual([installed.ui, projectGraphs(installed)], [blank.ui, []]);
  const record = installed.extensions!.installed[0], own = gameDataParameter(installed, 'speaker')!;
  assert.deepEqual(installed.variables, [own]);
  assert.deepEqual(record.gameData, { parameters: { [author.speaker]: own.id }, added: [own.id] });
  assert.deepEqual(errors(installed), errors(blank));
  assert.deepEqual(expectCandidate(install(blank, source)).extensions!.installed[0].idMap, record.idMap, 'the same package is given the same identities every time');

  const adopting = planExtension(installed, adoptPage), adopted = expectCandidate(adopting);
  assert.match(adopting.impacts.join('\n'), /这一页带来 2 张事件蓝图、1 个页面变量、1 段界面动画，只在当前界面方案中生效。/);
  assert.deepEqual(errors(adopted), []);
  const name = (key: string) => given(adopted, `page_say/${key}`);
  const graph = graphById(adopted, name(`graph/${author.graph.id}`)), link = graphById(adopted, name(`graph/${author.link.id}`));
  assert.deepEqual(projectGraphs(adopted), [graph, link]);
  assert.deepEqual([graph.name, graph.uiPageId, ...scopes(graph)], ['对话页 · 事件图', 'ui:say', 'base']);
  // Every identity is the work's own, and what pointed at one follows it.
  const click = nodeOf(graph, 'eventClick'), set = nodeOf(graph, 'setVariable'), play = nodeOf(graph, 'playUiAnimation');
  assert.equal(click.id, name(`graph/${author.graph.id}/node/${nodeOf(author.graph, 'eventClick').id}`));
  assert.equal(click.properties.componentId, name('control/go'));
  assert.deepEqual([set.id, set.properties.variableId], [name(`graph/${author.graph.id}/node/${author.add.id}`), name(`variable/${author.count.id}`)]);
  assert.deepEqual(adopted.ui.pageVariables, { 'ui:say': [{ ...author.count, id: name(`variable/${author.count.id}`) }] });
  assert.equal(play.properties.animationId, name(`animation/${author.clip.id}`));
  const [track] = author.clip.tracks, clip = `animation/${author.clip.id}`;
  assert.deepEqual(adopted.ui.animations, [{ ...author.clip, id: name(clip), tracks: [{ ...track, id: name(`${clip}/track/${track.id}`), componentId: name('control/note'),
    keys: track.keys.map(key => ({ ...key, id: name(`${clip}/key/${key.id}`) })) }] }]);
  // The link follows the work's own parameter and is still one the editor manages.
  assert.equal(nodeOf(link, 'getVariable').properties.variableId, own.id);
  assert.deepEqual(link.nodes.filter(node => node.type === 'setUiProperty').map(node => node.properties.componentId), [name('control/note'), name('control/note')]);
  assert.equal(linked(link), true);
  assert.notEqual(stamp(link), stamp(author.link));
  assert.equal(extensionResourceModified(adopted, about.id, 'page_say'), false);
  // Nothing the author's work called things is left as an identity of the adopting work.
  const authored = new Set([author.speaker, author.count.id, author.clip.id, track.id, ...track.keys.map(key => key.id), 'note', 'body', 'go',
    ...[author.graph, author.link].flatMap(item => [item.id, ...item.nodes.map(node => node.id)])]);
  const { extensions: _records, ...live } = adopted;
  JSON.stringify(live, (_key, value) => { if (typeof value === 'string') assert.equal(authored.has(value), false, value); return value; });
  assert.deepEqual(parseProject(JSON.parse(JSON.stringify(adopted))).project, adopted, 'the work is saved and opened again with the page and its records intact');

  // Restoring gives back the work as it was before the page was adopted; removing, as it was before the extension was added.
  const restored = restore(adopted, about.id, 'page_say');
  assert.deepEqual(restored, installed);
  assert.match(planExtension(adopted, remove()).problems.join(), /扩展正在提供对话页/);
  const removing = planExtension(restored, remove()), removed = expectCandidate(removing);
  assert.match(removing.impacts.join('\n'), /移除随扩展加入的游戏数据参数：当前说话人。\n作品的其他参数与玩家存档不变/);
  assert.deepEqual({ ...removed, schemaVersion: blank.schemaVersion }, blank);
});

test('a page made in one interface scheme lands in the scheme that adopts it, beside what that scheme had', () => {
  const author = livelyPage('dusk'), source = packaged(author.project), held = source.project;
  assert.deepEqual(scopes(author.graph), ['dusk']);
  // Whichever scheme a page is taken from, the package writes its logic for the base interface.
  assert.deepEqual([held.ui.instances, source.manifest.provides], [undefined, [{ kind: 'page', id: 'page_say', name: '对话页', slot: 'say' }]]);
  assert.deepEqual(projectGraphs(held).map(scopes), [['base'], ['base']]);
  assert.deepEqual(held.ui.animations!.map(clip => clip.uiInstanceId), ['base']);
  assert.equal(linked(graphById(held, author.link.id)), true);
  assert.deepEqual(errors(held), []);

  // The adopting work has logic of its own on this page, for the base interface and for its night scheme, and a blueprint and a page variable going by the names the package uses.
  const work = createProject('别人的作品');
  work.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  const day = createUiEventGraph(work, 'ui:say', '白天');
  work.ui.activeInstanceId = 'night';
  const mine = createUiEventGraph(work, 'ui:say', '对话页');
  const tally = createBlueprintVariable(work, { scope: 'page', pageId: 'ui:say' }, '点击次数', 'number', 7);
  runAfter(mine, mine.nodes[0], ['setVariable', { scope: 'page', pageId: 'ui:say', variableId: tally.id, value: 2 }]);
  const flash = createUiAnimationClip(work, 'ui:say');
  graphOf(work, 'own_link', '界面参数联动', [{ id: 'own_link_start', type: 'event' }]);
  synchronizeBlueprintSignatures(work);
  assert.deepEqual(errors(work), []);
  assert.deepEqual([scopes(day), scopes(mine), flash.uiInstanceId], [['base'], ['night'], 'night']);

  const installed = expectCandidate(install(work, source));
  const adopting = planExtension(installed, adoptPage), adopted = expectCandidate(adopting);
  assert.match(adopting.impacts.join('\n'), /这一页带来 2 张事件蓝图、1 个页面变量、1 段界面动画，只在当前界面方案中生效。/);
  assert.match(adopting.impacts.join('\n'), /当前方案在这一页原有的 1 张事件蓝图、1 段界面动画先收起，恢复原页时放回。/);
  assert.deepEqual(errors(adopted), []);
  const name = (key: string) => given(adopted, `page_say/${key}`);
  const graph = graphById(adopted, name(`graph/${author.graph.id}`)), link = graphById(adopted, name(`graph/${author.link.id}`));
  // The scheme's own logic for the page gives way to the page's; the base interface's and the work's other blueprints stay where they are.
  assert.deepEqual(projectGraphs(adopted), [day, graphById(work, 'own_link'), graph, link]);
  assert.deepEqual([scopes(graph), scopes(link)], [['night'], ['night']]);
  assert.deepEqual(adopted.ui.animations!.map(clip => [clip.id, clip.uiInstanceId]), [[name(`animation/${author.clip.id}`), 'night']]);
  // A name the work already uses is told apart; what refers to it goes by identity.
  assert.deepEqual([graph.name, link.name], ['对话页 · 事件图', '界面参数联动 2']);
  const count = name(`variable/${author.count.id}`);
  assert.deepEqual(adopted.ui.pageVariables, { 'ui:say': [tally, { ...author.count, id: count, name: '点击次数 2' }] });
  assert.equal(nodeOf(graph, 'setVariable').properties.variableId, count);
  assert.equal(linked(link), true);
  assert.equal(extensionResourceModified(adopted, about.id, 'page_say'), false);
  // What the scheme had is kept with the adoption, together with where it sat.
  assert.deepEqual(adopted.extensions!.adoptions[0].previous.logic, { graphs: [mine], variables: [tally], animations: [flash], graphPositions: [1], animationPositions: [0] });
  assert.deepEqual(visiblePage(adopted, 'base', 'say'), visiblePage(work, 'base', 'say'));

  const restored = restore(adopted, about.id, 'page_say');
  assert.deepEqual(restored, installed);
  assert.deepEqual({ ...expectCandidate(planExtension(restored, remove())), schemaVersion: work.schemaVersion }, work);
});

test('an update brings the new logic of a page, and what its adopter changed stays until they ask for the new version', () => {
  const author = livelyPage(), first = packaged(author.project);
  const adopted = adopt(expectCandidate(install(createProject('别人的作品'), first)), about.id, 'page_say');
  const name = (key: string, project = adopted) => given(project, `page_say/${key}`);
  const logicId = name(`graph/${author.graph.id}`);
  // The author now counts in another page variable and no longer plays the animation.
  const next = structuredClone(author.project), logic = graphById(next, author.graph.id);
  const total = createBlueprintVariable(next, { scope: 'page', pageId: 'ui:say' }, '总次数', 'number', 0);
  nodeOf(logic, 'setVariable').properties.variableId = total.id;
  logic.nodes = logic.nodes.filter(node => node.id !== author.play.id);
  logic.links = logic.links.filter(wire => wire.toNodeId !== author.play.id);
  delete next.ui.animations;
  synchronizeBlueprintSignatures(next);
  assert.deepEqual(errors(next), []);
  const second = packaged(next, '2.0.0');
  assert.deepEqual(second.project.ui.pageVariables, { 'ui:say': [total] }, 'a page variable no event graph of the page uses stays with its author');

  const updating = install(adopted, second), updated = expectCandidate(updating);
  assert.match(updating.impacts.join('\n'), /“对话页”带有 2 张事件蓝图、1 个页面变量，已随页面一起更新。/);
  assert.deepEqual(errors(updated), []);
  // What the new version still has keeps the identity the work gave it, so nothing arrives a second time.
  assert.deepEqual(projectGraphs(updated).map(graph => graph.id), projectGraphs(adopted).map(graph => graph.id));
  const counted = name(`variable/${total.id}`, updated);
  assert.deepEqual(updated.ui.pageVariables, { 'ui:say': [{ ...total, id: counted }] });
  assert.equal(nodeOf(graphById(updated, logicId), 'setVariable').properties.variableId, counted);
  assert.equal(updated.ui.animations, undefined);
  assert.deepEqual([updated.variables, updated.extensions!.installed[0].gameData], [adopted.variables, adopted.extensions!.installed[0].gameData]);
  assert.equal(extensionResourceModified(updated, about.id, 'page_say'), false);
  assert.equal(install(updated, second).changed, false);

  // A change to what the page does is the adopter's version of it. A name is not: it may have been changed where the page landed.
  const renamed = structuredClone(adopted);
  graphById(renamed, logicId).name = '我的点击逻辑';
  assert.equal(extensionResourceModified(renamed, about.id, 'page_say'), false);
  renamed.ui.pageVariables!['ui:say'][0].initial = 3;
  assert.equal(extensionResourceModified(renamed, about.id, 'page_say'), true);
  const edited = structuredClone(adopted);
  nodeOf(graphById(edited, logicId), 'setVariable').properties.value = 5;
  assert.equal(extensionResourceModified(edited, about.id, 'page_say'), true);

  const keeping = install(edited, second), kept = expectCandidate(keeping);
  assert.match(keeping.impacts.join('\n'), /保留本地修改：对话页（基准 v1\.0\.0）。/);
  assert.deepEqual([projectGraphs(kept), kept.ui], [projectGraphs(edited), edited.ui]);
  const replaced = expectCandidate(install(kept, second, { useIncoming: ['page_say'] }));
  assert.deepEqual([projectGraphs(replaced), replaced.ui], [projectGraphs(updated), updated.ui]);

  // Restoring keeps the adopter's version with the extension, and adopting again brings it back.
  const put = restore(edited, about.id, 'page_say');
  assert.deepEqual([projectGraphs(put), put.ui.pageVariables, put.ui.animations], [[], undefined, undefined]);
  const page = put.extensions!.installed[0].resources[0];
  assert.ok(page.kind === 'page' && page.local?.logic);
  assert.equal(nodeOf(page.local.logic.graphs.find(graph => graph.id === logicId)!, 'setVariable').properties.value, 5);
  const back = adopt(put, about.id, 'page_say');
  assert.deepEqual([projectGraphs(back), back.ui], [projectGraphs(edited), edited.ui]);
  assert.match(planExtension(put, remove()).problems.join(), /“对话页”已经在本项目修改/);
});

test('what a page cannot take along is refused with the reason', () => {
  const page = (setup: (project: Project) => void, controls = sayControls(), options: Parameters<typeof packageSource>[4] = {}) =>
    packageSource('sample.refused', '1.0.0', pageProject(controls, setup), [sayPage()], options);
  /** An event graph of the dialogue page that goes on with `nodes`. */
  const logic = (project: Project, ...nodes: Parameters<typeof graphOf>[3]) => pageGraphOf(project, 'logic', '页面逻辑', [{ id: 'logic_start', type: 'event' }, ...nodes]);
  const tool = (setup: (project: Project) => void, ...nodes: Parameters<typeof graphOf>[3]) => {
    const project = pageProject(sayControls(), setup);
    graphOf(project, 'tool', '工具', [{ id: 'tool_start', type: 'event' }, ...nodes]);
    return packageSource('sample.refused', '1.0.0', project, [{ kind: 'blueprint', id: 'tool', name: '工具' }]);
  };
  const title = control('title', 'main', 'text', { name: '标题', text: '标题' });
  const otherScheme = (project: Project) => { project.ui.instances = [{ id: 'other', name: '另一套', components: [] }]; };
  const fade = (extra: Partial<UiAnimationClip> = {}): UiAnimationClip => ({ id: 'fade', name: '淡入', pageId: 'ui:say', duration: 1, tracks: [], ...extra });
  const counted = (project: Project) => { project.ui.pageVariables = { 'ui:say': [{ id: 'count', name: '次数', type: 'number', initial: 0 }] }; };
  const readingTool = tool(counted, { id: 'read', type: 'getVariable', properties: { scope: 'page', pageId: 'ui:say', variableId: 'count' } });
  const pageVariableScope = /蓝图“工具”读写了页面变量；只有页面自己的事件蓝图可以使用页面变量/;
  const speakerBound = pageProject(sayControls()), speaker = addGameDataParameter(speakerBound, 'speaker');
  const cases: [string, ExtensionSource, RegExp][] = [
    ['a text command', page(project => { logic(project, { id: 'command', type: 'sceneAction', properties: { command: '@背景：夜路' } }); }), /事件蓝图“页面逻辑”含有文字指令节点/],
    ['a control of another page', page(project => { logic(project, { id: 'set', type: 'setUiProperty', properties: { componentId: 'title' } }); }, [...sayControls(), title]), /事件蓝图“页面逻辑”操作了不在这一页的控件/],
    ['a variable of another page', page(project => {
      project.ui.pageVariables = { 'ui:main': [{ id: 'elsewhere', name: '别页的变量', type: 'number', initial: 0 }] };
      logic(project, { id: 'read', type: 'getVariable', properties: { scope: 'page', pageId: 'ui:main', variableId: 'elsewhere' } });
    }), /事件蓝图“页面逻辑”读写了其他页面的页面变量/],
    ['a page variable that is gone', page(project => { logic(project, { id: 'read', type: 'getVariable', properties: { scope: 'page', variableId: 'gone' } }); }), /事件蓝图“页面逻辑”使用的页面变量已不存在/],
    ['an animation of another scheme', page(project => { otherScheme(project); project.ui.animations = [fade({ uiInstanceId: 'other' })]; logic(project, { id: 'play', type: 'playUiAnimation', properties: { animationId: 'fade' } }); }),
      /事件蓝图“页面逻辑”用到的界面动画“淡入”不属于这一页的当前界面方案/],
    ['an animation that moves a control of another page', page(project => { project.ui.animations = [fade({ tracks: [{ id: 'track', componentId: 'title', property: 'opacity', keys: [{ id: 'key', time: 0, value: 0, easing: 'linear' }] }] })]; },
      [...sayControls(), title]), /界面动画“淡入”有轨道指向不在这一页的控件/],
    ['an event that fires in another scheme only', page(project => { otherScheme(project); logic(project, { id: 'click', type: 'eventClick', properties: { componentId: 'note', uiInstanceId: 'other' } }); }),
      /事件蓝图“页面逻辑”里，“.+”只在另一个界面方案中触发，无法随这一页带走/],
    ['an event of the page kept in a blueprint of the work', page(project => { graphOf(project, 'timer', '定时刷新', [{ id: 'tick', type: 'eventTimer', properties: { pageId: 'ui:say' } }], [], { kind: 'ui' }); }),
      /事件写在蓝图“定时刷新”里，这张蓝图不属于这一页.*这一页的事件图/],
    ['a parameter of the work it would change', page(project => {
      project.variables.push({ id: 'flag', name: '旗标', type: 'boolean', initial: false, persistent: false });
      logic(project, { id: 'write', type: 'setVariable', properties: { scope: 'project', variableId: 'flag' } });
    }, sayControls(), { bindings: [{ id: 'flag', name: '旗标', type: 'boolean', access: 'read' }] }), /事件蓝图“页面逻辑”会改写参数“旗标”；清单只允许读取这个参数/],
    ['a custom page', page(project => { project.ui.customPages.push({ id: 'extra', name: '附加页', modal: true, components: [] }); logic(project, { id: 'open', type: 'showUiPage', properties: { pageId: 'extra' } }); }),
      /事件蓝图“页面逻辑”用到了自定义页面“附加页”，扩展暂时不能携带自定义页面/],
    ['a character', page(project => { project.characters.push({ id: 'hero', name: '主角', color: '#ffffff', expressions: [] }); logic(project, { id: 'show', type: 'showCharacter', properties: { characterId: 'hero' } }); }),
      /事件蓝图“页面逻辑”用到了角色“主角”，扩展暂时不能携带角色/],
    ['an event graph of another page', page(project => { pageGraphOf(project, 'title_logic', '标题逻辑', [{ id: 'title_start', type: 'event' }], [], 'ui:main'); logic(project, { id: 'call', type: 'callFunction', properties: { graphId: 'title_logic' } }); }),
      /调用了页面的事件蓝图“标题逻辑”；事件蓝图只随它自己的页面和界面方案一起做成扩展/],
    ['a game value it would change', page(project => { logic(project, { id: 'write', type: 'setVariable', properties: { scope: 'project', variableId: addGameDataParameter(project, 'speaker') } }); }),
      /会改写参数“当前说话人”；游戏数据由游戏提供，只能读取/],
    ['a game value the manifest asks the work for', packageSource('sample.refused', '1.0.0', speakerBound, [sayPage()], { bindings: [{ id: speaker, name: '当前说话人', type: 'string', access: 'read' }] }),
      /“当前说话人”是游戏数据，由游戏提供，不需要也不能交给作品提供/],
    ['a game value kept as something the game does not offer', page(project => { project.variables.push({ id: 'odd', name: '怪参数', type: 'number', initial: 0, persistent: false, source: 'speaker' }); },
      [...sayControls(), control('mark', 'say', 'text', { visibleWhen: { kind: 'compare', variableId: 'odd', operator: 'gte', value: 1 } })]), /「怪参数」读取游戏数据「当前说话人」，类型应为文字/],
    ['a reference this version cannot follow', page(project => { project.assets.push({ id: 'backdrop', name: '背景', kind: 'image', path: 'assets/backdrop.png' }); logic(project, { id: 'odd', type: 'delay', properties: { futureTarget: 'backdrop' } }); }),
      /事件蓝图“页面逻辑”的节点“.+”里有当前版本认不出的引用（properties\.futureTarget：backdrop）/],
    ['a page variable named where this version does not look', page(project => {
      counted(project);
      logic(project, { id: 'read', type: 'getVariable', properties: { scope: 'page', variableId: 'count' } }, { id: 'odd', type: 'delay', properties: { futureVariable: 'count' } });
    }), /认不出的引用（properties\.futureVariable：count）/],
    // A page variable, a page animation and a page input belong to the page; a blueprint offered by itself cannot reach them.
    ['a blueprint of the work using a page variable', readingTool, pageVariableScope],
    ['a blueprint of the work using a variable of a page offered alongside it',
      packageSource('sample.refused', '1.0.0', readingTool.project, [...readingTool.manifest.provides, sayPage()]), pageVariableScope],
    ['a blueprint of the work playing a page animation', tool(project => { project.ui.animations = [fade()]; }, { id: 'play', type: 'playUiAnimation', properties: { animationId: 'fade' } }),
      /蓝图“工具”播放或停止了界面动画“淡入”；界面动画只能由它所在页面的事件蓝图控制/],
    ['a blueprint of the work reading a page input', tool(() => undefined, { id: 'read', type: 'getPageInput', properties: { pageId: 'ui:say', parameterId: 'who' } }), /蓝图“工具”读写了页面输入或输出/],
    ['an event graph offered without its page', (() => { const project = pageProject(sayControls()); logic(project); return packageSource('sample.refused', '1.0.0', project, [{ kind: 'blueprint', id: 'logic', name: '页面逻辑' }]); })(),
      /蓝图“页面逻辑”是页面的事件蓝图，只随它自己的页面一起做成扩展，不能单独提供/],
  ];
  for (const [name, source, expected] of cases) {
    assert.match(packageContents(source).problems.join('\n'), expected, name);
    const plan = install(createProject(), source);
    assert.equal(plan.canApply, false, name);
    assert.match(plan.problems.join('\n'), expected, name);
  }
});

for (const pageId of ['ui:say', 'journal']) test(`sharing ${pageId} refuses an unowned component message listener for that page only`, () => {
  const project = pageProject(sayControls());
  project.ui.customPages.push({ id: 'journal', name: '手记页', modal: true, components: [] });
  project.gamePresets = [{ id: 'open_journal', name: '查看手记', pageId: 'journal' }];
  const selection = pageId === 'ui:say' ? chosen : { pages: [], blueprints: [], gamePresets: ['open_journal'] };
  const draft = () => draftExtension(project, selection, about);
  const provides = draft().manifest?.provides;
  assert.ok(provides);

  const listener = graphOf(project, 'legacy_messages', '旧消息接收图', [{ id: 'received', type: 'eventComponentMessage', properties: { pageId, message: 'note.changed' } }], [], { kind: 'ui' });
  const reason = /旧消息接收图.*事件图/;
  assert.match(draft().problems.join('\n'), reason);
  const source = packageSource(about.id, about.version, withAuthorWorkflowFormat(project), provides);
  const adding = install(createProject(), source);
  assert.equal(adding.canApply, false);
  assert.equal(adding.candidate, undefined);
  assert.match(adding.problems.join('\n'), reason);

  listener.nodes[0].properties.pageId = pageId === 'ui:say' ? 'journal' : 'ui:say';
  assert.deepEqual(draft().problems, []);
  listener.nodes[0].properties.pageId = pageId;
  listener.uiPageId = pageId;
  const carried = draft();
  assert.deepEqual(carried.problems, []);
  const page = carried.contents?.resources.find(resource => resource.kind === 'page' || resource.kind === 'gamePage');
  assert.ok(page?.content.logic?.graphs.some(graph => graph.id === listener.id && graph.nodes[0].properties.pageId === pageId));
});

test('a page is offered with the logic that is its own, and without what is not', () => {
  const content = pageProject([...sayControls(), control('go', 'say', 'button', { text: '继续', action: 'blueprint', blueprintId: 'logic' })], project => {
    // An event graph kept for every scheme, as older works have them, which the page's button also calls; and an animation nothing plays yet.
    pageGraphOf(project, 'logic', '页面逻辑', [{ id: 'logic_start', type: 'event' }, { id: 'read', type: 'getVariable', properties: { scope: 'page', variableId: 'count' } }]);
    project.ui.pageVariables = { 'ui:say': [{ id: 'count', name: '次数', type: 'number', initial: 0 }, { id: 'spare', name: '没用到', type: 'number', initial: 0 }] };
    project.ui.animations = [{ id: 'fade', name: '淡入', pageId: 'ui:say', duration: 1, tracks: [{ id: 'track', componentId: 'note', property: 'opacity', keys: [{ id: 'key', time: 0, value: 0, easing: 'linear' }] }] }];
    // None of the following is the page's as the base interface shows it.
    project.ui.instances = [{ id: 'other', name: '另一套', components: [] }];
    pageGraphOf(project, 'other_logic', '另一套的逻辑', [{ id: 'other_start', type: 'event' }]).uiInstanceId = 'other';
    project.ui.animations.push({ id: 'other_fade', name: '另一套的淡入', pageId: 'ui:say', uiInstanceId: 'other', duration: 1, tracks: [] });
    graphOf(project, 'other_listener', '另一套的点击', [{ id: 'other_click', type: 'eventClick', properties: { componentId: 'note', uiInstanceId: 'other' } }], [], { kind: 'ui' });
    // An agreement with nothing in it asks nothing of the adopting work.
    project.ui.pageInterfaces = { 'ui:say': { version: 1, inputs: [], outputs: [] } };
  });
  const source = packageSource('sample.own-logic', '1.0.0', content, [sayPage()]), contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.deepEqual(contents.resources.map(resource => resource.kind), ['page']);
  const [offered] = contents.resources;
  assert.ok(offered.kind === 'page' && offered.content.logic);
  assert.deepEqual([offered.content.logic.graphs.map(graph => [graph.id, graph.uiInstanceId]), offered.content.logic.variables.map(variable => variable.id), offered.content.logic.animations.map(clip => [clip.id, clip.uiInstanceId])],
    [[['logic', 'base']], ['count'], [['fade', 'base']]]);

  const blank = createProject(), installed = expectCandidate(install(blank, source));
  const ids = installed.extensions!.installed[0].idMap;
  assert.deepEqual(Object.keys(ids).filter(key => /other|spare/.test(key)), []);
  const adopted = adopt(installed, source.manifest.id, 'say_page');
  assert.deepEqual(projectGraphs(adopted).map(graph => [graph.id, graph.name, graph.uiPageId, graph.uiInstanceId]), [[ids['say_page/graph/logic'], '页面逻辑', 'ui:say', 'base']]);
  assert.equal(adopted.ui.components.find(component => component.text === '继续')!.blueprintId, ids['say_page/graph/logic']);
  assert.deepEqual(adopted.ui.pageVariables, { 'ui:say': [{ id: ids['say_page/variable/count'], name: '次数', type: 'number', initial: 0 }] });
  assert.deepEqual(adopted.ui.animations!.map(clip => [clip.id, clip.uiInstanceId, clip.tracks[0].componentId]), [[ids['say_page/animation/fade'], 'base', ids['say_page/control/note']]]);
  assert.deepEqual(errors(adopted), errors(blank));
  assert.deepEqual(restore(adopted, source.manifest.id, 'say_page'), installed);
});

test('two pages of one package that share an event graph each bring a copy of their own', () => {
  const content = pageProject(sayControls('第一套'), project => {
    project.ui.instances = [{ id: 'alternate', name: '另一套', hiddenComponentIds: ['note', 'body'],
      components: [control('alternate_note', 'say', 'text', { name: '扩展正文', text: '第二套' }), control('alternate_body', 'say', 'text', { binding: 'dialogue', y: 0.7 })] }];
    pageGraphOf(project, 'logic', '页面逻辑', [{ id: 'logic_start', type: 'event' }]);
  });
  const source = packageSource('sample.two-pages', '1.0.0', content, [sayPage('page_a', '候选 A'), sayPage('page_b', '候选 B', 'alternate')]);
  const blank = createProject();
  let project = adopt(expectCandidate(install(blank, source)), source.manifest.id, 'page_a');
  const ids = project.extensions!.installed[0].idMap;
  assert.notEqual(ids['page_a/graph/logic'], ids['page_b/graph/logic']);
  assert.deepEqual(projectGraphs(project).map(graph => graph.id), [ids['page_a/graph/logic']]);
  // Taking the other page for the same scheme changes one for the other.
  project = adopt(project, source.manifest.id, 'page_b');
  assert.deepEqual(projectGraphs(project).map(graph => [graph.id, graph.name]), [[ids['page_b/graph/logic'], '页面逻辑']]);
  assert.deepEqual(errors(project), errors(blank));
});

test('a game value a page reads is the adopting work\'s own parameter: made when missing, shared while read, gone when not', () => {
  const author = livelyPage();
  // Where the author filed the parameter is the author's business.
  author.project.parameterSets = [{ id: 'cast_set', name: '演出', kind: 'story' }];
  author.project.variables.find(variable => variable.id === author.speaker)!.parameterSetId = 'cast_set';
  const source = packaged(author.project);
  assert.deepEqual(source.project.variables.map(variable => [variable.source, variable.parameterSetId]), [['speaker', undefined]]);
  assert.deepEqual(errors(source.project), []);

  // A work that already reads the value goes on using its own parameter, and keeps it.
  const work = createProject('别人的作品'), mine = addGameDataParameter(work, 'speaker');
  work.variables[0].name = '谁在说话';
  const reusing = install(work, source), reused = expectCandidate(reusing);
  assert.match(reusing.impacts.join('\n'), /读取游戏数据：当前说话人（作品已有的“谁在说话”）。/);
  assert.deepEqual(reused.variables, work.variables);
  assert.deepEqual(reused.extensions!.installed[0].gameData, { parameters: { [author.speaker]: mine }, added: [] });
  const shown = adopt(reused, about.id, 'page_say');
  assert.equal(nodeOf(graphById(shown, given(shown, `page_say/graph/${author.link.id}`)), 'getVariable').properties.variableId, mine);
  assert.deepEqual({ ...expectCandidate(planExtension(restore(shown, about.id, 'page_say'), remove())), schemaVersion: work.schemaVersion }, work);

  // A work without one is given it. Adding the same version again changes nothing, adopted or not.
  const blank = createProject('别人的作品'), added = expectCandidate(install(blank, source)), own = gameDataParameter(added, 'speaker')!;
  assert.deepEqual(own, { id: own.id, name: '当前说话人', type: 'string', initial: '说话人', persistent: false, resetWithSettings: false, source: 'speaker' });
  for (const project of [added, adopt(added, about.id, 'page_say')]) {
    const again = install(project, source);
    assert.deepEqual([again.canApply, again.changed, again.candidate === project], [true, false, true]);
    assert.equal(project.variables.length, 1);
  }
  // Once the work reads it too, it is the work's to keep.
  const using = structuredClone(added);
  using.ui.components.push(control('who', 'main', 'text', { text: '有人在说话', visibleWhen: { kind: 'compare', variableId: own.id, operator: 'ne', value: '' } }));
  const leaving = planExtension(using, remove()), left = expectCandidate(leaving);
  assert.match(leaving.impacts.join('\n'), /游戏数据参数“当前说话人”仍被作品的其他内容读取，保留为作品自己的参数。\n作品参数与玩家存档不变/);
  assert.deepEqual([left.variables, left.extensions], [[own], undefined]);

  // Two extensions reading one value share one parameter, which leaves with the last of them.
  const twin = packaged(author.project, '1.0.0', 'author.other-page');
  const both = expectCandidate(install(added, twin));
  assert.deepEqual([both.variables, both.extensions!.installed.map(record => record.gameData!.added)], [[own], [[own.id], []]]);
  const one = expectCandidate(planExtension(both, remove()));
  assert.deepEqual([one.variables, one.extensions!.installed.map(record => record.gameData!.added)], [[own], [[own.id]]]);
  assert.deepEqual({ ...expectCandidate(planExtension(one, remove('author.other-page'))), schemaVersion: blank.schemaVersion }, blank);
});

// The game-data check leaves alone the copies kept in a work's extension records: a record's value may only be read
// in a repeated row of the live interface, and those copies are not the live interface.
test('a page that lists the game\'s records is added, adopted and given back like any other', () => {
  const listing = () => {
    const project = pageProject([
      control('area', 'history', 'panel', { name: '列表区域', x: 0.1, y: 0.1, width: 0.8, height: 0.8 }),
      control('row', 'history', 'panel', { name: '一行', parentId: 'area', repeat: { source: 'history' }, x: 0, y: 0, width: 1, height: 0.1 }),
    ]);
    addUiRepeatContent(project, 'row');
    return project;
  };
  const author = listing();
  assert.deepEqual(errors(author), []);
  const source = packaged(author, '1.0.0', about.id, { pages: ['history'], blueprints: [] });
  const rowFields = (project: Project) => project.ui.components.flatMap(component => {
    const base = component.propertyControls?.text?.stack?.base;
    return base?.kind === 'row' ? [base.field] : [];
  }).sort();
  const expectedFields = ['historyDialogue', 'historySpeaker'];
  assert.deepEqual(source.project.variables, []);
  assert.deepEqual(rowFields(source.project), expectedFields);
  // Installing registers the page; adopting activates its direct row bindings.
  const blank = createProject('别人的作品'), installed = expectCandidate(install(blank, source));
  assert.deepEqual(installed.variables, []);
  assert.deepEqual(installed.ui, blank.ui);
  const adopted = adopt(installed, about.id, 'page_history');
  assert.deepEqual(rowFields(adopted), expectedFields);
  assert.deepEqual(errors(adopted), []);
  assert.deepEqual({ ...expectCandidate(planExtension(restore(adopted, about.id, 'page_history'), remove())), schemaVersion: blank.schemaVersion }, blank);
  // A work that lists records itself has its own rows put aside, reads the same values, and gets its rows back.
  const work = listing(), taken = adopt(expectCandidate(install(work, source)), about.id, 'page_history');
  assert.deepEqual([errors(taken), taken.variables], [[], work.variables]);
  assert.deepEqual(restore(taken, about.id, 'page_history').ui, work.ui);
});

// An extension record's own notes of a graph (the identity it gave it, its credits) are not something else that calls
// the graph, so the link stays one the editor manages.
test('a parameter link that came with an adopted page is still one the editor manages', () => {
  const adopted = adopt(expectCandidate(install(createProject('别人的作品'), packaged(livelyPage().project))), about.id, 'page_say');
  const [found] = listUiParameterBindings(adopted, given(adopted, 'page_say/control/note'), 'ui:say', 'text');
  assert.deepEqual([found.managed, found.reason, found.variableId], [true, undefined, gameDataParameter(adopted, 'speaker')!.id]);
});

test('keeping an adopted page after letting its extension go keeps what the page does', () => {
  const author = livelyPage(), source = packaged(author.project);
  const work = createProject('别人的作品');
  work.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  work.ui.activeInstanceId = 'night';
  const mine = createUiEventGraph(work, 'ui:say', '夜间');
  const adopted = adopt(expectCandidate(install(work, source)), about.id, 'page_say');
  const brought = projectGraphs(adopted);
  assert.deepEqual(brought.map(scopes), [['night'], ['night']]);

  const kept = expectCandidate(planExtension(adopted, { kind: 'detach', packageId: about.id }));
  assert.deepEqual(errors(kept), []);
  assert.deepEqual([kept.extensions!.installed, kept.extensions!.adoptions], [[], []]);
  // The page goes on working as the work's own, reading the same game value.
  assert.deepEqual(projectGraphs(kept).filter(graph => graph.uiInstanceId === 'night'), brought);
  assert.deepEqual([kept.ui.animations, kept.ui.pageVariables, kept.variables], [adopted.ui.animations, adopted.ui.pageVariables, adopted.variables]);
  const credited = kept.extensions!.credits![0].resourceIds;
  for (const item of [...brought, ...adopted.ui.animations!]) assert.ok(credited.includes(item.id), item.name);
  // What the scheme had before is kept as a scheme of its own, with its logic.
  const before = kept.ui.instances!.find(scheme => scheme.name === '采用前 · 对话页')!;
  assert.deepEqual(projectGraphs(kept).filter(graph => graph.uiInstanceId === before.id).map(graph => [graph.id, graph.name]), [[mine.id, mine.name]]);

  // When the scheme that adopted the page has been deleted, the page and its logic are kept as a scheme of their own.
  const orphaned = structuredClone(adopted);
  orphaned.ui.instances = [];
  delete orphaned.ui.activeInstanceId;
  const saved = expectCandidate(planExtension(orphaned, { kind: 'detach', packageId: about.id }));
  const copy = saved.ui.instances!.find(scheme => scheme.name === '项目副本 · 对话页')!, earlier = saved.ui.instances!.find(scheme => scheme.name === '采用前 · 对话页')!;
  assert.deepEqual(projectGraphs(saved).map(scopes), [[earlier.id], [copy.id], [copy.id]]);
  assert.deepEqual(saved.ui.animations!.map(clip => clip.uiInstanceId), [copy.id]);
  assert.deepEqual(errors(saved), []);
});

test('an update is refused when it would change what a scheme derived from the adopting one does on the page', () => {
  const author = livelyPage(), first = packaged(author.project);
  const work = createProject('别人的作品');
  work.ui.instances = [{ id: 'night', name: '夜间方案', components: [] }];
  work.ui.activeInstanceId = 'night';
  const adopted = adopt(expectCandidate(install(work, first)), about.id, 'page_say');
  // A scheme made from the night scheme since lays the page out anew, yet still runs the night scheme's event graphs.
  const shown = visiblePage(adopted, 'night', 'say').components.map(component => component.id);
  adopted.ui.instances!.push({ id: 'dawn', name: '黎明方案', baseUiId: 'night', hiddenComponentIds: shown, components: [control('dawn_body', 'say', 'text', { binding: 'dialogue' })] });
  const next = structuredClone(author.project);
  nodeOf(graphById(next, author.graph.id), 'setVariable').properties.value = 2;
  const second = packaged(next, '2.0.0');
  assert.match(install(adopted, second).problems.join(), /此操作也会改变继承此对话页的“黎明方案”/);
  adopted.ui.instances!.pop();
  assert.equal(install(adopted, second).canApply, true);
});

test('a parameter of the work that a page\'s event graph reads is asked of the adopting work', () => {
  const author = livelyPage();
  author.project.variables.push({ id: 'courage', name: '胆识', type: 'number', initial: 2, persistent: false });
  // A click now adds what the parameter holds.
  const read = blueprintNodeDefaults('getVariable');
  Object.assign(read.properties, { scope: 'project', variableId: 'courage' });
  author.graph.nodes.push(read);
  synchronizeBlueprintSignatures(author.project);
  assert.equal(connectBlueprintPins(author.graph, read.id, 'value', author.add.id, 'value'), undefined);
  assert.deepEqual(errors(author.project), []);
  const draft = draftExtension(author.project, chosen, about);
  assert.deepEqual([draft.problems, draft.manifest!.bindings], [[], [{ id: 'courage', name: '胆识', type: 'number', access: 'read' }]]);

  const source = packaged(author.project), work = createProject('别人的作品');
  work.variables.push({ id: 'nerve', name: '胆量', type: 'number', initial: 5, persistent: false });
  assert.match(install(work, source).problems.join(), /请为“胆识”选择/);
  const adopted = adopt(expectCandidate(install(work, source, { bindings: { courage: 'nerve' } })), about.id, 'page_say');
  assert.equal(nodeOf(graphById(adopted, given(adopted, `page_say/graph/${author.graph.id}`)), 'getVariable').properties.variableId, 'nerve');
  assert.deepEqual(errors(adopted), []);
});

test('what its adopter adds to an adopted page is part of their version of the page', () => {
  const source = packaged(livelyPage().project);
  const adopted = adopt(expectCandidate(install(createProject('别人的作品'), source)), about.id, 'page_say');
  const brought = adopted.ui.pageVariables!['ui:say'];
  // The adopter gives the page another event graph, with a page variable of their own.
  const extra = createUiEventGraph(adopted, 'ui:say', '我的补充');
  const seen = createBlueprintVariable(adopted, { scope: 'page', pageId: 'ui:say' }, '看过', 'boolean', false);
  runAfter(extra, extra.nodes[0], ['setVariable', { scope: 'page', pageId: 'ui:say', variableId: seen.id, value: true }]);
  synchronizeBlueprintSignatures(adopted);
  assert.deepEqual(errors(adopted), []);
  assert.equal(extensionResourceModified(adopted, about.id, 'page_say'), true);

  // Restoring takes all of the page's logic out of the work and keeps it with the extension; only the adopter's variable stays.
  const put = restore(adopted, about.id, 'page_say');
  assert.deepEqual([projectGraphs(put), put.ui.pageVariables, put.ui.animations], [[], { 'ui:say': [seen] }, undefined]);
  const back = adopt(put, about.id, 'page_say');
  assert.deepEqual([projectGraphs(back), back.ui.animations, back.ui.components], [projectGraphs(adopted), adopted.ui.animations, adopted.ui.components]);
  assert.deepEqual(back.ui.pageVariables, { 'ui:say': [seen, ...brought] });
  assert.deepEqual(errors(back), []);
  // Letting the extension go keeps their version as a scheme of its own.
  const kept = expectCandidate(planExtension(put, { kind: 'detach', packageId: about.id }));
  const copy = kept.ui.instances!.find(scheme => scheme.name === '项目副本 · 对话页')!;
  assert.deepEqual(projectGraphs(kept).map(graph => [graph.id, ...scopes(graph)]), projectGraphs(adopted).map(graph => [graph.id, copy.id]));
  assert.deepEqual(errors(kept), []);
});

test('a work with no room left for what a page brings is told what to tidy up', () => {
  const source = packaged(livelyPage().project);
  const refusal = (fill: (work: Project) => void) => {
    const work = createProject('别人的作品');
    fill(work);
    return planExtension(expectCandidate(install(work, source)), adoptPage).problems.join('\n');
  };
  assert.match(refusal(work => { for (let index = 0; index < 255; index++) graphOf(work, `own_${index}`, `自己的蓝图 ${index}`, [{ id: `own_${index}_start`, type: 'event' }]); }),
    /作品的蓝图数量已达上限，放不下对话页的事件蓝图。请先整理蓝图。/);
  assert.match(refusal(work => { work.ui.animations = Array.from({ length: 256 }, (_, index) => ({ id: `clip_${index}`, name: `动画 ${index}`, pageId: 'ui:main', duration: 1, tracks: [] })); }),
    /作品的界面动画数量已达上限，放不下对话页的界面动画。请先整理界面动画。/);
  assert.match(refusal(work => { work.ui.pageVariables = { 'ui:say': Array.from({ length: 128 }, (_, index) => ({ id: `state_${index}`, name: `变量 ${index}`, type: 'number' as const, initial: 0 })) }; }),
    /对话页的页面变量已达上限，放不下这一页带来的变量。请先整理页面变量。/);
});
