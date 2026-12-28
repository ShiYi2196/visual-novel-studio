import { editableUiComponent, effectiveUiComponents, uiComponentLimit, variableAssetKind, type GameDataKey, type GameListKey, type Project, type UiComponent, type UiPropertyControl, type Variable, type VariableValue } from './model';
import { uiProperties, uiPropertyApplies, uiPropertyDefault, uiPropertyPinType, uiPropertyValueProblem, type UiProperty } from './ui-properties';
import { isUiControlRangeProperty, isUiControlValueProperty, uiControlDefinition, uiControlPrimaryProperty, uiControlRangeFields, uiControlRangeProblem, uiControlValueProblem } from './ui-control-properties';
import { uiControlPropertyAssignmentProblem } from './ui-control-authoring';
import { detachUiParameterBinding, listUiParameterBindings } from './ui-parameter-links';
import { gameData, gameDataEntry, type GameDataEntry } from './game-data';
import { uiRepeatDataProblem, uiRepeatSiblings, uiRepeatSource } from './ui-repeat';
import { playerPreferences, preferenceInfo } from './preferences';
import { formatUiText, uiTextFormatProblem } from './ui-text-format';
import { pageAndBindingFormat, requireProjectFormat, uiInteractionProjectFormat } from './project-format';
import { cloneData } from './project-mutation';
import { evaluateUiValueStack, UiValueSourceUnavailableError, uiValueComponentPageId, uiValueSourceDesignContext, uiValueStackProblem, type UiValueSourceContext } from './ui-value-source';
import { uiValueSourceAtoms, type UiValueStack, type UiValueType } from './ui-value-stack-schema';

export type { UiPropertyControl } from './model';
export const uiPropertyControlModes = { default: '默认设置', follow: '单向跟随参数', sync: '与参数双向同步' } as const;
const supportedAssets = new Set(['image', 'audio', 'video']);
const known = (property: string): property is UiProperty => Object.hasOwn(uiProperties, property);

export function uiPropertyControlSourceName(project: Project, control: UiPropertyControl): string {
  if (control.stack) {
    const source = control.stack.base;
    switch (source.kind) {
      case 'design': return '设计值';
      case 'literal': return '固定值';
      case 'resource': return '资源 · ' + source.id;
      case 'pageInput': return '页面输入 · ' + source.parameterId;
      case 'pageState': return '页面变量 · ' + source.variableId;
      case 'variable': return project.variables.find(variable => variable.id === source.variableId)?.name ?? '作品参数已删除';
      case 'preference': return playerPreferences[source.key]?.name ?? '玩家设置已删除';
      case 'content': return { title: '作品名称', tooltip: '当前悬停提示', confirmation: '本次弹窗提示' }[source.binding];
      case 'row': return '列表行 · ' + gameDataEntry(source.field).name;
      case 'select': return '条件二选一';
      case 'template': return '文字模板';
      case 'planInput': return '步骤预设输入 · ' + source.inputId;
      case 'stepOutput': return '前序步骤输出 · ' + source.outputId;
      case 'system': return '系统上下文 · ' + source.field;
    }
  }
  if (control.preference) return (Object.hasOwn(playerPreferences, control.preference) ? preferenceInfo(project, control.preference).name : '玩家设置已删除') + (control.preferenceCharacterId ? ' · ' + (project.characters.find(character => character.id === control.preferenceCharacterId)?.name ?? '角色已删除') : '');
  return project.variables.find(variable => variable.id === control.parameterId)?.name ?? '参数已删除';
}

export function uiPropertyControlInitial(project: Project, control: UiPropertyControl): VariableValue | undefined {
  if (control.preference) return Object.hasOwn(playerPreferences, control.preference) ? preferenceInfo(project, control.preference).initial : undefined;
  return project.variables.find(variable => variable.id === control.parameterId)?.initial;
}

export function uiPropertyControlDisplayValue(project: Project, property: string, control: UiPropertyControl, value: VariableValue | undefined): VariableValue | undefined {
  const type = control.preference ? playerPreferences[control.preference]?.type : project.variables.find(variable => variable.id === control.parameterId)?.type;
  return property === 'text' && control.mode === 'follow' && (control.format || type === 'number' || type === 'boolean') ? formatUiText(value, control.format) : value;
}

export function uiPropertyControlRequiresFormat12(project: Pick<Project, 'variables'>, property: string, control: UiPropertyControl): boolean {
  return !!control.format || !!control.preference || property === 'text' && control.mode === 'follow' && project.variables.some(variable => variable.id === control.parameterId && (variable.type === 'number' || variable.type === 'boolean'));
}

/** Ratios and selected-option indices are alternate views of the same writable value. */
export function uiPropertyControlKey(project: Project, component: UiComponent, property: UiProperty): UiProperty {
  if (!isUiControlValueProperty(property)) return property;
  const definition = uiControlDefinition(project, component);
  return definition ? uiControlPrimaryProperty(definition) : property;
}

export function uiPropertyValueStackType(property: UiProperty): UiValueType { return uiProperties[property].color ? 'color' : uiPropertyPinType(property); }

export function readUiPropertyValueStack(project: Project, component: UiComponent, property: UiProperty, stack: UiValueStack, context?: UiValueSourceContext): VariableValue {
  const linked = uiPropertyControlFor(project, component, property)?.control;
  const message = uiPropertyControlSourceProblem(project, component, property, linked?.stack === stack ? linked : { mode: 'follow', stack });
  if (message) throw new Error(message);
  return sampleUiPropertyValueStack(project, component, property, stack, context);
}

export function sampleUiPropertyValueStack(project: Project, component: UiComponent, property: UiProperty, stack: UiValueStack, context?: UiValueSourceContext): VariableValue {
  const design = uiValueSourceAtoms(stack.base).some(atom => atom.kind === 'design') ? uiPropertyDefault(project, component, property) : undefined;
  const source = context ? { ...context, design: context.design ?? design } : uiValueSourceDesignContext(project, { component, design });
  const value = evaluateUiValueStack(project, stack, source);
  if (typeof value === 'object') throw new Error('这项组件属性不接受结构化值。');
  const problem = uiPropertyValueProblem(project, property, value);
  if (problem) throw new Error(problem);
  return value;
}

/** Reading the source never validates a changing value, rewrites a key or migrates old graphs. */
export function uiPropertyControlFor(project: Project, component: UiComponent, property: UiProperty): { property: UiProperty; control: UiPropertyControl } | undefined {
  const key = uiPropertyControlKey(project, component, property), entries = component.propertyControls;
  if (!entries) return;
  if (Object.hasOwn(entries, key)) return { property: key, control: entries[key] };
  const alias = Object.keys(entries).find(candidate => known(candidate) && uiPropertyControlKey(project, component, candidate) === key);
  return alias ? { property: key, control: entries[alias] } : undefined;
}

/** Valid metadata is independent from the parameter's current (or initial) value. */
export function uiPropertyControlSourceProblem(project: Project, component: UiComponent, property: string, control: UiPropertyControl): string | undefined {
  if (!known(property)) return '此属性尚不受支持，原关联已保留：' + property;
  const key = uiPropertyControlKey(project, component, property), info = uiProperties[key];
  if (!info.writable || !info.bindable || !uiPropertyApplies(component, property, project) || !uiPropertyApplies(component, key, project)) return '当前控件不支持关联这项属性：' + uiProperties[property].name;
  if (!control || !['follow', 'sync'].includes(control.mode)) return '属性控制方式无效，请重新选择默认设置、单向跟随或双向同步。';
  const aliases = Object.keys(component.propertyControls ?? {}).filter(candidate => known(candidate) && uiPropertyControlKey(project, component, candidate) === key);
  if (aliases.length > 1) return '同一当前值有多项参数关联，请重新选择这一项的控制来源。';
  if (aliases.some(candidate => !uiPropertyApplies(component, candidate as UiProperty, project))) return '保存的当前值属性不适用于此控件，请重新选择这一项的控制来源。';
  if (control.stack) {
    if (control.mode !== 'follow' || control.parameterId !== undefined || control.preference !== undefined || control.preferenceCharacterId !== undefined || control.format !== undefined) return '来源堆栈只能单向跟随，不能与直连参数、双向同步或旧文字格式并用。';
    const type = uiPropertyValueStackType(key);
    if (control.stack.type !== type) return `来源类型与“${info.name}”不符，需要 ${type}。`;
    return uiValueStackProblem(project, control.stack, { designType: type, assetKind: info.resource, pageId: uiValueComponentPageId(project, component), rowList: uiRepeatSource(project, component) });
  }
  if (!!control.parameterId === !!control.preference) return '请选择一个来源参数或玩家设置。';
  if (control.format) {
    if (key !== 'text' || control.mode !== 'follow') return '显示格式只用于文字的单向跟随，不能反向写回来源。';
    const problem = uiTextFormatProblem(control.format); if (problem) return problem;
  }
  if (control.preferenceCharacterId && control.preference !== 'characterVolume') return '只有角色单独音量需要选择角色。';
  if (info.resource && !supportedAssets.has(info.resource)) return '参数集目前不支持此素材类型，请使用默认设置或蓝图。';
  if (control.preference) {
    if (!Object.hasOwn(playerPreferences, control.preference)) return '玩家设置已不存在，请重新选择来源。';
    if (key !== 'text' || control.mode !== 'follow') return '玩家设置显示仅支持文字的单向跟随。';
    if (control.preference === 'characterVolume' && (!control.preferenceCharacterId || !project.characters.some(character => character.id === control.preferenceCharacterId))) return '请选择要显示音量的角色。';
    return;
  }
  const parameter = project.variables.find(variable => variable.id === control.parameterId);
  if (!parameter) return '来源参数已删除，关联已保留，请重新选择参数或恢复默认设置。';
  const textValue = key === 'text' && control.mode === 'follow' && ['number', 'boolean', 'string'].includes(parameter.type);
  if (!textValue && (parameter.type !== uiPropertyPinType(key) || parameter.type === 'asset' && variableAssetKind(parameter) !== info.resource)) return '来源参数类型与“' + info.name + '”不匹配，请重新选择。';
  if (parameter.source) {
    // What the game supplies is neither the control's to change nor the author's to constrain.
    if (control.mode === 'sync') return `“${parameter.name}”是游戏数据，只能读取，请改用单向跟随。`;
    if (constrained(info)) return `“${parameter.name}”的内容由游戏决定，不能用于只接受固定选项、颜色或素材的“${info.name}”。`;
    // A record's value exists only for the controls of a row of its list. A control
    // of another scheme is not laid out now; validation checks it where it is.
    const siblings = uiRepeatSiblings(project, component.id);
    if (siblings.length) { const problem = uiRepeatDataProblem(project, siblings, component, parameter.id); if (problem) return problem; }
  }
}
const constrained = (info: { options?: unknown; color?: unknown; resource?: unknown }) => !!(info.options || info.color || info.resource);
/** Whether the control can read this game value: a record's value needs a row of its list. */
const readable = (source: GameDataKey, list: GameListKey | undefined) => { const scope = gameDataEntry(source).list; return !scope || scope === list; };

function initialControlValue(project: Project, component: UiComponent, property: UiProperty) {
  const linked = uiPropertyControlFor(project, component, property);
  if (!linked || uiPropertyControlSourceProblem(project, component, property, linked.control)) return;
  if (linked.control.stack) {
    try { return sampleUiPropertyValueStack(project, component, property, linked.control.stack); } catch { return; }
  }
  const value = uiPropertyControlDisplayValue(project, property, linked.control, uiPropertyControlInitial(project, linked.control));
  return uiPropertyValueProblem(project, property, value) ? undefined : value;
}

/** Authoring validates the initial value; preview/runtime separately validate current values. */
export function uiPropertyControlProblem(project: Project, component: UiComponent, property: string, control: UiPropertyControl): string | undefined {
  const sourceProblem = uiPropertyControlSourceProblem(project, component, property, control);
  if (sourceProblem || !known(property)) return sourceProblem;
  const key = uiPropertyControlKey(project, component, property);
  let initial: VariableValue;
  if (control.stack) {
    try { initial = sampleUiPropertyValueStack(project, component, key, control.stack); }
    catch (error) { return error instanceof UiValueSourceUnavailableError ? undefined : '属性来源的初始值不适用：' + (error instanceof Error ? error.message : String(error)); }
  } else initial = uiPropertyControlDisplayValue(project, key, control, uiPropertyControlInitial(project, control))!;
  // A source parameter can exceed a slider's display range. Clamping belongs
  // to presentation and must never rewrite or disqualify that source value.
  let valueProblem = uiPropertyValueProblem(project, key, initial);
  if (!valueProblem && isUiControlRangeProperty(key)) {
    const definition = uiControlDefinition(project, component)!;
    const range = { ...definition.range! };
    // Read the complete starting range; comparing a linked minimum against
    // only the original maximum would reject valid linked range pairs.
    for (const candidate of Object.keys(uiControlRangeFields) as (keyof typeof uiControlRangeFields)[]) {
      const value = candidate === key ? initial : initialControlValue(project, component, candidate);
      if (typeof value === 'number') range[uiControlRangeFields[candidate]] = value;
    }
    valueProblem = uiControlRangeProblem(definition, range);
  } else if (!valueProblem && key === 'numberValue') {
    valueProblem = uiControlValueProblem({ ...uiControlDefinition(project, component)!, range: undefined }, initial);
  } else if (!valueProblem) {
    const maxLength = initialControlValue(project, component, 'maxLength');
    const effective = typeof maxLength === 'number' ? { ...component, input: { ...component.input, maxLength } } : component;
    valueProblem = uiControlPropertyAssignmentProblem(project, effective, key, initial);
  }
  return valueProblem ? '来源参数的初始值不适用：' + valueProblem : undefined;
}

/** Candidates match type; invalid initial values stay selectable with an explicit explanation. */
export function uiPropertyControlCandidates(project: Project, component: UiComponent, property: UiProperty): Variable[] {
  if (!known(property)) return [];
  const key = uiPropertyControlKey(project, component, property), info = uiProperties[key];
  if (!info.writable || !info.bindable || !uiPropertyApplies(component, property, project) || !uiPropertyApplies(component, key, project) || info.resource && !supportedAssets.has(info.resource)) return [];
  const list = uiRepeatSource(project, component);
  return project.variables.filter(variable => (key === 'text' ? ['number', 'boolean', 'string'].includes(variable.type) : variable.type === uiPropertyPinType(key)) && (variable.type !== 'asset' || variableAssetKind(variable) === info.resource) && !(variable.source && (constrained(info) || !readable(variable.source, list))));
}

/** Direct game values this property can follow within its list-row scope. */
export function uiPropertyGameDataOffers(project: Project, component: UiComponent, property: UiProperty): GameDataEntry[] {
  if (!known(property)) return [];
  const key = uiPropertyControlKey(project, component, property), info = uiProperties[key];
  if (!info.writable || !info.bindable || !uiPropertyApplies(component, property, project) || !uiPropertyApplies(component, key, project) || constrained(info)) return [];
  const list = uiRepeatSource(project, component);
  return gameData.filter(entry => (key === 'text' || entry.type === uiPropertyPinType(key)) && readable(entry.key, list));
}

/** Include unknown and conflicting entries so the inspector can offer repair instead of hiding them. */
export function uiPropertyControlProblems(project: Project, component: UiComponent): { property: string; message: string }[] {
  return Object.entries(component.propertyControls ?? {}).flatMap(([property, control]) => {
    const message = uiPropertyControlProblem(project, component, property, control);
    return message ? [{ property, message }] : [];
  });
}

function linkedInputOverflow(project: Project, component: UiComponent): number {
  if (!uiControlDefinition(project, component)?.textInput) return 0;
  const value = initialControlValue(project, component, 'stringValue');
  if (typeof value !== 'string') return 0;
  const linkedLimit = initialControlValue(project, component, 'maxLength');
  const limit = typeof linkedLimit === 'number' ? linkedLimit : component.input?.maxLength ?? 200;
  return Math.max(0, Array.from(value).length - limit);
}

/** Preview the exact edit before a dialog or command commits it. Existing unrelated errors remain repairable. */
export function uiPropertyControlChange(project: Project, component: UiComponent, property: string, control?: UiPropertyControl): { controls: NonNullable<UiComponent['propertyControls']>; problem?: string } {
  const key = known(property) ? uiPropertyControlKey(project, component, property) : property;
  const controls = { ...component.propertyControls };
  for (const candidate of Object.keys(controls)) if (candidate === key || known(candidate) && uiPropertyControlKey(project, component, candidate) === key) delete controls[candidate];
  if (control) controls[key] = { ...control, ...(control.format ? { format: { ...control.format } } : {}), ...(control.stack ? { stack: cloneData(control.stack) } : {}) };
  const next = { ...component, propertyControls: controls };
  if (control) {
    if (component.tableControl && key === 'text') return { controls, problem: '请先解除列表控件，再关联文字来源。' };
    if (component.tableFieldId && key === component.kind && (key === 'text' || key === 'image')) {
      return { controls, problem: '请先解除此组件的重复行字段，再关联内容来源。' };
    }
    const problem = uiPropertyControlProblem(project, next, property, control);
    if (problem) return { controls, problem };
    if (control.stack?.base.kind === 'design' && !control.stack.modifiers?.length) delete controls[key];
  }
  const lengthWorsened = key === 'maxLength' && linkedInputOverflow(project, next) > linkedInputOverflow(project, component);
  for (const [candidate, existing] of Object.entries(controls)) {
    if (candidate === key) continue;
    const problem = uiPropertyControlProblem(project, next, candidate, existing);
    if (!problem) continue;
    const previous = uiPropertyControlProblem(project, component, candidate, existing);
    if (problem !== previous || lengthWorsened && known(candidate) && uiPropertyControlKey(project, next, candidate) === 'stringValue') {
      const name = known(candidate) ? uiProperties[candidate].name : candidate;
      return { controls, problem: `此修改会使“${name}”的关联失效或加重原问题：${problem}请先调整该属性或来源参数。` };
    }
  }
  return { controls };
}

/** Mutate only a caller's project draft. Validation completes before any component or graph write. */
export function setUiPropertyControl(project: Project, componentId: string, pageId: string, property: UiProperty, control?: UiPropertyControl): void {
  const standard = pageId.startsWith('ui:');
  if (standard && project.ui.activeInstanceId && !project.ui.instances?.some(instance => instance.id === project.ui.activeInstanceId)) throw new Error('当前界面方案已不存在。');
  const page = standard ? undefined : project.ui.customPages.find(item => item.id === pageId);
  const component = standard ? effectiveUiComponents(project.ui).find(item => item.id === componentId && 'ui:' + item.page === pageId) : page?.components.find(item => item.id === componentId);
  if (!component) throw new Error('控件已删除或不属于当前页面，请重新选择。');
  // An unknown saved key can still be removed through its repair menu.
  if (!known(property) && control) throw new Error('此属性尚不受支持：' + property);
  const key = known(property) ? uiPropertyControlKey(project, component, property) : property;
  const { controls: next, problem } = uiPropertyControlChange(project, component, property, control);
  if (problem) throw new Error(problem);
  const old = component.propertyControls ?? {};
  const changed = Object.keys(old).length !== Object.keys(next).length || Object.keys(next).some(candidate => JSON.stringify(old[candidate]) !== JSON.stringify(next[candidate]));
  // Existing independent timer bindings are removed only by this explicit author operation.
  // User-authored/shared/inherited graphs remain intact and are reported as controlling sources.
  const obsolete = known(property) ? listUiParameterBindings(project, componentId, pageId).filter(binding => binding.managed && uiPropertyControlKey(project, component, binding.property) === key) : [];
  if (!changed && !obsolete.length) return;
  if (changed && standard) {
    const local = project.ui.instances?.find(instance => instance.id === project.ui.activeInstanceId)?.components ?? project.ui.components;
    if (!local.some(item => item.id === componentId) && local.length >= uiComponentLimit) throw new Error('当前界面的对象数量已达上限，无法建立继承覆盖。');
  }
  // All detach operations have already passed the same ownership check above.
  for (const binding of obsolete) detachUiParameterBinding(project, binding.graphId, pageId);
  if (!changed) return;
  const editable = standard ? editableUiComponent(project.ui, componentId)! : component;
  if (Object.keys(next).length) editable.propertyControls = next;
  else delete editable.propertyControls;
  if (next[key]?.stack) requireProjectFormat(project, Math.max(uiInteractionProjectFormat, pageAndBindingFormat(project)) as Project['schemaVersion']);
  else if (control && uiPropertyControlRequiresFormat12(project, key, control)) requireProjectFormat(project, 12);
}
