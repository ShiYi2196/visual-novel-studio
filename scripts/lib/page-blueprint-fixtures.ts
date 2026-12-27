import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { type BlueprintGraph, type BlueprintNode, type CustomUiPage, type Project, type UiComponent } from '../../src/core/model';

export const mint = '#398c76';

export function stationButton(page: CustomUiPage, id: string, label: string, x: number, y: number, color = mint) {
  const root: UiComponent = { id, kind: 'panel', objectRoot: true, page: 'custom', name: label, text: '', x, y, width: .24, height: .13 };
  const member = { objectId: id, page: 'custom' as const, x: 0, y: 0, width: 1, height: 1 };
  const image: UiComponent = { ...member, id: id + '_background', kind: 'image', name: '底色', text: '', childLayer: 'background', style: { background: color, hoverBackground: color, pressedBackground: color } };
  const caption: UiComponent = { ...member, id: id + '_caption', kind: 'text', name: '文字', text: label, style: { fontSize: 24, align: 'center', textBox: 'caption', textColor: '#ffffff' } };
  const receiver: UiComponent = { ...member, id: id + '_click', kind: 'button', name: '点击交互', text: '', style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', borderWidth: 0 } };
  page.components.push(root, image, caption, receiver);
  return { root, image, caption, receiver };
}


export function node(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
  const entry = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(entry.properties, properties); graph.nodes.push(entry); return entry;
}

export function link(project: Project, graph: BlueprintGraph, from: BlueprintNode, out: string, to: BlueprintNode, input = 'exec_in') {
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, from.id, out, to.id, input), undefined, `${graph.name}: ${from.type}.${out} → ${to.type}.${input}`);
}
