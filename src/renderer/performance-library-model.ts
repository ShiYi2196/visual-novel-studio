import { folderTrail } from '../core/content-browser';
import type { Project } from '../core/model';
import { graphResourceKey, projectGraphs } from '../core/project-resources';

export type LibraryTab = 'media' | 'characters' | 'actions' | 'compositions';
export type MediaFilter = 'all' | 'image' | 'video' | 'audio';

export function libraryListing(project: Project, tab: LibraryTab, folderId: string | undefined, query: string, filter: MediaFilter, insideComposition: boolean, currentGraphId?: string) {
  const folders = project.contentBrowser?.folders ?? [], assignments = project.contentBrowser?.assignments ?? {};
  const search = query.trim().toLocaleLowerCase(), trail = folderTrail(project, folderId);
  const paths = new Map<string, string[]>();
  const ancestors = (id: string) => {
    let result = paths.get(id);
    if (!result) { result = folderTrail(project, id).map(folder => folder.id); paths.set(id, result); }
    return result;
  };
  const assets = tab === 'media' ? project.assets.filter(asset => (asset.kind === 'image' || asset.kind === 'video' || !insideComposition && asset.kind === 'audio') && (filter === 'all' || asset.kind === filter)) : [];
  const characters = tab === 'characters' ? project.characters : [];
  const resources = tab === 'compositions' ? projectGraphs(project).filter(graph => (graph.visualComposition || !insideComposition && graph.compositionContainer) && graph.id !== currentGraphId) : [];
  const matches = (name: string, key: string) => {
    if (!name.toLocaleLowerCase().includes(search)) return false;
    if (!folderId) return true;
    const assigned = assignments[key];
    return search ? !!assigned && ancestors(assigned).includes(folderId) : assigned === folderId;
  };
  const visibleFolders = !search && tab !== 'actions' ? (() => {
    const occupied = new Set(Object.values(assignments).flatMap(ancestors));
    const keys = [...assets.map(asset => 'asset:' + asset.id), ...characters.map(character => 'character:' + character.id), ...resources.map(graphResourceKey)];
    const relevant = new Set(keys.flatMap(key => assignments[key] ? ancestors(assignments[key]) : []));
    return folders.filter(folder => folder.parentId === folderId && (relevant.has(folder.id) || (tab !== 'media' || filter === 'all') && !folder.category && !occupied.has(folder.id)));
  })() : [];
  return {
    trail, visibleFolders,
    assets: assets.filter(asset => matches(asset.name, 'asset:' + asset.id)).sort((first, second) => Number(first.kind === 'audio') - Number(second.kind === 'audio')),
    characters: characters.filter(character => matches(character.name, 'character:' + character.id)),
    resources: resources.filter(graph => matches(graph.name, graphResourceKey(graph))),
  };
}
