import type { BlueprintNode, BlueprintPin } from './model';

export function isUiObjectBlueprintNode(type: string): type is 'getUiObject' | 'getUiObjectComponent' {
  return type === 'getUiObject' || type === 'getUiObjectComponent';
}

export function uiObjectBlueprintWireProblem(source: BlueprintNode, from: BlueprintPin, target: BlueprintNode, to: BlueprintPin): string | undefined {
  if (source.type === 'getUiObjectComponent' && to.dataType !== 'component') return '对象组件引用只能传给界面组件输入。';
  if ((to.dataType === 'uiObject' || from.dataType === 'uiObject') && (source.type !== 'getUiObject' || from.id !== 'object' || to.dataType === 'uiObject' && (target.type !== 'getUiObjectComponent' || to.id !== 'object'))) return '所属对象只能从“获取界面对象”节点接线。';
}

export function uiObjectBlueprintPins(type: BlueprintNode['type']): BlueprintPin[] | undefined {
  if (type === 'getUiObject') return [{ id: 'object', name: '界面对象', direction: 'output', dataType: 'uiObject', required: false }];
  if (type === 'getUiObjectComponent') return [
    { id: 'object', name: '所属对象', direction: 'input', dataType: 'uiObject', required: true },
    { id: 'component', name: '组件', direction: 'output', dataType: 'component', required: false },
  ];
}

export function uiObjectBlueprintShapeProblem(node: BlueprintNode): string | undefined {
  const expected = uiObjectBlueprintPins(node.type);
  if (!expected) return node.pins.some(pin => pin.dataType === 'uiObject') ? '界面对象引用只能在当前页面用获取对象、获取对象组件节点接线，不能作为普通值。' : undefined;
  if (expected.length !== node.pins.length || expected.some(pin => !node.pins.some(current => current.id === pin.id && current.direction === pin.direction && current.dataType === pin.dataType && current.required === pin.required && current.defaultValue === undefined)) || Object.hasOwn(node.properties, 'object') || Object.hasOwn(node.properties, 'component')) return '对象或组件必须由类型匹配的连线取得，不能填写文字或默认值。';
}
