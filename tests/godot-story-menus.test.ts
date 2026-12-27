import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { storyMenuEntries } from '../src/core/story-menu';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { createOptionalUiPanel } from '../src/core/ui-optional-panels';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { compileGodotStory } from '../src/runtime/godot-story';

function button(id: string, page: UiComponent['page'], action: UiComponent['action']): UiComponent {
  return { id, page, kind: 'button', action, text: id, x: .15, y: .35, width: .3, height: .1 };
}

function projectWithChapters() {
  const project = createProject('航海日志', { confirmationLayout: true });
  project.chapters.push({ id: 'extra', name: '番外' }, { id: 'empty', name: '尾声' });
  project.scenes.push({ id: 'port', name: '港口', chapterId: 'extra' });
  project.nodes.push({ id: 'island', kind: 'passage', sceneId: 'port', x: 48, y: 360, name: '抵达',
    lines: [{ id: 'shore', text: '船靠岸了。', actions: [] }] });
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, say: { layout: 'custom' } };
  project.ui.components.push(button('begin', 'main', 'start'), { id: 'body', page: 'say', kind: 'text',
    binding: 'dialogue', text: '', x: .1, y: .75, width: .8, height: .2 });
  return project;
}

function compile(project: Project, direct = false, debug = true) {
  project.schemaVersion = pageAndBindingFormat(project);
  const output = compileGodotStory(project, direct ? { entryId: project.entryId } : { flowStart: 'launch', blueprintDebug: debug }, 'navigation');
  assert.deepEqual(output.diagnostics, []);
  return output;
}

test('仅创建菜单不打入无关资源，接上暂停与目录后才包含原本不连通的章节', () => {
  const project = projectWithChapters();
  createOptionalUiPanel(project, 'pause');
  createOptionalUiPanel(project, 'chapterSelect');
  const initial = compile(project).book;
  assert.equal(initial.pausePage, undefined);
  assert.equal(initial.menuShortcut, undefined);
  assert.equal(initial.chapterSelectPage, undefined);
  assert.equal(initial.nodes.island, undefined);
  project.ui.menuShortcutPage = 'pause';
  project.ui.components.push(button('chapters', 'pause', 'chapterSelect'));
  for (const debug of [false, true]) {
    const { book } = compile(project, false, debug);
    assert.equal(book.menuShortcut, 'pause');
    assert.ok(book.pausePage?.confirmation);
    assert.deepEqual(book.pausePage.layers.flatMap(layer => layer.button ? [layer.button.action] : []),
      ['return', 'save', 'load', 'preferences', 'mainMenu', 'chapterSelect']);
    assert.deepEqual(book.chapterSelectPage?.entries.map(item => item.nodeId), [project.entryId, 'island', undefined]);
    assert.ok(book.chapterSelectPage?.confirmation);
    assert.ok(book.nodes.island);
  }
});

test('标题可以打开章节选择，单独试玩对白不加载标题入口，另接对白按钮后可用', () => {
  const project = projectWithChapters();
  project.ui.components.push(button('select', 'main', 'chapterSelect'));
  assert.ok(compile(project).book.nodes.island);
  const fromLine = compile(project, true).book;
  assert.equal(fromLine.title, undefined);
  assert.equal(fromLine.chapterSelectPage, undefined);
  assert.equal(fromLine.nodes.island, undefined);
  project.ui.components.push(button('chapter', 'say', 'chapterSelect'), button('suspend', 'say', 'pause'));
  const { book } = compile(project, true);
  assert.ok(book.nodes.island);
  assert.equal(book.menuShortcut, undefined);
  assert.equal(book.ui.dialogue?.layers.find(item => item.id === 'suspend')?.button?.action, 'pause');
  assert.equal(book.pausePage?.layers.find(item => item.button?.action === 'mainMenu')?.button?.disabled, true);
});

test('停用和配置错误的目标不开放入口，快捷键回退不会重新启用被删的暂停菜单', () => {
  const project = projectWithChapters();
  project.ui.menuShortcutPage = 'pause';
  project.ui.components.push(button('select', 'main', 'chapterSelect'), button('suspend', 'say', 'pause'));
  project.ui.disabledPages = ['pause', 'chapterSelect'];
  const { book, warnings } = compile(project);
  assert.equal(book.menuShortcut, 'save');
  assert.equal(book.pausePage, undefined);
  assert.equal(book.chapterSelectPage, undefined);
  assert.equal(book.nodes.island, undefined);
  assert.equal(book.title?.items.find(item => item.id === 'select')?.button?.disabled, true);
  assert.ok(warnings.some(issue => issue.ui?.componentId === 'select'));
  project.ui.disabledPages = [];
  project.ui.systemPageDefaults = { pause: 'removed' };
  const broken = compile(project);
  assert.equal(broken.book.pausePage, undefined);
  assert.notEqual(broken.book.menuShortcut, 'pause');
  assert.ok(broken.warnings.some(issue => issue.ui?.componentId === 'suspend'));
});

test('自定义暂停页按系统用途解析，设置子页可从暂停菜单进入', () => {
  const project = projectWithChapters();
  const host: UiComponent = { id: 'shell', page: 'custom', kind: 'panel', objectRoot: true, text: '', x: .25, y: .15, width: .5, height: .7 };
  project.ui.customPages.push({ id: 'deck', name: '甲板', modal: true, components: [host] });
  addUiSystemPresenter(project, 'deck', host.id, 'pause', true);
  project.ui.systemPageDefaults = { pause: 'deck' };
  project.ui.menuShortcutPage = 'pause';
  const { book } = compile(project);
  assert.equal(book.pausePage?.pageId, 'deck');
  assert.deepEqual(book.pausePage.layers.flatMap(layer => layer.button ? [layer.button.action] : []), ['return', 'save', 'load', 'preferences', 'mainMenu']);
  for (const action of ['load', 'save', 'preferences'] as const) {
    project.ui.menuShortcutPage = action;
    const direct = compile(project, true).book;
    assert.equal(direct.menuShortcut, action);
    assert.equal(direct.pausePage, undefined);
  }
});

test('空章不会误用未归入场景的节点', () => {
  const project = projectWithChapters();
  Reflect.deleteProperty(project.nodes[0], 'sceneId');
  assert.equal(storyMenuEntries(project, 'chapterList').at(-1)?.nodeId, undefined);
});

test('界面预演保留原对白与暂停页实例，章节、读档和二级设置取消后逐层返回', () => {
  const project = projectWithChapters();
  project.ui.components.push(button('pause', 'say', 'pause'), button('settings', 'pause', 'preferences'),
    button('credits', 'preferences', 'staff'), button('load', 'pause', 'load'), button('select', 'pause', 'chapterSelect'),
    button('back', 'pause', 'return'), button('quit', 'staff', 'return'));
  const click = (componentId: string): UiPreviewEvent => ({ kind: 'click', componentId });
  const escape: UiPreviewEvent = { kind: 'key', key: 'K_ESCAPE' };
  const run = (events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components.filter(item => item.page === 'say'), 'ui:say', {}, events);
  const pause = click('pause');
  const original = run([pause]);
  assert.equal(original.pageId, 'ui:pause');
  for (const [action, pageId] of [['select', 'ui:chapterSelect'], ['load', 'ui:save'], ['settings', 'ui:preferences']]) {
    const child = [pause, click(action)];
    assert.equal(run(child).pageId, pageId);
    if (action === 'load') assert.equal(run(child).saveMode, 'load');
    const parent = run([...child, escape]);
    assert.equal(parent.pageId, 'ui:pause');
    assert.equal(parent.layers.at(-1)?.instance, original.layers.at(-1)?.instance);
    assert.equal(run([...child, escape, click('back')]).pageId, 'ui:say');
  }
  const nested = [pause, click('settings'), click('credits')];
  assert.equal(run(nested).pageId, 'ui:staff');
  assert.equal(run([...nested, click('quit')]).pageId, 'ui:preferences');
  assert.equal(run([...nested, click('quit'), escape]).pageId, 'ui:pause');
});

test('对白和选项的 Esc 及右键沿用显式快捷菜单，返程保留原实例和存读模式', () => {
  const project = projectWithChapters();
  createOptionalUiPanel(project, 'pause');
  const escape: UiPreviewEvent = { kind: 'key', key: 'K_ESCAPE' };
  for (const role of ['say', 'choice'] as const) {
    const address = 'ui:' + role;
    const run = (events: UiPreviewEvent[]) => previewUiLogic(project, project.ui.components.filter(item => item.page === role), address, {}, events);
    const rightClick: UiPreviewEvent = { kind: 'cancelPage', pageId: address };
    const triggers: UiPreviewEvent[] = [rightClick, escape];
    delete project.ui.menuShortcutPage;
    assert.equal(run([escape]).pageId, address);
    assert.equal(run([rightClick]).pageId, address);
    for (const shortcut of ['pause', 'preferences', 'save', 'load'] as const) {
      project.ui.menuShortcutPage = shortcut;
      const initial = run([]);
      assert.ok(initial.keys.includes('K_ESCAPE'));
      assert.equal(initial.cancelPageId, address);
      for (const event of triggers) {
        const opened = run([event]);
        assert.equal(opened.pageId, shortcut === 'load' ? 'ui:save' : 'ui:' + shortcut);
        assert.equal(opened.saveMode, shortcut === 'save' || shortcut === 'load' ? shortcut : undefined);
        assert.equal(run([event, rightClick]).pageId, opened.pageId);
        const restored = run([event, escape]);
        assert.equal(restored.pageId, address);
        assert.equal(restored.layers.at(-1)?.instance, initial.layers.at(-1)?.instance);
      }
    }
  }
});

test('界面预演中作者绑定的 Esc 优先于快捷菜单，标题不触发暂停', () => {
  const project = projectWithChapters();
  createOptionalUiPanel(project, 'pause');
  project.ui.menuShortcutPage = 'pause';
  project.ui.components.push({ ...button('escape_settings', 'say', 'preferences'), shortcut: 'K_ESCAPE' });
  const run = (role: 'say' | 'main') => previewUiLogic(project, project.ui.components.filter(item => item.page === role), 'ui:' + role, {}, [{ kind: 'key', key: 'K_ESCAPE' }]);
  assert.equal(run('say').pageId, 'ui:preferences');
  assert.equal(run('main').pageId, 'ui:main');
});
