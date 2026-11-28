import type { BlueprintNode } from '../core/model';
import { defaultConfirmationPageId } from '../core/ui-confirmation-schema';
import { pythonLiteral } from './literals';

export function blueprintConfirmationCall(node: BlueprintNode, read: (pin: string) => string | undefined) {
  const inputs = node.pins.flatMap(pin => {
    if (pin.direction !== 'input' || !pin.id.startsWith('arg_')) return [];
    const expression = read(pin.id);
    return expression === undefined ? [] : [`${pythonLiteral(pin.id.slice(4))}: ${expression}`];
  });
  return [read('message') ?? pythonLiteral('确认继续吗？'), pythonLiteral(node.properties.pageId || defaultConfirmationPageId), `{${inputs.join(', ')}}`].join(', ');
}
