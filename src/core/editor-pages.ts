import { editorPageLimit, editorPageSchema, type EditorPage } from './editor-page-schema';
import type { Project } from './model';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { projectIdentities, referenceScopes } from './project-references';

export type { EditorPage } from './editor-page-schema';

export function availableEditorPages(project: Project): readonly EditorPage[] {
  return project.editorPages ?? [];
}

export function editorPagePresets(project: Project, pageId: string): NonNullable<Project['gamePresets']> {
  const page = project.editorPages?.find(item => item.id === pageId);
  if (!page) return [];
  const presets = new Map(project.gamePresets?.map(preset => [preset.id, preset]));
  const ids = new Set([...page.presetIds, ...(project.gamePresets ?? []).filter(preset => preset.editorPageId === pageId).map(preset => preset.id)]);
  return [...ids].flatMap(id => {
    const preset = presets.get(id);
    return preset ? [preset] : [];
  });
}

export function findEditorPageForPreset(project: Project, presetId: string): EditorPage | undefined {
  const pageId = project.gamePresets?.find(preset => preset.id === presetId)?.editorPageId;
  return project.editorPages?.find(page => page.id === pageId) ?? project.editorPages?.find(page => page.presetIds.includes(presetId));
}

export function editorPageProblem(project: Pick<Project, 'gamePresets'>, page: EditorPage): string | undefined {
  const checked = editorPageSchema.safeParse(page);
  if (!checked.success) return `编辑页配置无效：${checked.error.issues[0].message}`;
  const missing = page.presetIds.find(id => !project.gamePresets?.some(preset => preset.id === id));
  if (missing) return `编辑页引用的玩法预设“${missing}”不存在。`;
}

export function editorPageExtension(project: Project, pageId: string) {
  return project.extensions?.installed.find(record => record.resources.some(resource => resource.kind === 'editorPage' && resource.projectId === pageId));
}

function checkEditorPageEditable(project: Project, pageId: string) {
  if (editorPageExtension(project, pageId)) {
    throw new Error('这是扩展提供的编辑页，请先在扩展管理中解除关联。');
  }
}

export function saveEditorPage(project: Project, next: EditorPage): void {
  const page = editorPageSchema.parse(next), pages = project.editorPages ?? [];
  checkEditorPageEditable(project, page.id);
  const previous = pages.find(item => item.id === page.id);
  if (!previous && pages.length >= editorPageLimit) throw new Error('编辑页数量已达上限。');
  if (!previous && [...projectIdentities(project)].some(([kind, ids]) => referenceScopes[kind] === 'project' && ids.has(page.id))) {
    throw new Error('编辑页标识与已有资源重复。');
  }
  const problem = editorPageProblem(project, page);
  if (problem) throw new Error(problem);
  project.editorPages = previous ? pages.map(item => item.id === page.id ? page : item) : [...pages, page];
  requireProjectFormat(project, pageAndBindingFormat(project));
}

export function renameEditorPage(project: Project, pageId: string, name: string): void {
  const page = project.editorPages?.find(item => item.id === pageId);
  if (!page) return;
  checkEditorPageEditable(project, pageId);
  page.name = editorPageSchema.shape.name.parse(name);
}

export function removeEditorPage(project: Project, pageId: string): void {
  checkEditorPageEditable(project, pageId);
  const use = project.gamePresets?.find(preset => preset.editorPageId === pageId);
  if (use) throw new Error(`编辑页仍被玩法预设“${use.name}”使用，请先解除归属。`);
  const kept = project.editorPages?.filter(item => item.id !== pageId);
  if (kept?.length) project.editorPages = kept;
  else delete project.editorPages;
  if (project.contentBrowser) {
    const key = `editorPage:${pageId}`;
    delete project.contentBrowser.assignments[key];
    project.contentBrowser.favorites = project.contentBrowser.favorites.filter(favorite => favorite !== key);
  }
}
