import type { BlueprintNodeType } from './blueprint';
import type { Project, UiComponent, VariableValue } from './model';
import { preferenceInfo } from './preferences';
import { uiControlDefinition, uiControlEffectiveValue, uiControlPrimaryProperty, uiControlWithRange } from './ui-control-properties';
import { uiPropertyControlFor, uiPropertyControlProblem } from './ui-property-control';
import { uiPropertyControlDesignSnapshot } from './ui-property-control-snapshot';

type ValueNode = { type: BlueprintNodeType; properties: Record<string, VariableValue> };
type ValueShortcut = { id: string; name: string; hint: string; node: ValueNode };
type ValueSource = { label: string; read: ValueNode; write: ValueNode };
type ControlValue = ValueSource & { mode: 'default' | 'follow' | 'sync'; guidance: string; shortcuts: ValueShortcut[]; error?: never }
  | { error: string; label?: never; read?: never; write?: never; mode?: never; guidance?: never; shortcuts?: never };

export function uiControlValue(project: Project, component?: UiComponent): ControlValue | undefined {
  if (!component || !['preference', 'preferenceChoice'].includes(component.kind)) return;
  const definition = uiControlDefinition(project, component);
  if (!definition) {
    if (!component.parameterId) return { error: '尚未绑定值，请在设计中选择参数或玩家设置。' };
    return { error: project.variables.some(parameter => parameter.id === component.parameterId)
      ? '此控件不支持素材参数，请在设计中重新选择。' : '绑定的参数已不存在，请在设计中重新选择。' };
  }
  const property = uiControlPrimaryProperty(definition);
  const link = uiPropertyControlFor(project, component, property);
  if (link) {
    const problem = uiPropertyControlProblem(project, component, property, link.control);
    if (problem) return { error: problem };
  }
  const mode = link?.control.mode ?? 'default';
  const parameterId = link?.control.parameterId ?? definition.parameterId;
  let source: ValueSource;
  if (definition.pageOutput) {
    const { pageId, parameterId, name, initial } = definition.pageOutput;
    const properties = { pageId, parameterId };
    source = {
      label: name + '（本次页面返回值）',
      read: { type: 'getPageOutput', properties },
      write: { type: 'setPageOutput', properties: { ...properties, value: initial } },
    };
  } else if (parameterId) {
    const parameter = project.variables.find(item => item.id === parameterId)!;
    source = {
      label: parameter.name + (link ? '（参数）' : '（变量）'),
      read: { type: 'getVariable', properties: { variableId: parameter.id } },
      write: { type: 'setVariable', properties: { variableId: parameter.id, value: parameter.initial } },
    };
  } else {
    const preference = definition.preference!;
    const properties: Record<string, VariableValue> = { preference };
    let name = preferenceInfo(project, preference).name;
    if (preference === 'characterVolume') {
      const character = project.characters.find(item => item.id === definition.characterId);
      if (definition.characterId && !character) return { error: '绑定的角色已不存在，请在设计中重新选择。' };
      properties.characterId = definition.characterId ?? '';
      name = character ? character.name + ' · 角色音量' : '默认角色音量';
    }
    source = {
      label: name + '（玩家设置）',
      read: { type: 'getPlayerPreference', properties },
      write: { type: 'setPlayerPreference', properties: { ...properties, value: definition.initial } },
    };
  }
  const target = { componentId: component.id, property };
  const shortcuts: ValueShortcut[] = [
    { id: 'read-control-value', name: link ? '读取来源参数' : '读取绑定源', hint: `读取${source.label}的值。`, node: source.read },
    { id: 'write-control-value', name: link ? '设置来源参数' : '设置绑定源', hint: `直接修改${source.label}。`, node: source.write },
    { id: 'read-effective-control-value', name: '读取有效控件值', hint: '读取控件当前显示的值，含范围限制和生效的覆盖。', node: { type: 'getUiProperty', properties: target } },
  ];
  if (mode !== 'follow') {
    const range = definition.range && uiControlWithRange(definition, uiPropertyControlDesignSnapshot(project, component).values);
    const initial = uiControlEffectiveValue(range ?? definition, source.write.properties.value);
    const node: ValueNode = { type: 'setUiProperty', properties: { ...target, value: initial, writeMode: mode === 'sync' ? 'source' : 'override' } };
    shortcuts.push(mode === 'sync'
      ? { id: 'sync-control-value', name: '设置控件值并同步', hint: `按控件范围赋值，写回${source.label}。`, node }
      : { id: 'override-control-value', name: '临时覆盖控件值', hint: '只修改这个控件的有效值。', node });
  }
  const guidance = mode === 'follow' ? '当前值单向跟随来源参数。要改变控件值，请设置来源参数。'
    : mode === 'sync' ? '双向同步。通过控件赋值会写回来源参数，其他关联控件也会更新。'
    : '临时覆盖只影响这个控件。直接设置绑定源会保留已有覆盖。';
  return { ...source, mode, shortcuts, guidance };
}
