import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type Diagnostic, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { prepareGodotChapterSelect } from '../src/runtime/godot-chapter-select';
import { godotConfirmations } from '../src/runtime/godot-ui-confirmation';
import { addReadingResources } from './fixtures/godot-reading-media';

function prepare(project: Project, restartPrompt?: ReturnType<typeof godotConfirmations>['restartPrompt']) {
  const warnings: Diagnostic[] = [];
  const media: string[] = [];
  const prompts = godotConfirmations(project, {}, () => {});
  const page = prepareGodotChapterSelect(project, {}, (identity, kind) => media.push(kind + ':' + identity), warnings,
    restartPrompt ?? prompts.restartPrompt);
  return { page, warnings, media, confirmations: prompts.pages };
}

function component(id: string, fields: Partial<UiComponent> = {}): UiComponent {
  return { id, page: 'chapterSelect', kind: 'chapterList', text: '', x: 0, y: 0, width: 1, height: .75, ...fields };
}

function source(project: Project) {
  return projectSchema.parse({ ...project, schemaVersion: pageAndBindingFormat(project) });
}

test('自定义章节选择保留列表两侧的媒体，章节条目只执行本行操作', () => {
  const project = createProject('章节导航');
  addReadingResources(project);
  project.ui.pages = { chapterSelect: { layout: 'custom' } };
  project.ui.components.push(component('film', { kind: 'video', assetId: 'tide', posterId: 'poster' }),
    component('chapters', { list: { confirmJump: false } }), component('back', { kind: 'button', action: 'return' }),
    component('rig', { kind: 'spine', assetId: 'gull' }));
  const { page, media, warnings } = prepare(source(project));
  assert.ok(page);
  assert.deepEqual(warnings, []);
  assert.deepEqual(page.before.map(layer => layer.kind), ['video']);
  assert.deepEqual(page.after.map(layer => layer.kind), ['button', 'spine']);
  assert.equal(page.row.item.button?.action, 'recordRow');
  assert.deepEqual(media.sort(), ['image:poster', 'video:tide']);
});

test('章节目录按作者顺序选择首个有内容的场景，保留空章及各场景全部节点，不采用剧情图别名', () => {
  const project = createProject('归途');
  const originalChapter = project.chapters[0];
  const originalNodes = project.nodes.map(node => node.id);
  project.chapters.unshift({ id: 'prelude', name: '序章', flowchart: { visible: false, name: '隐藏别名' } },
    { id: 'empty', name: '暂缺' }, { id: 'extra', name: '番外' });
  project.scenes.push({ id: 'blank', name: '留白', chapterId: 'prelude' }, { id: 'port', name: '渡口', chapterId: 'prelude' },
    { id: 'boat', name: '船上', chapterId: 'prelude' }, { id: 'elsewhere', name: '远方', chapterId: 'extra' });
  project.nodes.push(
    { id: 'boat_end', kind: 'end', sceneId: 'boat', name: '内部结局', x: 0, y: 0 },
    { id: 'port_end', kind: 'end', sceneId: 'port', name: '内部终点', x: 0, y: 0 },
    { id: 'port_start', kind: 'start', sceneId: 'port', name: '内部起点', next: 'port_end', x: 0, y: 0 },
    { id: 'extra_end', kind: 'end', sceneId: 'elsewhere', name: '内部尾声', x: 0, y: 0 },
  );
  const story = source(project);
  const original = structuredClone(story);
  const { page, warnings, confirmations } = prepare(story);
  assert.ok(page?.confirmation);
  assert.deepEqual(warnings, []);
  assert.equal(page.pageId, 'ui:chapterSelect');
  assert.deepEqual(page.entries, [
    { id: 'prelude', name: '序章', nodeId: 'port_start', members: ['boat_end', 'port_end', 'port_start'] },
    { id: 'empty', name: '暂缺', members: [] },
    { id: 'extra', name: '番外', nodeId: 'extra_end', members: ['extra_end'] },
    { id: originalChapter.id, name: originalChapter.name, nodeId: project.entryId, members: originalNodes },
  ]);
  assert.deepEqual([page.lockUnread, page.showProgress, page.confirmJump], [false, false, true]);
  assert.equal(confirmations[page.confirmation.page].pageId, 'ui:messageBox');
  assert.equal(page.confirmation.input, 'message');
  assert.equal(page.pageSize, undefined);
  assert.equal(page.row.scrollbar, true);
  assert.ok([...page.before, ...page.after].some(layer => layer.button?.action === 'return' && !layer.button.disabled));
  assert.doesNotMatch(JSON.stringify(page), /隐藏别名|内部起点|内部终点|内部结局|内部尾声/);
  assert.deepEqual(prepare(story).page, page);
  assert.deepEqual(story, original);
});

test('空章仅保留目录位置，缺少入口时无需编译重玩确认', () => {
  const project = createProject();
  project.nodes = [];
  const { page, confirmations } = prepare(project);
  assert.ok(page);
  assert.deepEqual(page.entries, [{ ...project.chapters[0], members: [] }]);
  assert.equal(page.confirmJump, true);
  assert.equal(page.confirmation, undefined);
  assert.deepEqual(confirmations, []);
});

test('章节列表复用系统用途、控制器和页面外观，保留行列与分页、皮肤及按钮声音', () => {
  const project = createProject('章节册');
  project.ui.components = [component('unused', { skin: { idle: 'unused_image' } })];
  project.assets.push(
    ...['paper', 'normal', 'locked', 'page_face', 'unused_image'].map(id => ({ id, name: id, kind: 'image' as const, path: 'assets/' + id + '.png' })),
    { id: 'serif', kind: 'font', name: '宋体', path: 'assets/serif.otf' },
    { id: 'hover', kind: 'audio', name: '悬停', path: 'assets/hover.ogg' },
    { id: 'click', kind: 'audio', name: '按下', path: 'assets/click.ogg' },
  );
  const host = component('host', { page: 'custom', kind: 'panel', objectRoot: true, height: 1 });
  const pageId = 'contents';
  project.ui.customPages.push({ id: pageId, name: '目录', modal: true, background: '#123456', backgroundId: 'paper',
    appearance: { fontAssetId: 'serif', textColor: '#FFEECC', hoverSoundId: 'hover' }, components: [host] });
  addUiSystemPresenter(project, pageId, host.id, 'chapterSelect', true);
  project.ui.systemPageDefaults = { chapterSelect: pageId };
  const parts = project.ui.customPages[0].components;
  const owner = parts.find(part => part.controller?.routes.some(route => route.kind === 'view' && route.view === 'chapterList'))!;
  const target = parts.find(part => part.id === owner.controller!.routes[0].targetId)!;
  Object.assign(owner, { x: .125, y: .25, width: .75, height: .625 });
  target.list = { rows: 2, columns: 3, gapX: 12, gapY: 8, itemHeight: 138, lockUnread: true, showProgress: true, confirmJump: false,
    navigationRect: { x: 0, y: .8, width: 1, height: .2 }, pageSkin: { idle: 'page_face' }, pageSelectedTextColor: '#112233' };
  target.skin = { idle: 'normal', disabled: 'locked' };
  target.clickSoundId = 'click';
  const { page, warnings, media, confirmations } = prepare(source(project));
  assert.ok(page);
  assert.deepEqual(warnings, []);
  assert.deepEqual([page.pageId, page.list.id, page.background, page.backgroundId], [pageId, target.id, '#123456', 'paper']);
  assert.deepEqual([page.lockUnread, page.showProgress, page.confirmJump], [true, true, false]);
  assert.deepEqual(confirmations, []);
  assert.equal(page.confirmation, undefined);
  assert.deepEqual(page.list.frame.matrix.slice(4), [160, 180]);
  assert.deepEqual([page.row.width, page.row.height, page.pageSize, page.row.scrollbar], [312, 138, 6, false]);
  const { navigation, columns, gapX, gapY } = page.row.collection;
  assert.deepEqual([columns, gapX, gapY], [3, 12, 8]);
  assert.deepEqual(navigation.rect, { x: 0, y: 360, width: 960, height: 90 });
  assert.equal(navigation.skin?.idle, 'page_face');
  assert.equal(navigation.selectedColor, '#112233');
  assert.equal(page.row.item.states?.disabled, 'locked');
  assert.equal(page.row.item.style.fontAssetId, 'serif');
  assert.equal(page.row.item.style.textColor, '#FFEECC');
  assert.equal(page.row.item.button?.hoverSoundId, 'hover');
  assert.equal(page.row.item.button?.clickSoundId, 'click');
  assert.deepEqual(media.sort(), ['audio:click', 'audio:hover', 'font:serif', 'image:locked', 'image:normal', 'image:page_face', 'image:paper']);
  assert.equal(target.kind, 'panel');
});

test('章节跳转确认缺失时保留确认要求，主动关闭确认后才跳过编译', () => {
  const project = createProject();
  const list = component('list');
  project.ui.components = [list, component('back', { kind: 'button', action: 'return', text: '返回', y: .8, height: .1 })];
  let calls = 0;
  const broken = () => {
    calls++;
    throw new Error('缺少取消按钮');
  };
  const guarded = prepare(project, broken);
  assert.ok(guarded.page?.confirmJump);
  assert.equal(guarded.page.confirmation, undefined);
  assert.match(guarded.warnings[0].message, /缺少取消按钮/);
  list.list = { confirmJump: false };
  const direct = prepare(project, broken);
  assert.equal(direct.page?.confirmJump, false);
  assert.deepEqual(direct.warnings, []);
  assert.equal(calls, 1);
});

test('停用、无效系统用途、隐藏或多列表与错误布局会停用章节页，跳过素材和确认页', () => {
  const project = createProject();
  project.ui.pages = { chapterSelect: { layout: 'custom' } };
  project.assets.push({ id: 'picture', name: '封面', kind: 'image', path: 'assets/picture.png' });
  const cover = component('cover', { kind: 'image', assetId: 'picture' });
  const list = component('list');
  function unavailable() {
    const { page, warnings, media, confirmations } = prepare(project);
    assert.equal(page, undefined);
    assert.deepEqual(media, []);
    assert.deepEqual(confirmations, []);
    assert.equal(warnings[0].code, 'preview.godot.chapterSelect');
    return warnings[0];
  }
  project.ui.components = [cover, list];
  project.ui.disabledPages = ['chapterSelect'];
  assert.match(unavailable().message, /停用/);
  project.ui.disabledPages = [];
  project.ui.systemPageDefaults = { chapterSelect: 'missing' };
  assert.match(unavailable().message, /系统用途/);
  project.ui.systemPageDefaults = {};
  project.ui.components = [cover];
  assert.match(unavailable().message, /章节列表/);
  project.ui.components = [cover, list, component('second')];
  assert.equal(unavailable().ui?.componentId, 'second');
  for (const fields of [{ visible: false }, { disabled: true }, { x: 2 }, { style: { opacity: 0 } }, { list: { rows: 4, gapY: 300 } }]) {
    project.ui.components = [cover, component('list', fields)];
    assert.equal(unavailable().ui?.componentId, 'list');
  }
});
