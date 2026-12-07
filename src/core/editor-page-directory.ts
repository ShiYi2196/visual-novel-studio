import type { Project } from './model';
import { editorPageExtension } from './editor-pages';

export interface EditorPageDirectoryEntry { id: string; name: string; description?: string }
export interface EditorPageDirectoryGroup { id: string; name: string; pages: EditorPageDirectoryEntry[] }

export function editorPageDirectory(project: Project, workspaces: readonly EditorPageDirectoryEntry[], query = ''): EditorPageDirectoryGroup[] {
  const groups = new Map<string, EditorPageDirectoryGroup>([['@local', { id: '@local', name: '本项目', pages: [...workspaces] }]]);
  for (const page of project.editorPages ?? []) {
    const extension = editorPageExtension(project, page.id), id = extension?.id ?? '@local';
    let group = groups.get(id);
    if (!group) { group = { id, name: extension!.name.endsWith('扩展') ? extension!.name : extension!.name + '扩展', pages: [] }; groups.set(id, group); }
    group.pages.push({ id: 'editor-page:' + page.id, name: page.name, description: page.description });
  }
  const terms = query.trim().toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return [...groups.values()].map(group => ({ ...group, pages: group.pages.filter(page => terms.every(term => `${group.name} ${page.name} ${page.description ?? ''}`.toLocaleLowerCase().includes(term))) })).filter(group => group.pages.length);
}
