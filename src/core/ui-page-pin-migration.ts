import type { Project } from './model';
import { projectGraphs } from './project-resources';
import { uiPageNodePins } from './ui-page-interface';

const legacyPageNodes = {
  showUiPage: { properties: ['pageId', 'wait'], addedPins: ['modalMode', 'reason'] },
  closeUiPage: { properties: ['pageId', 'result'], addedPins: ['reason'] },
};

export function migrateLegacyUiPagePins(project: Project): boolean {
  if (project.schemaVersion !== 1) return false;
  const customPageIds = new Set(project.ui.customPages.map(page => page.id));
  if (!customPageIds.size) return false;
  let changed = false;
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (node.type !== 'showUiPage' && node.type !== 'closeUiPage') continue;
    const legacy = legacyPageNodes[node.type], pageId = node.properties.pageId;
    if (node.pageOpening || typeof pageId !== 'string' || !customPageIds.has(pageId)
      || Object.hasOwn(project.ui.pageInterfaces ?? {}, pageId)
      || Object.keys(node.properties).some(key => !legacy.properties.includes(key))) continue;

    const expected = uiPageNodePins(project, graph, node);
    if (!expected) continue;
    const existing = new Map(node.pins.map(pin => [pin.id, pin]));
    const missing = expected.filter(pin => !existing.has(pin.id));
    if (existing.size !== node.pins.length || expected.length !== existing.size + legacy.addedPins.length
      || missing.length !== legacy.addedPins.length || missing.some(pin => !legacy.addedPins.includes(pin.id))
      || expected.some(pin => {
        const current = existing.get(pin.id);
        return current && (current.dataType !== pin.dataType || current.direction !== pin.direction);
      })) continue;
    if (graph.links.some(link => (link.fromNodeId === node.id && existing.get(link.fromPinId)?.direction !== 'output')
      || (link.toNodeId === node.id && (link.toPinId === 'pageId' || existing.get(link.toPinId)?.direction !== 'input')))) continue;

    node.pins.push(...missing);
    changed = true;
  }
  return changed;
}
