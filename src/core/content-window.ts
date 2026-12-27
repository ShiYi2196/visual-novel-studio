import { Immer, enablePatches, type Patch } from 'immer';
import { z } from 'zod';
import { assetCategorySchema, projectSchema, type Project } from './model';
import { dataTableTemplates, removeContentSelection, uiPageContentKeyPrefix } from './content-browser';
import { graphResourceKey, projectGraphs } from './project-resources';
import { mutateProject } from './project-mutation';
import { resourceContentLocationSchema, resourceShareInspectionSchema, resourceShareOptionsSchema } from './resource-sharing-bridge';
import { editorPageExtension } from './editor-pages';

enablePatches();
const edits = new Immer({ autoFreeze: false });
const key = z.string().min(1).max(512);
const session = z.string().min(1).max(256);
const revision = z.number().int().nonnegative();
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const editableRoots = ['assets', 'contentBrowser', 'blueprints', 'timelinePresets', 'characters', 'variables', 'parameterSets', 'dataTables', 'scenes', 'effects', 'scriptText', 'ui', 'editorPages', 'gameRuntime'] as const;
type EditableRoot = typeof editableRoots[number];

const patchSchema = z.strictObject({
  op: z.enum(['add', 'remove', 'replace']),
  path: z.array(z.union([key.refine(value => !forbidden.has(value)), z.number().int().nonnegative()])).min(1).max(40),
  value: z.unknown().optional(),
}).refine(patch => editableRoots.includes(patch.path[0] as EditableRoot) && (patch.path[0] !== 'ui' || patch.path[1] === 'prefabs' || (
  patch.op === 'replace' && patch.path.length === 4 && patch.path[1] === 'customPages' && typeof patch.path[2] === 'number' && patch.path[3] === 'name'
)) && (patch.path[0] !== 'editorPages' || patch.op === 'replace' && patch.path.length === 3 && typeof patch.path[1] === 'number' && patch.path[2] === 'name')
  && (patch.path[0] !== 'gameRuntime' || patch.op === 'replace' && patch.path.length === 2 && patch.path[1] === 'name'), '此操作不能修改资源管理器以外的项目设置。');
const importOptions = z.strictObject({ mode: z.enum(['files', 'folder']).optional(), paths: z.array(z.string().min(1).max(32767)).min(1).max(4096).optional(), folderId: key.optional(), category: assetCategorySchema.optional() });

export const contentWindowOperationSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('edit'), label: z.string().min(1).max(120), patches: z.array(patchSchema).min(1).max(65536) }),
  z.strictObject({ kind: z.literal('remove'), keys: z.array(key).min(1).max(65536) }),
  z.strictObject({ kind: z.literal('open'), key, pageView: z.enum(['design', 'events', 'animation']).optional() }).refine(operation => !operation.pageView || operation.key.startsWith(uiPageContentKeyPrefix), '只有界面蓝图可选择打开模式。'),
  z.strictObject({ kind: z.literal('duplicateUiPage'), pageId: key }),
  z.strictObject({ kind: z.literal('renameUiPage'), pageId: key, name: z.string().trim().min(1).max(120) }),
  z.strictObject({ kind: z.literal('import'), options: importOptions.optional(), spine: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('create'), graphKind: z.enum(['function', 'macro', 'effect', 'timeline']), folderId: key.optional() }),
  z.strictObject({ kind: z.literal('createDataTable'), template: z.enum(dataTableTemplates), folderId: key.optional() }),
  z.strictObject({ kind: z.literal('reveal'), assetId: key }),
  z.strictObject({ kind: z.literal('locateContent'), key, reveal: z.boolean() }),
  z.strictObject({ kind: z.literal('exportResources'), keys: z.array(key).min(1).max(65536), includeAssets: z.boolean() }),
  z.strictObject({ kind: z.literal('inspectResourceShare') }),
  z.strictObject({ kind: z.literal('importResourceShare'), ticket: z.string().uuid(), options: resourceShareOptionsSchema }),
  z.strictObject({ kind: z.literal('copyOfficialResource'), key, destinationFolderId: key.optional() }),
  z.strictObject({ kind: z.literal('extension'), packageId: key.optional() }),
  z.strictObject({ kind: z.literal('dock') }),
  z.strictObject({ kind: z.literal('undo') }),
  z.strictObject({ kind: z.literal('redo') }),
]);
export type ContentWindowOperation = z.infer<typeof contentWindowOperationSchema>;
export const contentWindowRequestSchema = z.strictObject({ session, revision, operation: contentWindowOperationSchema });
export type ContentWindowRequest = z.infer<typeof contentWindowRequestSchema>;
export interface ContentWindowContext { session: string; revision: number; project: Project; assetScope: string; busy: boolean }
export const contentWindowResultSchema = z.strictObject({ ok: z.boolean(), message: z.string().max(6000).optional(), location: resourceContentLocationSchema.nullable().optional(), inspection: resourceShareInspectionSchema.nullable().optional(), file: z.string().max(32768).nullable().optional() });
export type ContentWindowResult = z.infer<typeof contentWindowResultSchema>;

export function assertContentWindowRevision(context: Pick<ContentWindowContext, 'session' | 'revision'>, request: Pick<ContentWindowRequest, 'session' | 'revision'>) {
  if (context.session !== request.session || context.revision !== request.revision) throw new Error('作品已切换或内容已更新。请在最新资源列表上重试。');
}

export function prepareContentWindowEdit(project: Project, edit: (draft: Project) => void) {
  const [next, patches] = edits.produceWithPatches(project, draft => { edit(draft); });
  return { next, patches };
}

export function deletedContentWindowKeys(before: Project, after: Project) {
  const removed: string[] = [];
  const compare = <Item extends { id: string }>(prior: Item[] | undefined, next: Item[] | undefined, identify: (item: Item) => string) => {
    if (!prior?.length || prior === next) return;
    const remaining = new Set(next?.map(identify));
    for (const item of prior) { const key = identify(item); if (!remaining.has(key)) removed.push(key); }
  };
  compare(before.assets, after.assets, item => 'asset:' + item.id);
  compare(before.ui.prefabs, after.ui.prefabs, item => 'prefab:' + item.id);
  compare(before.characters, after.characters, item => 'character:' + item.id);
  compare(before.variables, after.variables, item => 'variable:' + item.id);
  compare(before.parameterSets, after.parameterSets, item => 'parameterSet:' + item.id);
  compare(before.dataTables, after.dataTables, item => 'dataTable:' + item.id);
  compare(before.editorPages, after.editorPages, item => 'editorPage:' + item.id);
  compare(before.scenes, after.scenes, item => 'scene:' + item.id);
  compare(before.contentBrowser?.folders, after.contentBrowser?.folders, item => 'folder:' + item.id);
  if (before.blueprints !== after.blueprints || before.timelinePresets !== after.timelinePresets) compare(projectGraphs(before), projectGraphs(after), graphResourceKey);
  return removed;
}

export function checkedContentWindowRemoval(project: Project, working: Project, keys: string[]) {
  if (working !== project) mutateProject(working, draft => { removeContentSelection(draft, keys); });
  return (draft: Project) => { removeContentSelection(draft, keys); };
}

export function checkedContentWindowEdit(project: Project, patches: Patch[]) {
  const checked = z.array(patchSchema).min(1).max(65536).parse(patches);
  for (const patch of checked) if (patch.path[0] === 'editorPages') {
    const page = project.editorPages?.[Number(patch.path[1])];
    if (!page || editorPageExtension(project, page.id)) throw new Error('此编辑页不可重命名。');
  }
  const next = edits.applyPatches(project, checked);
  const roots = [...new Set(checked.map(patch => patch.path[0] as EditableRoot))];
  const uiFields = new Set(checked.filter(patch => patch.path[0] === 'ui').map(patch => patch.path[1] as 'prefabs' | 'customPages'));
  for (const field of roots) {
    if (field === 'ui') continue;
    const result = projectSchema.shape[field].safeParse(next[field]);
    if (!result.success) throw new Error('资源修改含有不兼容的数据，作品未更改。');
  }
  for (const field of uiFields) if (!projectSchema.shape.ui.shape[field].safeParse(next.ui[field]).success) throw new Error('资源修改含有不兼容的数据，作品未更改。');
  if (deletedContentWindowKeys(project, next).length) throw new Error('删除或替换资源身份必须通过删除确认，作品未更改。');
  return (draft: Project) => { for (const field of roots) {
    if (field === 'ui') {
      if (uiFields.has('prefabs')) draft.ui.prefabs = next.ui.prefabs;
      if (uiFields.has('customPages')) draft.ui.customPages = next.ui.customPages;
    }
    else Object.assign(draft, { [field]: next[field] });
  } };
}

export function isContentWindowShortcut(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'code' | 'key' | 'isComposing'>) {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.code === 'Space' || !event.isComposing && event.key === ' ');
}
