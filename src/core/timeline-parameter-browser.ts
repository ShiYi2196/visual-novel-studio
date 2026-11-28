import type { BlueprintGraph, BlueprintPin } from './model';
import { rawSavedBlueprintAction } from './blueprint-authoring';
import type { VisualInputField } from './visual-object';

export type TimelineParameterSource = 'local' | 'public' | 'computed';
export const timelineParameterSources = { local: '片段值', public: '已绑定变量', computed: '蓝图连线' } as const;
export const timelineVariableActions = { timeline: '设为时间轴变量', composition: '设为组合变量' } as const;

export function timelineInputNameProblem(value: string, id: string, entries: readonly { id: string; name: string }[]) {
  const name = value.trim();
  if (!name || /[\n，,=：:【】]/.test(name)) return '名称不能为空或包含分隔符。';
  if (entries.some(entry => entry.id !== id && entry.name === name)) return '已有同名变量。';
}

export interface TimelineParameterItem {
  id: string;
  name: string;
  group: string;
  source: TimelineParameterSource;
  keywords?: string;
}

export function timelineParameterGroups<Item extends TimelineParameterItem>(items: readonly Item[], query: string, source: TimelineParameterSource | 'all') {
  const normalized = (value: string) => value.normalize('NFKC').toLowerCase();
  const tokens = normalized(query).trim().split(/\s+/).filter(Boolean);
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    if (source !== 'all' && item.source !== source) continue;
    const label = normalized([item.name, item.group, timelineParameterSources[item.source], item.keywords ?? ''].join(' '));
    if (!tokens.every(token => label.includes(token))) continue;
    const members = groups.get(item.group);
    if (members) members.push(item); else groups.set(item.group, [item]);
  }
  return groups;
}

export function visualParameterGroup(field: VisualInputField) {
  const property = field.path[0];
  if (property === 'parameterValues') return '组合变量';
  if (property === 'keyframes') return '画面与变换';
  if (property === 'textClip') return '文字裁切';
  if (property === 'dissolve' || property === 'ripple' || property === 'textMotion') return '动画';
  if (property === 'textEffects') return '描边与阴影';
  if (property === 'visualTransitions') return '过渡';
  if (property === 'particles' || property === 'glyphParticles') return '粒子';
  if (['text', 'fontSize', 'fontAssetId', 'textItalic', 'textAlign', 'textVerticalAlign'].includes(String(property))) return '文字与排版';
  if (['volume', 'muted', 'loop', 'fadeIn', 'fadeOut', 'mediaOffset'].includes(String(property))) return '媒体播放';
  if (['duration', 'width', 'height'].includes(String(property))) return '尺寸与时长';
  return '素材与外观';
}

export function timelinePinGroup(pin: BlueprintPin) {
  if (['asset', 'character', 'ui', 'component', 'scene'].includes(pin.dataType)) return '素材与引用';
  if (pin.dataType === 'number') return '数值';
  if (pin.dataType === 'boolean') return '开关';
  if (pin.dataType === 'string') return '文字';
  return '其他';
}

export function timelineInputDestinations(graph: BlueprintGraph) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const names = new Map<string, string>();
  const destinations = new Map<string, { nodeId: string; name: string }[]>();
  for (const link of graph.links) {
    const reader = nodes.get(link.fromNodeId), target = nodes.get(link.toNodeId);
    if (reader?.type !== 'getInput' || !target || typeof reader.properties.inputId !== 'string') continue;
    const pin = target.pins.find(pin => pin.id === link.toPinId && pin.dataType !== 'exec');
    if (!pin) continue;
    let name = names.get(target.id);
    if (name === undefined) {
      const action = rawSavedBlueprintAction(target);
      name = (action?.kind === 'visual' || action?.kind === 'audioClip' ? action.name : undefined) || target.name;
      names.set(target.id, name);
    }
    const destination = { nodeId: target.id, name: `${name} · ${pin.name}` };
    const values = destinations.get(reader.properties.inputId);
    if (values) values.push(destination); else destinations.set(reader.properties.inputId, [destination]);
  }
  return destinations;
}
