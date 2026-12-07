export interface ResourceDirectoryFolder { id: string; name: string; parentId?: string }
export interface ResourceDirectoryItem { key: string; name: string; folderId?: string; folder?: boolean; suffix: string }

export function resourceDiskName(name: string) {
  const clean = Array.from(name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/gu, '_')).slice(0, 80).join('').replace(/[. ]+$/u, '') || '未命名';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(clean) ? '_' + clean : clean;
}

export function resourceFolderPaths(folders: readonly ResourceDirectoryFolder[]) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const segments = new Map<string, string>(), occupied = new Map<string, Set<string>>();
  for (const folder of [...folders].sort((left, right) => left.id.localeCompare(right.id, 'en'))) {
    const siblings = occupied.get(folder.parentId ?? '') ?? new Set<string>();
    const stem = resourceDiskName(folder.name);
    let name = stem, number = 2;
    while (siblings.has(name.toLowerCase())) name = `${stem} (${number++})`;
    siblings.add(name.toLowerCase()); occupied.set(folder.parentId ?? '', siblings); segments.set(folder.id, name);
  }
  const paths = new Map<string, string>();
  const resolve = (id: string, seen: Set<string>): string => {
    const known = paths.get(id);
    if (known !== undefined) return known;
    const folder = byId.get(id);
    if (!folder || seen.has(id)) throw new Error('资源文件夹层级无效，请检查循环或缺失的上级目录。');
    seen.add(id);
    const result = [folder.parentId ? resolve(folder.parentId, seen) : '', segments.get(id)!].filter(Boolean).join('/');
    paths.set(id, result); return result;
  };
  for (const folder of folders) resolve(folder.id, new Set());
  return paths;
}

export function resourceDocumentLocations(directory: string, folders: readonly ResourceDirectoryFolder[], items: readonly ResourceDirectoryItem[]) {
  const paths = resourceFolderPaths(folders), locations = new Map<string, string>(), occupied = new Set<string>();
  const root = directory.replaceAll('\\', '/');
  if (root.split('/').some(part => !part || part === '.' || part === '..' || resourceDiskName(part) !== part) || root.split('/')[0].toLowerCase() === '.studio') throw new Error('项目资源目录必须使用普通的相对文件夹。');
  for (const folder of paths.values()) occupied.add(`${root}/${folder}`.toLowerCase());
  for (const item of [...items].sort((left, right) => left.key.localeCompare(right.key, 'en'))) {
    if (item.folder) { locations.set(item.key, `${root}/${paths.get(item.key.slice('folder:'.length))!}`); continue; }
    const parent = item.folderId && paths.get(item.folderId);
    const base = [root, parent].filter(Boolean).join('/'), stem = resourceDiskName(item.name);
    let file = `${base}/${stem}${item.suffix}`, number = 2;
    while (occupied.has(file.toLowerCase())) file = `${base}/${stem} (${number++})${item.suffix}`;
    occupied.add(file.toLowerCase()); locations.set(item.key, file);
  }
  return locations;
}
