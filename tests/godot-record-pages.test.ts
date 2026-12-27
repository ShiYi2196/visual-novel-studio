import assert from 'node:assert/strict';
import test from 'node:test';
import { gameDataStack } from '../src/core/game-data';
import { galleryLayout } from '../src/core/gallery-layout';
import { saveSlotLayout } from '../src/core/ui-collection-layout';
import type { Diagnostic, GameListKey, Project, UiComponent } from '../src/core/model';
import { prepareGodotRecordPage, prepareGodotRecordPages } from '../src/runtime/godot-record-page';
import { systemPresenterFixture } from './fixtures/system-presenter-hosts';
import { recordPagesProject } from './fixtures/godot-record-pages';
import { compileGodotStory } from '../src/runtime/godot-story';
import { recordPageDeleteProject } from '../scripts/lib/godot-record-page-fixture';

function recordProject(source: GameListKey): Project {
  const project = systemPresenterFixture();
  const role = source === 'history' ? 'history' : source === 'saveSlots' ? 'save' : 'gallery';
  const page = project.ui.customPages.find(item => item.id === `present_${role}`)!;
  page.components = page.components.filter(item => !['historyList', 'saveSlots', 'galleryGrid'].includes(item.kind));
  const root = page.components.find(item => item.objectRoot)!;
  const area: UiComponent = { id: `${source}_area`, kind: 'panel', page: 'custom', parentId: root.id,
    text: '', x: .12, y: .25, width: .76, height: .55 };
  const row: UiComponent = { id: `${source}_row`, kind: 'panel', page: 'custom', parentId: area.id,
    text: '', x: 0, y: 0, width: 1, height: .22, repeat: { source, scrollbar: true, ...(source === 'saveSlots' ? { pageSize: 2 } : {}) } };
  const parameter = source === 'history' ? 'historyDialogue' : source === 'saveSlots' ? 'saveSlotLabel' : 'galleryTitle';
  page.components.push(area, row, { id: `${source}_text`, kind: 'text', page: 'custom', parentId: row.id,
    text: '记录', x: .02, y: .05, width: .96, height: .9,
    propertyControls: { text: { mode: 'follow', stack: gameDataStack(parameter) } } });
  if (source !== 'history') {
    if (source === 'galleryEntries') {
      project.assets.push({ id: 'gallery_image', name: '海岸', kind: 'image', path: 'gallery.png' });
      row.list = { galleryGroups: [{ id: 'harbor', name: '海岸', assetIds: ['gallery_image'] }] };
      page.components.push({ id: 'gallery_thumbnail', kind: 'image', page: 'custom', parentId: row.id,
        text: '', x: .02, y: .05, width: .3, height: .9, recordImage: 'thumbnail' });
    }
    page.components.push({ id: `${source}_button`, kind: 'button', page: 'custom', parentId: row.id,
      text: '打开', x: .7, y: .05, width: .28, height: .9, recordAction: 'activate' });
  }
  return project;
}

function compile(project: Project, source: GameListKey, mode?: 'save' | 'load') {
  const media: string[] = [], warnings: Diagnostic[] = [];
  const page = prepareGodotRecordPage(project, source, {}, id => media.push(id), warnings, mode);
  return { page, media, warnings };
}

test('Godot 把回顾重复面板编译成可增长的记录行，不强制添加操作按钮', () => {
  const result = compile(recordProject('history'), 'history');
  assert.deepEqual(result.warnings, []);
  assert.equal(result.page?.source, 'history');
  assert.equal(result.page?.row.growing, 'history_text');
  assert.deepEqual(result.page?.row.growth, ['history_text']);
  assert.equal(result.page?.row.buttonId, undefined);
  assert.equal(result.page?.scrollbar, true);
  assert.deepEqual(result.media, []);
});

test('Godot 分别编译存档保存和读取面板，保留真实槽位操作', () => {
  const project = recordProject('saveSlots');
  project.ui.customPages.find(page => page.id === 'present_save')!.components.find(item => item.id === 'saveSlots_row')!.list = { pageCount: 3 };
  const save = compile(project, 'saveSlots', 'save'), load = compile(project, 'saveSlots', 'load');
  assert.deepEqual(save.warnings, []);
  assert.deepEqual(load.warnings, []);
  assert.equal(save.page?.mode, 'save');
  assert.equal(load.page?.mode, 'load');
  assert.equal(save.page?.slotPageCount, 3);
  assert.equal(save.page?.row.buttonId, 'saveSlots_button');
  assert.equal(load.page?.row.buttonId, 'saveSlots_button');
  assert.equal(save.page?.pageId, load.page?.pageId);
});

test('Godot 编译收藏缩略图和分页配置', () => {
  const project = recordProject('galleryEntries');
  project.ui.customPages.find(page => page.id === 'present_gallery')!.components.find(item => item.id === 'galleryEntries_row')!.repeat = { source: 'galleryEntries', pageSize: 1 };
  const result = compile(project, 'galleryEntries');
  assert.deepEqual(result.warnings, []);
  assert.equal(result.page?.pageSize, 1);
  assert.equal(result.page?.row.buttonId, 'galleryEntries_button');
  assert.ok(result.page?.row.layers.some(layer => layer.thumbnail));
  assert.deepEqual(result.media, []);
});

test('一键生成的三种重复行按用途装入试玩，作品保持原样', () => {
  const project = recordPagesProject(), original = structuredClone(project);
  const result = compileGodotStory(project, { flowStart: 'title' }, 'records');
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.warnings, []);
  const pages = result.book.recordPages!;
  assert.ok(result.book.flowchart);
  assert.equal(result.book.title?.gallery?.length, 3);
  assert.ok(pages.history?.row.growing);
  assert.equal(pages.save?.pageSize, 1);
  assert.equal(pages.save?.slotPageCount, 4);
  assert.equal(pages.load?.pageSize, 2);
  assert.equal(pages.load?.slotPageCount, 1);
  for (const page of [pages.save, pages.load, pages.gallery]) {
    assert.ok(page);
    assert.ok(page.row.layers.some(layer => layer.thumbnail));
    assert.equal(page.row.layers.filter(layer => layer.button?.action === 'recordRow').length, 1);
  }
  assert.deepEqual(project, original);
});

test('误删本行操作时只回退当前列表并标记控件位置', () => {
  const project = recordPagesProject();
  const row = project.ui.components.find(item => item.repeat?.source === 'saveSlots' && item.saveMode === 'load')!;
  for (const item of project.ui.components.filter(item => item.page === 'save')) delete item.recordAction;
  const result = compile(project, 'saveSlots', 'load');
  assert.equal(result.page, undefined);
  assert.ok(result.warnings.some(issue => issue.ui?.componentId === row.id && issue.message.includes('默认界面')));
  assert.ok(compile(project, 'history').page);
});

function collectionProject(role: 'save' | 'history' | 'gallery') {
  const project = systemPresenterFixture();
  const page = project.ui.customPages.find(item => item.id === 'present_' + role)!;
  const control = page.components.find(item => ['saveSlots', 'historyList', 'galleryGrid'].includes(item.kind))!;
  const back: UiComponent = { id: 'records_back', page: 'custom', kind: 'button', text: '返回', action: 'return',
    x: .86, y: .84, width: .11, height: .07 };
  page.components.push(back);
  return { project, page, control, back };
}

test('存档控件默认显示删除，独立按钮在缩略图下方，标题和按钮不重叠', () => {
  const { project, control } = collectionProject('save');
  const design = saveSlotLayout(project, control);
  const original = structuredClone(project);
  for (const mode of ['save', 'load'] as const) {
    const { page, warnings } = compile(project, 'saveSlots', mode);
    assert.ok(page);
    const grid = page.row.collection;
    assert.ok(grid && 'cells' in grid && grid.showDelete && grid.deleteButton && grid.deleteConfirmation);
    assert.equal(grid.deleteConfirmation.definition.pageId, 'present_messagebox');
    assert.equal(grid.deleteButton.button.action, 'recordDelete');
    assert.equal(grid.deleteButton.text, '删除');
    const { frame } = grid.deleteButton;
    assert.equal(frame.width, 60);
    assert.equal(frame.height, design.captionHeight);
    assert.equal(frame.matrix[4] + frame.width, design.cellWidth);
    assert.equal(frame.matrix[5], design.bodyHeight);
    assert.equal(page.row.layers.find(layer => layer.id.endsWith('/footer'))?.frame.width, frame.matrix[4]);
    assert.equal(page.row.layers.find(layer => layer.button?.action === 'recordRow')?.frame.height, frame.matrix[5]);
    assert.ok(!warnings.some(issue => issue.message.includes('删除')));
  }
  assert.deepEqual(project, original);
});

test('删除可与自定义说明、隐藏标签及窄格并用，关闭后移除操作和确认依赖', () => {
  const { project, control } = collectionProject('save');
  control.list = { columns: 3, rows: 1, itemWidth: 48, fixedAutoSlot: true, showDelete: true, showLabels: false,
    caption: { x: .1, y: .6, width: .8, height: .25 } };
  const dialog = project.ui.customPages.find(page => page.id === 'present_route')!;
  dialog.components.push({ id: 'delete_icon', page: 'custom', kind: 'image', text: '', assetId: 'bin', x: .1, y: .1, width: .1, height: .1 });
  project.assets.push({ id: 'bin', kind: 'image', name: '删除图标', path: 'bin.png' });
  project.ui.confirmation = { cancelOnBackdrop: true, routes: { deleteSave: { pageId: dialog.id, message: '永久删除这份存档？' } } };
  const shown = compile(project, 'saveSlots', 'load');
  assert.ok(shown.page);
  const grid = shown.page.row.collection;
  assert.ok(grid && 'cells' in grid && grid.deleteButton && grid.deleteConfirmation);
  assert.deepEqual(shown.warnings, []);
  assert.equal(grid.deleteButton.frame.width, 48);
  assert.equal(grid.deleteButton.frame.matrix[4], 0);
  assert.equal(grid.deleteConfirmation.message, '永久删除这份存档？');
  assert.equal(grid.deleteConfirmation.definition.pageId, dialog.id);
  assert.equal(grid.deleteConfirmation.definition.backdrop, true);
  assert.ok(shown.media.includes('bin'));
  assert.ok(!shown.page.row.layers.some(layer => layer.id.endsWith('/footer')));
  control.list.showDelete = false;
  const hidden = compile(project, 'saveSlots', 'load');
  const disabled = hidden.page?.row.collection;
  assert.ok(disabled && 'cells' in disabled);
  assert.equal(disabled.showDelete, false);
  assert.equal(disabled.deleteButton, undefined);
  assert.equal(disabled.deleteConfirmation, undefined);
  assert.ok(!hidden.media.includes('bin'));
  assert.deepEqual(hidden.warnings, []);
});

test('删除绑定本次系统实参和指定结果，其余结果都取消，未满足条件时仍需确认', () => {
  const project = recordPageDeleteProject(true);
  const original = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, { flowStart: 'title' }, 'delete-slots');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  for (const page of [book.recordPages?.save, book.recordPages?.load]) {
    const grid = page?.row.collection;
    assert.ok(grid && 'cells' in grid && grid.showDelete && grid.deleteConfirmation);
    const prompt = grid.deleteConfirmation;
    assert.equal(prompt.definition.pageId, project.ui.confirmation?.routes?.deleteSave?.pageId);
    assert.equal(prompt.messageInputId, 'prompt');
    assert.deepEqual(prompt.definition.messageLayers, prompt.definition.labels.filter(label => label.input === 'prompt').map(label => label.id));
    assert.deepEqual(prompt.definition.resultActions, { 'dialogResult:one': 'cancel', 'dialogResult:two': 'confirm', 'dialogResult:cancel': 'cancel' });
    assert.equal(prompt.definition.acceptButtonAction, 'dialogResult:two');
    assert.equal(prompt.definition.cancelButtonAction, 'dialogResult:cancel');
    assert.deepEqual(prompt.sources.prompt.base, project.ui.confirmation?.routes?.deleteSave?.inputs?.prompt.base);
    assert.ok(prompt.when && prompt.fallback);
    assert.deepEqual(prompt.when.base, { kind: 'variable', variableId: 'details' });
    assert.equal(prompt.fallback.definition.pageId, 'ui:messageBox');
  }
  assert.deepEqual(project, original);
});

test('保存和读取控件独立决定能否删除，不向重复行注入网格操作', () => {
  const { project, page, control } = collectionProject('save');
  control.saveMode = 'save';
  control.list = { rows: 1, columns: 3, fixedAutoSlot: true, showDelete: false };
  page.components.push({ ...control, id: 'load_slots', saveMode: 'load', list: { ...control.list, showDelete: true } });
  const saving = compile(project, 'saveSlots', 'save');
  const loading = compile(project, 'saveSlots', 'load');
  assert.deepEqual([...saving.warnings, ...loading.warnings], []);
  const saveGrid = saving.page?.row.collection;
  const loadGrid = loading.page?.row.collection;
  assert.ok(saveGrid && 'cells' in saveGrid && !saveGrid.showDelete && !saveGrid.deleteConfirmation);
  assert.ok(loadGrid && 'cells' in loadGrid && loadGrid.showDelete && loadGrid.deleteConfirmation);
  assert.equal(loadGrid.deleteButton?.id, 'load_slots/delete');
  const repeat = compile(recordProject('saveSlots'), 'saveSlots', 'save');
  assert.ok(repeat.page);
  assert.equal(repeat.page.row.collection, undefined);
});

test('删除确认必须有提示输入和可用的取消按钮，不得退成直接删除', () => {
  for (const missing of ['message', 'cancel']) {
    const project = recordPageDeleteProject(true);
    const pageId = project.ui.confirmation!.routes!.deleteSave!.pageId!;
    if (missing === 'message') delete project.ui.pageInterfaces![pageId].confirmationAdapter!.messageInputId;
    else {
      const page = project.ui.customPages.find(item => item.id === pageId)!;
      const buttons = page.components.filter(part => part.kind === 'button');
      assert.equal(buttons.length, 3);
      buttons[2].disabled = true;
    }
    const result = compile(project, 'saveSlots', 'save');
    const grid = result.page?.row.collection;
    assert.ok(grid && 'cells' in grid && !grid.showDelete && !grid.deleteButton && !grid.deleteConfirmation);
    assert.ok(result.warnings.some(issue => issue.message.includes('无法确认删除存档')));
  }
});

test('关闭系统询问仍要求默认确认，错误路由只停用删除', () => {
  const { project } = collectionProject('save');
  project.ui.confirmation = { routes: { deleteSave: { enabled: false, pageId: 'missing' } } };
  const grid = compile(project, 'saveSlots', 'save').page?.row.collection;
  assert.ok(grid && 'cells' in grid && grid.deleteConfirmation);
  assert.equal(grid.deleteConfirmation.definition.pageId, 'present_messagebox');
  for (const route of [{ pageId: 'missing' }, { pageId: 'present_route', acceptActionId: 'cancel' }]) {
    project.ui.confirmation = { routes: { deleteSave: route } };
    const { page, warnings } = compile(project, 'saveSlots', 'load');
    assert.ok(page);
    const blocked = page.row.collection;
    assert.ok(blocked && 'cells' in blocked && !blocked.showDelete && !blocked.deleteButton);
    assert.ok(page.row.layers.some(layer => layer.button?.action === 'recordRow'));
    assert.ok(warnings.some(issue => issue.message.includes('无法确认删除存档')));
  }
});

test('专用存档控件按保存和读取模式装入真实标题、返回、槽位皮肤和手动页容量', () => {
  const { project, page, control, back } = collectionProject('save');
  for (const mode of ['save', 'load'] as const) {
    page.components.unshift({ id: 'title_' + mode, page: 'custom', kind: 'image', text: '', saveMode: mode,
      assetId: mode + '_image', x: 0, y: 0, width: .2, height: .15 });
  }
  control.skin = { idle: 'paper', hover: 'lit' };
  control.list = { columns: 5, rows: 1, fixedAutoSlot: true, pageCount: 11, gapX: 0, gapY: 0, navigation: 'bottom',
    itemWidth: 164, itemHeight: 290, showDelete: false, captionMode: 'story', emptyAssetId: 'empty',
    thumbnail: { x: .2, y: .1, width: .6, height: .25 }, thumbnailFit: 'cover',
    thumbnailFrame: { x: .1, y: 0, width: .8, height: .4, assetId: 'border' },
    caption: { x: .1, y: .45, width: .8, height: .3 }, textStyles: { caption: { fontSize: 21, textColor: '#fedcba' } },
    slotAction: { x: .3, y: .8, width: .6, height: .15 }, slotSaveSkin: { idle: 'write' }, slotActionSkin: { idle: 'read' },
    number: { x: .02, y: .03, width: .2, height: .1 }, numberSkin: { idle: 'number' }, autoSlotSkin: { idle: 'auto' },
    pageSkin: { idle: 'page', selected: 'current' }, hoverOverlayId: 'overlay' };
  const original = structuredClone(project);
  const design = saveSlotLayout(project, control);
  for (const mode of ['save', 'load'] as const) {
    const result = compile(project, 'saveSlots', mode);
    const definition = result.page;
    assert.ok(definition);
    const collection = definition.row.collection;
    assert.ok(collection && 'cells' in collection);
    assert.equal(definition.pageSize, 4);
    assert.equal(definition.slotPageCount, 11);
    assert.equal(definition.fixedAutoSlot, true);
    assert.equal(collection.cells.length, 5);
    assert.equal(collection.cells[0].x, design.gridLeft);
    assert.equal(collection.cells[4].x, design.gridLeft + 4 * design.cellWidth);
    assert.deepEqual(collection.navigation.rect, design.navigation);
    assert.equal(collection.navigation.skin?.selected, 'current');
    assert.equal(definition.before.find(layer => layer.kind === 'image')?.assetId, mode + '_image');
    assert.equal(definition.after.find(layer => layer.id === back.id)?.button?.action, 'return');
    assert.equal(definition.row.layers.find(layer => layer.thumbnail)?.style.imageFit, 'cover');
    assert.equal(definition.row.layers.find(layer => layer.id.endsWith('/caption'))?.style.fontSize, 21);
    assert.equal(definition.row.layers.find(layer => layer.id.endsWith('/action'))?.states?.idle, mode === 'save' ? 'write' : 'read');
    for (const asset of ['paper', 'lit', 'auto', 'border', 'number', 'empty', 'overlay', 'current']) assert.ok(result.media.includes(asset));
  }
  const warnings: Diagnostic[] = [];
  prepareGodotRecordPages(project, {}, () => {}, warnings, false);
  const automatic = warnings.filter(issue => issue.ui?.componentId === control.id && issue.message.includes('固定自动档'));
  assert.equal(automatic.length, 0);
  assert.deepEqual(project, original);
});

test('专用回顾控件保留分栏、外置滚动条、字体和语音按钮依赖', () => {
  const { project, control } = collectionProject('history');
  project.assets.push({ id: 'body_font', kind: 'font', name: '正文', path: 'body.ttf' });
  project.assets.push({ id: 'voice', kind: 'audio', name: '对白', path: 'voice.ogg' });
  control.list = { historyLayout: 'columns', historyNameWidth: 165, historyRowHeight: 49, historyPaddingY: 15,
    gapX: 22, gapY: 35, historyBold: true, historyLetterSpacing: 2, textStyles: { historyText: { fontAssetId: 'body_font' } },
    historyScrollbar: { rect: { x: 1.05, y: -.01, width: .02, height: .72 }, trackId: 'track', thumb: { idle: 'thumb' } },
    voiceReplaySkin: { idle: 'play', pressed: 'playing' }, voiceFavoriteSkin: { idle: 'favorite' } };
  assert.deepEqual(compile(project, 'history').warnings, []);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].voiceId = 'voice';
  const { page, warnings, media } = compile(project, 'history');
  const history = page?.row.collection;
  assert.ok(history && 'rail' in history && history.rail);
  assert.equal(history.columns, true);
  assert.equal(history.nameWidth, 165);
  assert.equal(history.dialogue.fontAssetId, 'body_font');
  assert.ok(history.rail.rect.x > page!.list.frame.width && history.rail.rect.width > 1);
  assert.equal(page?.row.gap, 35);
  assert.equal(page?.startsAtEnd, true);
  for (const asset of ['track', 'thumb', 'body_font', 'play', 'playing']) assert.ok(media.includes(asset));
  assert.ok(media.includes('favorite'));
  assert.deepEqual(warnings, []);
});

test('画廊网格复用错列布局并保留锁图、分页与详情配置，分组内容由解锁数据提供', () => {
  const { project, control } = collectionProject('gallery');
  control.list = { layout: 'staggered', staggerX: 80, columns: 4, rows: 2, gapX: 14, gapY: 20,
    galleryGroups: [{ id: 'hidden_group', name: '隐藏图组', assetIds: ['hidden_variant'] }],
    lockedRect: { x: .1, y: 0, width: .8, height: 1 }, lockedAssetId: 'lock', thumbnailFit: 'cover',
    thumbnailBrightness: { idle: .75, hover: 1 }, galleryFit: 'contain', galleryShowControls: false, galleryEndAction: 'loop',
    galleryPageButtonLimit: 3, pageButtonWidth: 70, pageGap: 0, pageSkin: { selected: 'current' } };
  const { page, warnings, media } = compile(project, 'galleryEntries');
  assert.ok(page);
  assert.deepEqual(warnings, []);
  const grid = page.row.collection;
  assert.ok(grid && 'cells' in grid);
  const geometry = galleryLayout(project, control, page.list.frame);
  assert.equal(grid.cells[4].x, geometry.cells[4].x * page.list.frame.width);
  assert.equal(grid.navigation.limit, 3);
  assert.equal(grid.navigation.gap, 0);
  assert.equal(page.pageSize, 8);
  assert.equal(page.galleryEndAction, 'loop');
  assert.equal(page.galleryShowControls, false);
  assert.equal(page.row.layers.find(layer => layer.thumbnail)?.brightness?.idle, .75);
  assert.ok(media.includes('lock') && media.includes('current'));
  assert.ok(!JSON.stringify(page).includes('hidden_variant'));
});

test('自定义列表失效会标记页面和控件，缺返回键时保留可用网格', () => {
  const { project, page, control, back } = collectionProject('save');
  page.components = page.components.filter(item => item !== back);
  const result = compile(project, 'saveSlots', 'save');
  assert.ok(result.page);
  assert.ok(result.warnings.some(issue => issue.ui?.componentId === control.id && issue.message.includes('安全返回')));
  control.list = { columns: 5, rows: 5 };
  const overflow = compile(project, 'saveSlots', 'load');
  assert.equal(overflow.page, undefined);
  assert.deepEqual(overflow.media, []);
  assert.ok(overflow.warnings.some(issue => issue.ui?.customPageId === page.id && issue.ui.componentId === control.id && issue.message.includes('24')));
  page.components = page.components.filter(item => item !== control);
  assert.ok(compile(project, 'saveSlots', 'save').warnings.some(issue => issue.ui?.customPageId === page.id && issue.message.includes('缺少')));
});
