import { componentIdentitySchema, type ComponentValue } from './component-v2-schema';
import { gameData, gameDataEntry } from './game-data';
import type { GameDataKey, Project, UiComponent } from './model';
import { playerPreferences, preferenceInfo, type PlayerPreference } from './preferences';
import { confirmationMessageInputId, confirmationPageInterface, isConfirmationPage } from './ui-confirmation';
import { uiPageInterface, uiPageInterfaceKnown, uiPageParameterDefault } from './ui-page-interface';
import { uiComponentPageId } from './ui-page-settings';
import { uiRepeatSource } from './ui-repeat';
import { checkedUiValue, ownUiValue, uiValueData, uiValueResourceExists, uiValueSystemTypes, type UiValueRowField, type UiValueSystemField } from './ui-value-source-data';
import { applyUiValueModifier } from './ui-value-source-operations';
import { uiValueStackSchema, uiValueTypeMatches, type UiStackInputs, type UiValueAtom, type UiValueSource, type UiValueStack, type UiValueType } from './ui-value-stack-schema';

export { uiValueStackProblem } from './ui-value-source-validation';
export type { UiValueSourceScope, UiValueSourcePort } from './ui-value-source-data';

type Values = Readonly<Record<string, unknown>>;
export interface UiValueSourceContext {
  page?: { id: string; instance: string | number; inputs: Values; variables: Values; confirmation?: boolean; dialog?: boolean };
  variables?: Values;
  gameData?: Readonly<Partial<Record<GameDataKey, unknown>>>;
  preferences?: Readonly<Partial<Record<PlayerPreference, unknown>>>;
  characterVolumes?: Values;
  row?: Readonly<Partial<Record<UiValueRowField, unknown>>>;
  stepOutputs?: Readonly<Record<string, Values>>;
  planInputs?: Values;
  system?: Readonly<Partial<Record<UiValueSystemField, unknown>>>;
  content?: Readonly<{ tooltip?: unknown; confirmation?: unknown }>;
  design?: ComponentValue;
}

const failure = (source: string, problem: unknown) => new Error(source + '：' + (problem instanceof Error ? problem.message : String(problem)));
export class UiValueSourceUnavailableError extends Error {}

function read(value: unknown, label: string, type?: UiValueType): ComponentValue {
  if (value === undefined) throw new UiValueSourceUnavailableError(label + '不可用。');
  if (!uiValueData(value) || type && !uiValueTypeMatches(type, value)) throw new Error(label + '的值与声明类型不符。');
  return value;
}

function readAtom(project: Project, atom: UiValueAtom, context: UiValueSourceContext): ComponentValue {
  switch (atom.kind) {
    case 'design': return read(context.design, '属性设计值');
    case 'literal': return read(atom.value, '固定值');
    case 'gameData': {
      const entry = gameDataEntry(atom.field);
      const value = ownUiValue(context.gameData, atom.field);
      return read(value === undefined ? (entry.type === 'boolean' ? false : entry.type === 'number' ? 0 : '') : value, entry.name, entry.type);
    }
    case 'content': {
      if (atom.binding === 'title') return read(project.name, '作品名称', 'string');
      if (atom.binding === 'tooltip') {
        const value = ownUiValue(context.content, 'tooltip');
        return read(value === undefined ? '' : value, '当前悬停提示', 'string');
      }
      const page = context.page;
      const validInstance = page && (typeof page.instance === 'string' && page.instance.length || typeof page.instance === 'number' && Number.isSafeInteger(page.instance));
      if (!validInstance || !page.confirmation && !page.dialog) return '';
      const messageId = confirmationMessageInputId(project, page.id);
      const message = messageId && Object.hasOwn(page.inputs, messageId) ? ownUiValue(page.inputs, messageId) : ownUiValue(context.content, 'confirmation');
      return read(message === undefined ? '' : message, '本次弹窗提示', 'string');
    }
    case 'resource':
      if (!uiValueResourceExists(project, atom.resource, atom.id)) throw new Error('来源资源不存在：' + atom.id);
      return atom.id;
    case 'variable': {
      const variable = project.variables.find(item => item.id === atom.variableId);
      if (!variable) throw new Error('来源作品参数不存在：' + atom.variableId);
      const rowField = variable.source && gameDataEntry(variable.source).list ? variable.source as UiValueRowField : undefined;
      const value = rowField ? ownUiValue(context.row, rowField) : context.variables && Object.hasOwn(context.variables, variable.id) ? ownUiValue(context.variables, variable.id) : variable.initial;
      return read(value, rowField ? '当前列表行字段 ' + rowField : '作品参数「' + variable.name + '」', variable.type);
    }
    case 'pageInput': case 'pageState': {
      const page = context.page;
      if (!page || page.id !== atom.pageId || !(typeof page.instance === 'string' && page.instance.length || typeof page.instance === 'number' && Number.isSafeInteger(page.instance))) throw new UiValueSourceUnavailableError('页面来源只能读取本次打开的同一页面实例。');
      if (atom.kind === 'pageState') {
        const definition = project.ui.pageVariables?.[atom.pageId]?.find(item => item.id === atom.variableId);
        if (!definition) throw new Error('页面变量已不存在：' + atom.variableId);
        const value = Object.hasOwn(page.variables, definition.id) ? ownUiValue(page.variables, definition.id) : definition.initial;
        return read(value, '页面变量「' + definition.name + '」', definition.type);
      }
      const definition = page.confirmation ? confirmationPageInterface(project, atom.pageId) : uiPageInterface(project, atom.pageId);
      if (!uiPageInterfaceKnown(definition)) throw new Error('页面接口版本不受支持。');
      const parameter = definition?.inputs.find(item => item.id === atom.parameterId);
      if (!parameter) throw new Error('页面输入已不存在：' + atom.parameterId);
      return read(ownUiValue(page.inputs, parameter.id), '当前页面输入「' + parameter.name + '」', parameter.dataType);
    }
    case 'preference': {
      if (atom.characterId && !project.characters.some(item => item.id === atom.characterId)) throw new Error('所选音量的角色已不存在。');
      const value = context.preferences && Object.hasOwn(context.preferences, atom.key) ? ownUiValue(context.preferences, atom.key) : preferenceInfo(project, atom.key).initial;
      const character = atom.characterId ?? '';
      return read(atom.key === 'characterVolume' && context.characterVolumes && Object.hasOwn(context.characterVolumes, character) ? ownUiValue(context.characterVolumes, character) : value, '玩家设置「' + playerPreferences[atom.key].name + '」', playerPreferences[atom.key].type);
    }
    case 'row': return read(ownUiValue(context.row, atom.field), '当前列表行字段 ' + atom.field, gameDataEntry(atom.field as GameDataKey).type);
    case 'stepOutput': {
      const outputs = ownUiValue(context.stepOutputs, atom.stepId);
      return read(outputs && typeof outputs === 'object' ? ownUiValue(outputs as Values, atom.outputId) : undefined, '先前步骤结果 ' + atom.stepId + '/' + atom.outputId);
    }
    case 'planInput': return read(ownUiValue(context.planInputs, atom.inputId), '本次步骤预设输入 ' + atom.inputId);
    case 'system': return read(ownUiValue(context.system, atom.field), '当前系统操作字段 ' + atom.field, uiValueSystemTypes[atom.field]);
  }
}

function readSource(project: Project, source: UiValueSource, context: UiValueSourceContext): ComponentValue {
  if (source.kind === 'select') {
    const selected = readAtom(project, source.condition, context);
    if (typeof selected !== 'boolean') throw new Error('条件选择需要开关值。');
    return readAtom(project, selected ? source.whenTrue : source.whenFalse, context);
  }
  if (source.kind === 'template') {
    const words: string[] = [];
    let length = 0;
    for (const part of source.parts) {
      const value = typeof part === 'string' ? part : readAtom(project, part, context);
      if (typeof value === 'object') throw new Error('文字模板只接受文字、数值或开关。');
      const text = typeof value === 'boolean' ? value ? '是' : '否' : String(value);
      words.push(text); length += text.length;
      if (length > 32768) throw new Error('文字模板的结果超过 32768 个字符。');
    }
    return words.join('');
  }
  return readAtom(project, source, context);
}

export function evaluateUiValueStack(project: Project, stack: UiValueStack, context: UiValueSourceContext = {}): ComponentValue {
  const checked = uiValueStackSchema.safeParse(stack);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    throw failure('属性来源 ' + issue.path.join('.'), issue.message);
  }
  const expression = checked.data;
  let value = readSource(project, expression.base, context);
  for (const [index, modifier] of (expression.modifiers ?? []).entries()) {
    if (modifier.enabled === false) continue;
    try { value = applyUiValueModifier(value, modifier); }
    catch (error) { throw failure(`第 ${index + 1} 项修改器 (${modifier.id})`, error); }
  }
  return checkedUiValue(project, expression.type, value, expression.itemType);
}

export function previewUiValueStack(project: Project, stack: UiValueStack, context?: UiValueSourceContext): { value?: ComponentValue; problem?: string } {
  try { return { value: evaluateUiValueStack(project, stack, context) }; }
  catch (error) { return { problem: error instanceof Error ? error.message : String(error) }; }
}

export function evaluateUiStackInputs(project: Project, stacks: UiStackInputs | undefined, context?: UiValueSourceContext): Record<string, ComponentValue> {
  if (!stacks) return {};
  const ids = Reflect.ownKeys(stacks);
  if ((Object.getPrototypeOf(stacks) !== null && Object.getPrototypeOf(stacks) !== Object.prototype) || ids.length > 128 || ids.some(id => !componentIdentitySchema.safeParse(id).success)) throw new Error('实参标识无效或超过 128 项。');
  return Object.fromEntries(ids.map(id => {
    try { return [id, evaluateUiValueStack(project, ownUiValue(stacks, id as string) as UiValueStack, context)]; }
    catch (error) { throw failure('实参 ' + String(id), error); }
  }));
}

export const uiValueComponentPageId = uiComponentPageId;

export function uiValueSourceDesignContext(project: Project, options: { pageId?: string; component?: UiComponent; design?: ComponentValue; confirmation?: boolean; content?: UiValueSourceContext['content'] } = {}): UiValueSourceContext {
  const pageId = options.pageId ?? (options.component && uiValueComponentPageId(project, options.component));
  const confirmation = options.confirmation;
  const definition = pageId && (confirmation ? confirmationPageInterface(project, pageId) : uiPageInterface(project, pageId));
  const message = pageId && isConfirmationPage(project, pageId) ? confirmationPageInterface(project, pageId).inputs.find(input => input.id === confirmationMessageInputId(project, pageId) && input.dataType === 'string') : undefined;
  const rowList = options.component && uiRepeatSource(project, options.component);
  return {
    design: options.design,
    gameData: Object.fromEntries(gameData.filter(entry => !entry.list).map(entry => [entry.key, entry.sample])),
    content: message ? { confirmation: uiPageParameterDefault(message), ...options.content } : options.content,
    ...(rowList ? { row: Object.fromEntries(gameData.filter(entry => entry.list === rowList).map(entry => [entry.key, entry.sample])) } : {}),
    ...(pageId ? { page: { id: pageId, instance: 'design', inputs: Object.fromEntries((definition && uiPageInterfaceKnown(definition) ? definition.inputs : []).filter(port => !port.required || port.defaultValue !== undefined).map(port => [port.id, uiPageParameterDefault(port)])), variables: {}, confirmation, dialog: !!message || options.content?.confirmation !== undefined } } : {}),
  };
}
