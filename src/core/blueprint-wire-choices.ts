import { blueprintCatalog, type BlueprintNodeType } from './blueprint';
import { blueprintMathOperations } from './blueprint-presentation';
import type { BlueprintPinType } from './blueprints/pin-contracts';
import { dataWireDefinitions } from './blueprints/value-registry';
import type { BlueprintValue } from './model';

interface DataWireChoice {
  id: string;
  type: BlueprintNodeType;
  name: string;
  category: string;
  hint: string;
  keywords?: readonly string[];
  properties?: Record<string, BlueprintValue>;
}

const arithmetic = [
  { operation: 'add', alias: '加法', symbol: '+', operand: 0 },
  { operation: 'subtract', alias: '减法', symbol: '-', operand: 0 },
  { operation: 'multiply', alias: '乘法', symbol: '*', operand: 1 },
  { operation: 'divide', alias: '除法', symbol: '/', operand: 1 },
] as const;

export function blueprintDataWireChoices(from: BlueprintPinType, to: BlueprintPinType): DataWireChoice[] {
  const choices: DataWireChoice[] = [];
  for (const { storedType, wireInput, pins } of dataWireDefinitions(from, to)) {
    const info = blueprintCatalog[storedType];
    if (storedType === 'math') {
      for (const { operation, alias, symbol, operand } of arithmetic) {
        choices.push({
          id: operation === 'add' ? storedType : `math_${operation}`, type: storedType,
          name: blueprintMathOperations[operation], category: info.name, keywords: [alias, symbol, operation],
          hint: `原值 ${symbol} ${operand}，可直接修改第二个数。`, properties: { operation, b: operand },
        });
      }
      continue;
    }
    const input = pins.find(pin => pin.id === wireInput)!;
    choices.push({ ...info, id: storedType, type: storedType,
      hint: `原值接到「${input.name}」 · ${info.hint}`,
      ...(storedType === 'and' ? { properties: { b: true } } : {}),
    });
  }
  return choices;
}
