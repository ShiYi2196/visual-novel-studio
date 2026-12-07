import type { Project, UiComponent } from './model';
import type { PlayerFlowEntry, PlayerFlowGroup } from './player-flow-content-schema';
import { playerFlowAllEntries, playerFlowMode, playerFlowViews } from './player-flow-content';
import { storyFlowLayout } from './story-flow';
import { editStoryFlowSource, storyFlowSources, type FlowOwner } from './story-flow-authoring';
import { isStandaloneNode } from './standalone-performance';

export interface PlayerFlowSource { owner: FlowOwner; nodeId: string; path: string; preview?: string; name: string }
export const playerFlowSourceKey = (owner: FlowOwner) => `${owner.kind}:${owner.id}`;

/** A local entry may start at real dialogue without adding a global # heading to the script. */
export function playerFlowSources(project: Project): PlayerFlowSource[] {
  return playerFlowTreeItems(playerFlowSourceTree(project, 'custom')).flatMap(item => item.source ? [item.source] : []);
}

export interface PlayerFlowSourceItem {
  key: string;
  kind: FlowOwner['kind'];
  name: string;
  path: string;
  source?: PlayerFlowSource;
  promotesHeading?: boolean;
  lines: { id: string; speaker: string; text: string }[];
  children: PlayerFlowSourceItem[];
}

export function playerFlowSourceTree(project: Project, mode: 'script' | 'custom'): PlayerFlowSourceItem[] {
  const chapters = new Map<string, PlayerFlowSourceItem>(), scenes = new Map<string, PlayerFlowSourceItem>();
  const sceneEntrances = new Map<string, Project['nodes'][number]>();
  const characters = new Map(project.characters.map(character => [character.id, character.name]));
  const roots: PlayerFlowSourceItem[] = [];
  const makeItem = (owner: FlowOwner, name: string, parent?: PlayerFlowSourceItem): PlayerFlowSourceItem => {
    const item: PlayerFlowSourceItem = { key: playerFlowSourceKey(owner), kind: owner.kind, name, path: parent ? `${parent.path} / ${name}` : name, lines: [], children: [] };
    (parent?.children ?? roots).push(item);
    return item;
  };
  const attachSource = (item: PlayerFlowSourceItem, owner: FlowOwner, nodeId: string, preview?: string) => {
    item.source = { owner, nodeId, name: item.name, path: preview ? `${item.path} · ${preview}` : item.path, ...(preview ? { preview } : {}) };
  };
  for (const node of project.nodes) {
    const first = sceneEntrances.get(node.sceneId);
    if (!first || first.kind !== 'start' && node.kind === 'start') sceneEntrances.set(node.sceneId, node);
  }
  for (const chapter of project.chapters) chapters.set(chapter.id, makeItem({ kind: 'chapter', id: chapter.id }, chapter.name));
  for (const scene of project.scenes) {
    const chapter = chapters.get(scene.chapterId);
    const owner = { kind: 'scene', id: scene.id } as const, item = makeItem(owner, scene.name, chapter);
    scenes.set(scene.id, item);
    const entrance = sceneEntrances.get(scene.id);
    if (!entrance) continue;
    attachSource(item, owner, entrance.id);
    if (chapter && !chapter.source) attachSource(chapter, { kind: 'chapter', id: scene.chapterId }, entrance.id);
  }
  for (const node of project.nodes) {
    if (node.kind === 'start' || node.kind === 'chapterTitle' || isStandaloneNode(node)) continue;
    const lines = node.kind === 'passage' ? node.lines.flatMap(line => !line.silent && line.text.trim()
      ? [{ id: line.id, speaker: line.speakerId ? characters.get(line.speakerId) ?? '角色台词' : '旁白', text: line.text }] : []) : [];
    const editable = node.textHeading !== false;
    if (!editable && !lines.length) continue;
    const owner = { kind: 'node', id: node.id } as const, item = makeItem(owner, node.name, scenes.get(node.sceneId));
    item.lines = lines;
    attachSource(item, owner, node.id, lines[0]?.text.replace(/\s+/g, ' ').slice(0, 48));
    if (!editable && mode === 'script') item.promotesHeading = true;
  }
  return roots;
}

export function playerFlowTreeItems(roots: readonly PlayerFlowSourceItem[]): PlayerFlowSourceItem[] {
  return roots.flatMap(item => [item, ...playerFlowTreeItems(item.children)]);
}

export function filterPlayerFlowSourceTree(roots: readonly PlayerFlowSourceItem[], query: string): PlayerFlowSourceItem[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...roots];
  const matches = (text: string) => words.every(word => text.toLocaleLowerCase().includes(word));
  const visit = (item: PlayerFlowSourceItem): PlayerFlowSourceItem[] => {
    const own = `${item.path} ${{ chapter: '章节', scene: '小章节', node: '段落' }[item.kind]}`;
    const children = item.children.flatMap(visit);
    if (matches(own)) return [{ ...item, children }];
    const lines = item.lines.filter(line => matches(`${own} ${line.speaker} ${line.text}`));
    return children.length || lines.length ? [{ ...item, lines, children }] : [];
  };
  return roots.flatMap(visit);
}

/** Initializing is explicit: toggling modes never destroys a saved custom graph. */
export function initializePlayerFlowCustom(project: Project, component: UiComponent, source: 'copy' | 'empty'): boolean {
  const scriptViews = component.list?.flowContent?.scriptViews;
  const script: UiComponent = { ...component, list: { ...component.list, flowContent: { mode: 'script', ...(scriptViews ? { scriptViews } : {}) } } };
  const entries: PlayerFlowEntry[] = source === 'copy' ? playerFlowAllEntries(project, script).map(entry => ({
    nodeId: entry.nodeId!, ...(entry.owner ? { owner: { ...entry.owner } } : {}),
    name: entry.parts?.join('｜') || entry.name, ...(entry.styleId ? { styleId: entry.styleId } : {}),
  })) : [];
  const catalogue = source === 'copy' ? playerFlowViews(project, script) : undefined;
  const positions = catalogue ? Object.fromEntries(storyFlowLayout(project, script, undefined, catalogue.root).nodes.map(node => [node.id, { x: node.x, y: node.y }])) : undefined;
  const views = catalogue ? Object.fromEntries([...catalogue.views].map(([viewId, view]) => [viewId,
    Object.fromEntries(storyFlowLayout(project, script, viewId, view).nodes.map(node => [node.id, { x: node.x, y: node.y }]))])) : undefined;
  component.list ??= {};
  component.list.flowContent = { mode: 'custom', ...(scriptViews ? { scriptViews } : {}), custom: { entries, ...(positions ? { positions } : {}), ...(views && Object.keys(views).length ? { views } : {}) } };
  return true;
}

export function setPlayerFlowMode(component: UiComponent, mode: 'script' | 'custom'): boolean {
  if (mode === 'custom' && !component.list?.flowContent?.custom) return false;
  if (playerFlowMode(component) === mode) return false;
  component.list ??= {};
  component.list.flowContent = { ...component.list.flowContent, mode };
  return true;
}

function sourceEntry(project: Project, owner: FlowOwner): PlayerFlowSource | undefined {
  return playerFlowSources(project).find(item => playerFlowSourceKey(item.owner) === playerFlowSourceKey(owner));
}

export function addPlayerFlowEntry(project: Project, component: UiComponent, owner: FlowOwner): boolean {
  const entry = sourceEntry(project, owner);
  return !!entry && addPlayerFlowEntries(project, component, [{ nodeId: entry.nodeId, owner }]);
}

export function addPlayerFlowEntries(project: Project, component: UiComponent, entries: readonly { nodeId: string; owner: FlowOwner }[]): boolean {
  const custom = component.list?.flowContent?.custom;
  if (!custom || !entries.length) return false;
  const sources = new Map(playerFlowSources(project).map(source => [playerFlowSourceKey(source.owner), source]));
  const occupied = new Set([...custom.entries.map(entry => entry.nodeId), ...(custom.groups ?? []).map(group => group.id)]);
  const added: PlayerFlowEntry[] = [];
  for (const entry of entries) {
    const source = sources.get(playerFlowSourceKey(entry.owner));
    if (source?.nodeId !== entry.nodeId || occupied.has(entry.nodeId)) return false;
    occupied.add(entry.nodeId);
    added.push({ nodeId: entry.nodeId, owner: { ...entry.owner } });
  }
  for (const entry of added) custom.entries.push(entry);
  return true;
}

export interface ScriptPlayerFlowSelectionChange { nodeId: string; previousKey?: string; owner?: FlowOwner }

export function applyScriptPlayerFlowSelection(project: Project, changes: readonly ScriptPlayerFlowSelectionChange[]): boolean {
  if (!changes.length) return false;
  const sources = storyFlowSources(project);
  const byNode = new Map<string, typeof sources>();
  for (const source of sources) if (source.nodeId) {
    const aliases = byNode.get(source.nodeId) ?? [];
    aliases.push(source); byNode.set(source.nodeId, aliases);
  }
  const implicitPassages = new Map(project.nodes.flatMap(node => node.kind === 'passage' && node.textHeading === false && node.lines.some(line => !line.silent && line.text.trim()) ? [[node.id, node] as const] : []));
  const seen = new Set<string>();
  for (const { nodeId, previousKey, owner } of changes) {
    const aliases = byNode.get(nodeId) ?? [], effective = aliases.find(source => source.visible && !source.overriddenBy);
    const implicitPassage = implicitPassages.get(nodeId), promotesHeading = !!implicitPassage && owner?.kind === 'node' && owner.id === nodeId;
    if (seen.has(nodeId) || (!aliases.length && !promotesHeading) || (effective && playerFlowSourceKey(effective.owner)) !== previousKey
      || aliases.some(source => source.visible && !source.editable && source.item !== implicitPassage)
      || owner && !promotesHeading && !aliases.some(source => source.editable && playerFlowSourceKey(source.owner) === playerFlowSourceKey(owner))) return false;
    seen.add(nodeId);
  }
  for (const { nodeId, owner } of changes) {
    const implicitPassage = implicitPassages.get(nodeId);
    if (implicitPassage && owner?.kind === 'node' && owner.id === nodeId) {
      delete implicitPassage.textHeading;
      editStoryFlowSource(project, owner, { visible: true });
    }
    for (const source of byNode.get(nodeId) ?? []) {
      const next = !!owner && playerFlowSourceKey(owner) === playerFlowSourceKey(source.owner);
      if (next === source.visible) continue;
      if (source.editable) editStoryFlowSource(project, source.owner, { visible: next });
      else if (implicitPassage && source.item === implicitPassage && !next) implicitPassage.flowchart = { ...implicitPassage.flowchart, visible: false };
    }
  }
  return true;
}

export function editPlayerFlowEntry(component: UiComponent, nodeId: string, change: Partial<Pick<PlayerFlowEntry, 'name' | 'styleId' | 'action'>>): boolean {
  const entry = component.list?.flowContent?.custom?.entries.find(item => item.nodeId === nodeId);
  if (!entry) return false;
  for (const key of ['name', 'styleId', 'action'] as const) if (Object.hasOwn(change, key)) {
    if (change[key] === undefined) delete entry[key];
    else Object.assign(entry, { [key]: change[key] });
  }
  return true;
}

export function removePlayerFlowEntry(component: UiComponent, nodeId: string): boolean {
  const custom = component.list?.flowContent?.custom;
  if (!custom?.entries.some(entry => entry.nodeId === nodeId)) return false;
  custom.entries = custom.entries.filter(entry => entry.nodeId !== nodeId);
  if (custom.positions) delete custom.positions[nodeId];
  for (const positions of Object.values(custom.views ?? {})) delete positions[nodeId];
  for (const group of custom.groups ?? []) {
    group.nodeIds = group.nodeIds.filter(id => id !== nodeId);
    if (group.positions) delete group.positions[nodeId];
  }
  return true;
}

export function reorderPlayerFlowEntries(component: UiComponent, nodeIds: string[]): boolean {
  const custom = component.list?.flowContent?.custom;
  if (!custom) return false;
  const entries = new Map(custom.entries.map(entry => [entry.nodeId, entry]));
  const order = [...new Set([...nodeIds, ...custom.entries.map(entry => entry.nodeId)])];
  custom.entries = order.flatMap(id => entries.has(id) ? [entries.get(id)!] : []);
  return true;
}

/** One transaction replaces the pinned reference and every layout/group key using it. */
export function repairPlayerFlowEntry(project: Project, component: UiComponent, oldNodeId: string, owner: FlowOwner, expectedNodeId?: string): boolean {
  const custom = component.list?.flowContent?.custom, source = sourceEntry(project, owner);
  const entry = custom?.entries.find(item => item.nodeId === oldNodeId);
  if (!custom || !source || !entry || expectedNodeId !== undefined && expectedNodeId !== source.nodeId || custom.entries.some(item => item !== entry && item.nodeId === source.nodeId)) return false;
  const nextId = source.nodeId;
  if (custom.groups?.some(group => group.id === nextId)) return false;
  entry.nodeId = nextId;
  entry.owner = source.owner;
  if (oldNodeId !== nextId) {
    if (custom.positions?.[oldNodeId]) { custom.positions[nextId] = custom.positions[oldNodeId]; delete custom.positions[oldNodeId]; }
    for (const positions of Object.values(custom.views ?? {})) if (positions[oldNodeId]) {
      positions[nextId] = positions[oldNodeId]; delete positions[oldNodeId];
    }
    for (const group of custom.groups ?? []) {
      group.nodeIds = group.nodeIds.map(id => id === oldNodeId ? nextId : id);
      if (group.positions?.[oldNodeId]) { group.positions[nextId] = group.positions[oldNodeId]; delete group.positions[oldNodeId]; }
    }
  }
  return true;
}

export function createPlayerFlowGroup(project: Project, component: UiComponent, name: string, nodeIds: string[]): string | undefined {
  const custom = component.list?.flowContent?.custom;
  if (!custom) return;
  const known = new Set(custom.entries.map(entry => entry.nodeId)), members = [...new Set(nodeIds)].filter(id => known.has(id));
  if (!members.length) return;
  const occupied = new Set([...project.nodes.map(node => node.id), ...known, ...(custom.groups ?? []).map(group => group.id)]);
  let index = 1;
  while (occupied.has(`flow_group_${index}`)) index++;
  const id = `flow_group_${index}`;
  (custom.groups ??= []).push({ id, name: name.trim().slice(0, 120) || '新分组', nodeIds: [] });
  setPlayerFlowGroupMembers(component, id, members);
  return id;
}

export function editPlayerFlowGroup(component: UiComponent, groupId: string, change: Partial<Pick<PlayerFlowGroup, 'name' | 'collapsed'>>): boolean {
  const group = component.list?.flowContent?.custom?.groups?.find(item => item.id === groupId);
  if (!group || (change.name !== undefined && !change.name.trim())) return false;
  if (change.name !== undefined) group.name = change.name.trim().slice(0, 120);
  if (Object.hasOwn(change, 'collapsed')) {
    if (change.collapsed === undefined) delete group.collapsed; else group.collapsed = change.collapsed;
  }
  return true;
}

export function setPlayerFlowGroupMembers(component: UiComponent, groupId: string, nodeIds: string[]): boolean {
  const custom = component.list?.flowContent?.custom, group = custom?.groups?.find(item => item.id === groupId);
  if (!custom || !group) return false;
  const known = new Set(custom.entries.map(entry => entry.nodeId));
  const members = [...new Set(nodeIds)].filter(id => known.has(id)), selected = new Set(members);
  for (const other of custom.groups ?? []) {
    other.nodeIds = other === group ? members : other.nodeIds.filter(id => !selected.has(id));
    if (other.positions) for (const id of Object.keys(other.positions)) if (!other.nodeIds.includes(id)) delete other.positions[id];
    for (const [viewId, positions] of Object.entries(custom.views ?? {})) if (viewId.startsWith('group-view:') && viewId.endsWith(':' + other.id)) {
      for (const id of Object.keys(positions)) if (!other.nodeIds.includes(id)) delete positions[id];
    }
  }
  return true;
}

export function removePlayerFlowGroup(component: UiComponent, groupId: string): boolean {
  const custom = component.list?.flowContent?.custom;
  if (!custom?.groups?.some(group => group.id === groupId)) return false;
  custom.groups = custom.groups.filter(group => group.id !== groupId);
  if (custom.positions) delete custom.positions[groupId];
  for (const [viewId, positions] of Object.entries(custom.views ?? {})) {
    if (viewId.startsWith('group-view:') && viewId.endsWith(':' + groupId)) delete custom.views![viewId];
    else for (const id of Object.keys(positions)) if (id.startsWith('group-view:') && id.endsWith(':' + groupId)) delete positions[id];
  }
  return true;
}

export function removePlayerFlowEntryFromGroup(component: UiComponent, groupId: string, nodeId: string): boolean {
  const custom = component.list?.flowContent?.custom, group = custom?.groups?.find(item => item.id === groupId);
  if (!group?.nodeIds.includes(nodeId)) return false;
  group.nodeIds = group.nodeIds.filter(id => id !== nodeId);
  if (group.positions) delete group.positions[nodeId];
  for (const [viewId, positions] of Object.entries(custom?.views ?? {})) if (viewId.startsWith('group-view:') && viewId.endsWith(':' + groupId)) delete positions[nodeId];
  return true;
}
