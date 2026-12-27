import { blueprintNodeDefaults } from './blueprint';
import { blueprintMeasuredNodeSize, type BlueprintNodeSize } from './blueprint-node-layout';
import { blueprintGetterNode } from './blueprint-presentation';
import type { BlueprintGraph, BlueprintNode, BlueprintPin } from './model';

export type InputReaderMeasurements = ReadonlyMap<string, Partial<BlueprintNodeSize> | undefined>;

export function createBlueprintInputReader(pin: BlueprintPin) {
  const reader = blueprintNodeDefaults('getInput');
  reader.properties.inputId = pin.id;
  reader.name = pin.name.length <= 115 ? `输入 · ${pin.name}` : pin.name;
  reader.pins[0].dataType = pin.dataType;
  return reader;
}

export function placeInputReader(graph: BlueprintGraph, reader: BlueprintNode, targetId: string, measured?: InputReaderMeasurements) {
  const target = graph.nodes.find(node => node.id === targetId);
  reader.x = target ? target.x - 420 : 40;
  reader.y = target?.y ?? 70;
  const bounds = graph.nodes.map(node => {
    const dimensions = measured?.get(node.id);
    if (measured) return { x: node.x, y: node.y, ...blueprintMeasuredNodeSize(node, {}, dimensions) };
    const height = blueprintGetterNode(node) ? 40 : 150 + Math.max(node.pins.filter(pin => pin.direction === 'input').length, node.pins.filter(pin => pin.direction === 'output').length) * 65;
    return { x: node.x, y: node.y, width: 350, height };
  });
  const size = measured ? blueprintMeasuredNodeSize(reader) : { width: 350, height: 40 };
  const gap = measured ? 24 : 0;
  for (const rect of bounds.sort((first, second) => first.y - second.y)) {
    if (reader.x < rect.x + rect.width + gap && reader.x + size.width + gap > rect.x && reader.y < rect.y + rect.height + 28 && reader.y + size.height + 28 > rect.y) reader.y = rect.y + rect.height + 40;
  }
  if (![reader.x, reader.y].every(value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER)) throw new Error('节点位置超出画布范围，未添加输入。');
}
