import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createProject, projectSchema, type UiComponent } from '../../src/core/model';
import { addUiRepeatContent } from '../../src/core/ui-repeat-authoring';

export const listQa = {
  title: '控制器系统列表验收', first: '此处保存在第二页。', second: '这里打开菜单读取上一句。',
  firstId: 'qa_lists_line_first', secondId: 'qa_lists_line_second',
  open: 'qa_lists_start', save: 'qa_lists_open_save', load: 'qa_lists_open_load', gallery: 'qa_lists_open_gallery',
  openPreviewSave: 'qa_lists_preview_save', openPreviewLoad: 'qa_lists_preview_load',
  galleryRow: 'qa_lists_gallery_row', saveRow: 'qa_lists_save_row', loadRow: 'qa_lists_load_row',
  galleryBack: 'qa_lists_gallery_back', saveBack: 'qa_lists_save_back', loadBack: 'qa_lists_load_back',
  lockedAsset: 'qa_lists_secret', cover: 'qa_lists_cover', secondAsset: 'qa_lists_second', placeholder: 'qa_lists_placeholder',
  lockedTitle: '秘密回忆・不应显示', publicTitle: '河港晨光', secondTitle: '灯船归航',
  pixels: { secret: [254, 0, 191], cover: [10, 198, 81], second: [7, 184, 246], placeholder: [243, 169, 17] },
} as const;

export async function createUiControllerListsFixture(directory: string) {
  const ids = listQa, project = createProject(ids.title);
  project.id = 'qa_controller_system_lists';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.ui.pages = { main: { layout: 'custom' }, say: { showQuickMenu: false } };
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines = [{ id: ids.firstId, text: ids.first, actions: [] }, { id: ids.secondId, text: ids.second, actions: [] }];
  project.variables.push({ id: 'first_public', type: 'boolean', name: '第一组公开', initial: true, persistent: false },
    { id: 'locked_exclusive', type: 'boolean', name: '解锁秘密插图', initial: false, persistent: false });
  const enabled = (variableId: string) => ({ kind: 'compare' as const, variableId, operator: 'eq' as const, value: true });

  await fs.mkdir(path.join(directory, 'assets'), { recursive: true });
  for (const [id, color] of [[ids.lockedAsset, ids.pixels.secret], [ids.cover, ids.pixels.cover], [ids.secondAsset, ids.pixels.second], [ids.placeholder, ids.pixels.placeholder]] as const) {
    const png = new PNG({ width: 192, height: 96 });
    for (let offset = 0; offset < png.data.length; offset += 4) png.data.set([...color, 255], offset);
    const relative = `assets/${id}.png`;
    await fs.writeFile(path.join(directory, relative), PNG.sync.write(png));
    project.assets.push({ id, name: id, kind: 'image', category: 'scene', path: relative, width: png.width, height: png.height });
  }
  const button = (id: string, page: UiComponent['page'], text: string, xpos: number, action?: UiComponent['action'], saveMode?: UiComponent['saveMode']): UiComponent => ({
    id, page, kind: 'button', text, x: xpos, y: .04, width: .2, height: .085, action, saveMode,
    style: { fontSize: 22, background: '#283e54', hoverBackground: '#407297', disabledBackground: '#393d49' },
  });
  project.ui.components.push(button(ids.open, 'main', '开始记录', .05, 'start'), button(ids.gallery, 'main', '打开画廊记录', .29, 'gallery'),
    button(ids.openPreviewSave, 'main', '预览存档界面', .52, 'save'), button(ids.openPreviewLoad, 'main', '打开读档记录', .75, 'load'),
    button(ids.save, 'say', '打开存档记录', .51, 'save'), button(ids.load, 'say', '打开读档记录', .75, 'load'),
    button(ids.galleryBack, 'gallery', '关闭画廊记录', .75, 'return'),
    button(ids.saveBack, 'save', '关闭存档记录', .75, 'return', 'save'), button(ids.loadBack, 'save', '关闭读档记录', .75, 'return', 'load'));
  const row = (id: string, page: 'save' | 'gallery', source: 'saveSlots' | 'galleryEntries', saveMode?: 'save' | 'load') => {
    const area: UiComponent = { id: id + '_area', page, kind: 'panel', text: '', saveMode, x: .12, y: .19, width: .72, height: .64, style: { background: '#19202c' } };
    const repeated: UiComponent = { id, page, kind: 'panel', text: '', parentId: area.id, childLayer: 'foreground', saveMode,
      x: 0, y: 0, width: 1, height: .25, repeat: { source, pageSize: 2, gap: 10 } };
    project.ui.components.push(area, repeated);
    const [image, action, status] = addUiRepeatContent(project, id).map(part => project.ui.components.find(component => component.id === part)!);
    const backdrop = project.ui.components.find(part => part.objectId === action.objectId && part.kind === 'panel')!;
    const title = project.ui.components.find(part => part.objectId === action.objectId && part.kind === 'text')!;
    backdrop.style = { ...backdrop.style, background: '#304e62', hoverBackground: '#42728d', disabledBackground: '#444454' };
    title.style = { ...title.style, fontSize: 21 };
    status.style = { fontSize: 19, textColor: '#f7f3e2' };
    return { repeated, image, action };
  };
  const saving = row(ids.saveRow, 'save', 'saveSlots', 'save'), loading = row(ids.loadRow, 'save', 'saveSlots', 'load');
  const gallery = row(ids.galleryRow, 'gallery', 'galleryEntries');
  gallery.repeated.list = { lockedAssetId: ids.placeholder, galleryFit: 'contain', galleryGroups: [
    { id: 'qa_mixed', name: ids.publicTitle, thumbnailAssetId: ids.lockedAsset, assetIds: [ids.lockedAsset, ids.cover], variantUnlockWhen: { [ids.lockedAsset]: enabled('locked_exclusive'), [ids.cover]: enabled('first_public') } },
    { id: 'qa_private', name: ids.lockedTitle, thumbnailAssetId: ids.lockedAsset, assetIds: [ids.lockedAsset], unlockWhen: enabled('locked_exclusive') },
    { id: 'qa_gallery_page_two', name: ids.secondTitle, assetIds: [ids.secondAsset], unlockWhen: enabled('first_public') },
  ] };
  return { project: projectSchema.parse(project), parts: { save: saving.action.id, load: loading.action.id, gallery: gallery.action.id, galleryImage: gallery.image.id } };
}
