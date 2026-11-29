import type { BlueprintNode, BlueprintPin } from './model';
import { stageObjectNodeTypes, stageObjectProperties, type StageObjectProperty } from './stage-object-schema';

export const stageObjectBlueprintCatalog = {
  getStageObject: { name: '获取舞台对象', category: '常用演出', hint: '按稳定身份取得本小游戏配置的角色或视觉对象。', keywords: ['小游戏', '角色', '视觉对象'] },
  getCurrentStageObject: { name: '获取当前舞台对象', category: '常用演出', hint: '取得触发当前组件回调的舞台对象；在普通页面逻辑中请用“获取舞台对象”。' },
  getStageObjectProperty: { name: '读取舞台对象属性', category: '常用演出', hint: '读取小游戏中对象位置、旋转、缩放、不透明度或可见状态。可将结果接到界面组件。' },
  setStageObjectProperty: { name: '设置舞台对象属性', category: '常用演出', hint: '修改本次小游戏内的对象属性；不改写原剧情或时间轴。' },
  animateStageObject: { name: '播放舞台对象动画', category: '常用演出', hint: '把所选数值属性从当前值动画至目标值，执行线不等待。' },
  hideStageObject: { name: '隐藏或显示舞台对象', category: '常用演出', hint: '只切换本次游戏的可见状态及点击热区，不触发页面显示或关闭事件。' },
} as const;

export function isStageObjectBlueprintNode(type: string): type is typeof stageObjectNodeTypes[number] {
  return (stageObjectNodeTypes as readonly string[]).includes(type);
}

export function stageObjectPropertyForNode(node: BlueprintNode): StageObjectProperty {
  const property = node.properties.property;
  return typeof property === 'string' && Object.hasOwn(stageObjectProperties, property)
    && (property !== 'visible' || node.type !== 'animateStageObject') ? property as StageObjectProperty : 'x';
}

const pin = (id: string, name: string, direction: BlueprintPin['direction'], dataType: BlueprintPin['dataType'], defaultValue?: string | boolean | number): BlueprintPin => ({ id, name, direction, dataType, required: false, ...(defaultValue === undefined ? {} : { defaultValue }) });

export function stageObjectBlueprintPins(node: BlueprintNode): BlueprintPin[] | undefined {
  if (!isStageObjectBlueprintNode(node.type)) return;
  const object = pin('object', '舞台对象', 'input', 'stageObject');
  const property = stageObjectPropertyForNode(node), type = stageObjectProperties[property].type;
  const executable = (...inputs: BlueprintPin[]) => [pin('exec_in', '执行', 'input', 'exec'), object, ...inputs, pin('exec_out', '完成', 'output', 'exec')];
  const input = (id: string, label: string, dataType: 'number' | 'string' | 'boolean', fallback: string | number | boolean) => {
    const stored = node.pins.find(existing => existing.id === id && existing.direction === 'input' && existing.dataType === dataType)?.defaultValue;
    return pin(id, label, 'input', dataType, typeof stored === dataType ? stored as number | string | boolean : fallback);
  };
  const value = input('value', '目标值', type, type === 'boolean' ? true : ['opacity', 'scale'].includes(property) ? 1 : 0);
  switch (node.type) {
    case 'getStageObject': case 'getCurrentStageObject': return [pin('object', '舞台对象', 'output', 'stageObject')];
    case 'getStageObjectProperty': return [object, pin('value', stageObjectProperties[property].label, 'output', type)];
    case 'setStageObjectProperty': return executable(value);
    case 'animateStageObject': return executable(value, input('duration', '时长（秒）', 'number', .3), input('easing', '缓动', 'string', 'linear'));
    case 'hideStageObject': return executable(input('hidden', '隐藏', 'boolean', true));
  }
}

export function setStageObjectBlueprintProperty(node: BlueprintNode, property: StageObjectProperty) {
  if (node.type !== 'getStageObjectProperty' && node.type !== 'setStageObjectProperty' && node.type !== 'animateStageObject') return;
  const previous = stageObjectPropertyForNode(node);
  if (property === previous || node.type === 'animateStageObject' && property === 'visible') return;
  node.properties.property = property;
  if (stageObjectProperties[previous].type !== stageObjectProperties[property].type) {
    delete node.properties.value;
    node.pins = node.pins.filter(candidate => candidate.id !== 'value');
  }
  node.pins = stageObjectBlueprintPins(node) ?? node.pins;
}

export function initializeStageObjectBlueprintNode(node: BlueprintNode) {
  if (!isStageObjectBlueprintNode(node.type)) return;
  if (node.type === 'getStageObject') node.properties = { stageObjectId: '' };
  else if (['getStageObjectProperty', 'setStageObjectProperty', 'animateStageObject'].includes(node.type)) node.properties = { property: 'x' };
  node.pins = stageObjectBlueprintPins(node) ?? [];
}
