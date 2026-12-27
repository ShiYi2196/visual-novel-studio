import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createProject, projectSchema, type UiComponent } from '../src/core/model';
import { musicCollectionView } from '../src/core/music-preview';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { buildManagedUiList } from '../src/core/ui-managed-list-build';
import { godotQuickSave } from '../src/desktop/godot-session';
import { compileGodotStory } from '../src/runtime/godot-story';

const template = 'resources/templates/aihong';
const source = projectSchema.parse(JSON.parse(await readFile(`${template}/project.vns.json`, 'utf8')));

test('标题按页面控制器、对象布局和显示蓝图导出，名称不决定操作', () => {
  const project = structuredClone(source);
  const control = project.ui.components.find(item => item.id === 'ai_title_start')!;
  control.name = '任意按钮';
  control.text = '读取存档';
  const story = compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
  assert.deepEqual(story.diagnostics, []);
  const title = story.book.title;
  assert.ok(title && title.pageId === 'ui:main');
  const find = (id: string) => title.items.find(item => item.id === id)!;
  const start = find('ai_title_start');
  assert.equal(start.action, 'start');
  assert.equal(find('ai_title_archive').action, 'load');
  assert.equal(find('ai_title_quit').action, 'quit');
  assert.equal(find('ai_title_gallery').action, 'gallery');
  assert.equal(find('ai_title_settings').action, 'preferences');
  assert.ok(title.items.some(item => item.action === 'flowchart'));
  assert.ok(story.book.flowchart);
  assert.equal(title.gallery?.length, 8);
  assert.ok(title.gallery?.some(group => group.variants.some(variant => variant.id === 'ai_story_boat')));
  assert.deepEqual(story.warnings, []);
  assert.equal(story.book.recordPages?.music?.pageSize, 12);
  assert.ok(story.book.recordPages?.voiceCollection);
  assert.ok(story.media.has('ai_music_room_2'));
  assert.ok(story.book.recordPages?.voiceConfirmation);
  assert.equal(start.x, 0.09375);
  assert.ok(Math.abs(start.y - 0.86924) < 0.00001);
  assert.equal(find('ai_title_start_image').width, start.width);
  assert.equal(find('ai_title_animation').spine?.animation, 'idle');
  assert.equal(title.musicId, 'ai_presentation_music_main');
  for (const id of ['ai_title_background', 'ai_title_logo', 'ai_title_start_image']) assert.ok(story.media.has(find(id).assetId!));
  assert.ok(story.media.has(title.musicId));
});

test('哀鸿的音乐播放列表按作品顺序分页，发布和编辑预览一致，直达剧情不携带收藏资源', () => {
  const page = uiPageControllerProjection(source, 'ui:musicRoom');
  const widget = page.components.find(component => component.kind === 'musicTrackList')!;
  const first = musicCollectionView(source, widget, 0, []);
  const last = musicCollectionView(source, widget, 1, []);
  assert.deepEqual([first.total, first.pages, first.entries.length, last.entries.length], [20, 2, 12, 8]);
  const ids = [...first.entries, ...last.entries].map(item => item.id);
  for (const blueprintDebug of [true, false]) {
    const story = compileGodotStory(source, { flowStart: 'title', blueprintDebug }, randomUUID());
    const list = story.book.recordPages?.music?.row.collection;
    assert.ok(list && 'entries' in list);
    assert.deepEqual(list.entries.map(item => item.assetId), ids);
    assert.ok(list.entries.every(item => item.caption && story.media.has(item.assetId) && !('path' in item)));
    const voices = story.book.recordPages?.voiceCollection?.row.collection;
    assert.ok(voices && 'entries' in voices && !voices.entries.length);
  }
  const direct = compileGodotStory(source, { entryId: source.entryId }, randomUUID());
  assert.equal(direct.book.recordPages?.music, undefined);
  assert.ok(!direct.media.has('ai_music_room_2'));
});

test('新建托管音乐列表保留作者标题、分页和停止按钮，停用后不泄漏条目和音频', () => {
  const project = createProject('旅途');
  project.ui.pages = { ...project.ui.pages, main: { layout: 'custom' }, musicRoom: { layout: 'custom' } };
  const host: UiComponent = { page: 'musicRoom', id: 'songs', kind: 'panel', text: '', objectRoot: true, x: .1, y: .1, width: .8, height: .7 };
  project.assets.push({ id: 'track', name: '原文件名', kind: 'audio', path: 'test.ogg' });
  const parts = buildManagedUiList(project, host, 'music', [{ id: 'song', label: '曲名', assetId: 'track', unlocked: true }], { rows: 2 });
  project.ui.components.push(host, ...parts,
    { id: 'play', kind: 'button', page: 'main', text: '开始', action: 'start', x: .3, y: .3, width: .4, height: .1 },
    { id: 'listen', kind: 'button', page: 'main', text: '听歌', action: 'music', x: .3, y: .5, width: .4, height: .1 },
    { id: 'back', kind: 'button', page: 'musicRoom', text: '返回', action: 'return', x: .3, y: .85, width: .4, height: .1 });
  const compile = () => compileGodotStory(project, { flowStart: 'title' }, randomUUID());
  const before = structuredClone(project);
  const story = compile();
  assert.deepEqual(story.diagnostics, []);
  assert.deepEqual(story.warnings, []);
  const page = story.book.recordPages?.music;
  assert.equal(page?.pageSize, 2);
  const list = page.row.collection;
  assert.ok(list && 'entries' in list);
  assert.deepEqual(list.entries, [{ id: 'song', assetId: 'track', caption: '曲名', unlocked: true }]);
  const actions = [...page.before, ...page.after].map(layer => layer.button?.action);
  for (const action of ['previousPage', 'nextPage', 'musicStop'] as const) assert.ok(actions.includes(action));
  assert.deepEqual(project, before);
  host.scriptBehaviors![0].enabled = false;
  const disabled = compile();
  const button = disabled.book.title?.items.find(item => item.id === 'listen');
  assert.equal(button?.action, 'unsupported');
  assert.ok(button?.button?.disabled && !disabled.book.recordPages?.music && !disabled.media.has('track'));
  assert.ok(disabled.warnings.some(item => item.message.includes('音乐鉴赏')));
});

test('图片收藏保留单张解锁条件，条件引用失效时只禁用收藏入口', () => {
  const project = structuredClone(source);
  const group = project.ui.components.find(item => item.list?.galleryGroups?.length)?.list?.galleryGroups?.[0];
  assert.ok(group);
  const assetId = group.assetIds[0];
  const condition = { kind: 'compare' as const, variableId: 'ai_caution', operator: 'gt' as const, value: 0 };
  group.variantUnlockWhen = { [assetId]: condition };
  const compile = () => compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
  const title = compile().book.title;
  assert.deepEqual(title?.gallery?.flatMap(row => row.variants).find(item => item.id === assetId)?.condition, condition);
  condition.variableId = 'deleted';
  const story = compile();
  assert.deepEqual(story.diagnostics, []);
  assert.equal(story.book.title?.gallery, undefined);
  assert.equal(story.book.title?.items.find(item => item.id === 'ai_title_gallery')?.action, 'unsupported');
});

test('停用收藏页须一并移除标题接线，遗留的错误引用不影响指定剧情起播', () => {
  const project = structuredClone(source);
  project.ui.disabledPages = [...(project.ui.disabledPages ?? []), 'gallery'];
  const launch = () => compileGodotStory(project, { flowStart: 'launch' }, randomUUID());
  assert.ok(launch().diagnostics.some(issue => issue.code === 'preview.godot.startup' && issue.message.includes('页面已停用')));
  assert.deepEqual(compileGodotStory(project, { entryId: project.entryId }, randomUUID()).diagnostics, []);
  const controller = project.ui.components.find(item => item.id === 'studio_ui_main_owner')!.controller!;
  controller.routes = controller.routes.filter(route => route.targetId !== 'ai_title_gallery');
  const story = launch();
  assert.deepEqual(story.diagnostics, []);
  assert.equal(story.book.title?.gallery, undefined);
});

test('标题和启动可交换试玩存档，新游戏与直达剧情各自隔离，只有直达剧情跳过标题资源', () => {
  const launch = compileGodotStory(source, { flowStart: 'launch' }, randomUUID());
  const title = compileGodotStory(source, { flowStart: 'title' }, randomUUID());
  const direct = compileGodotStory(source, { entryId: source.entryId }, randomUUID());
  const save = (story: typeof launch) => godotQuickSave('profile', template, source.id, story.book, 'digest');
  assert.deepEqual(save(launch), save(title));
  const fresh = () => compileGodotStory(source, { flowStart: 'newGame' }, randomUUID());
  const preview = fresh();
  assert.deepEqual(preview.diagnostics, []);
  assert.deepEqual(preview.book.title, title.book.title);
  assert.equal(preview.book.startup?.entry, 'newGame');
  assert.deepEqual(save(preview), save(fresh()));
  assert.notEqual(save(preview).file, save(title).file);
  assert.notEqual(save(preview).file, save(direct).file);
  assert.ok(compileGodotStory(source, { entryId: source.entryId, flowStart: 'newGame' }, randomUUID()).diagnostics.some(issue => issue.message.includes('不能同时')));
  assert.notEqual(save(launch).file, save(direct).file);
  assert.equal(direct.book.title, undefined);
  assert.equal(direct.media.has('ai_ui_d3ac9d00d76cb035'), false);
  assert.equal(direct.media.has('ai_presentation_music_main'), false);
  assert.ok(compileGodotStory(source, { entryId: source.entryId, flowStart: 'launch' }, randomUUID()).diagnostics.some(issue => issue.message.includes('不能同时')));
});

test('缺少开始操作或自定义结束页没有退出操作时给出诊断，指定剧情不受影响', () => {
  const project = structuredClone(source);
  const routes = project.ui.components.find(item => item.id === 'studio_ui_main_owner')!.controller!.routes;
  const start = routes.findIndex(route => route.targetId === 'ai_title_start');
  assert.ok(start >= 0);
  routes.splice(start, 1);
  project.ui.disabledPages = [];
  project.ui.pages = { ...project.ui.pages, gameOver: { layout: 'custom' } };
  const issues = compileGodotStory(project, { flowStart: 'title' }, randomUUID()).diagnostics;
  assert.ok(issues.some(issue => issue.code === 'preview.godot.startup' && issue.message.includes('开始游戏')));
  assert.ok(issues.some(issue => issue.code === 'preview.godot.startup' && issue.message.includes('结束页')));
  assert.deepEqual(compileGodotStory(project, { entryId: source.entryId }, randomUUID()).diagnostics, []);
});
