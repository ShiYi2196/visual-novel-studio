import type { ComponentValue } from './component-v2-schema';
import { gameDataEntry } from './game-data';
import { variableAssetKind, type Project } from './model';
import { playerPreferences } from './preferences';
import { confirmationPageInterface } from './ui-confirmation';
import { uiPageInterface, uiPageInterfaceKnown } from './ui-page-interface';
import { checkedUiValue, ownUiValue, uiValueResourceExists, uiValueResourceType, uiValueSystemTypes, type UiValueSourcePort, type UiValueSourceScope } from './ui-value-source-data';
import { uiValueStackSchema, type UiValueAtom, type UiValueModifier, type UiValueStack } from './ui-value-stack-schema';

type Port = UiValueSourcePort & { literal?: ComponentValue };
const fail = (message: string): never => { throw new Error(message); };

function sourcePort(project: Project, atom: UiValueAtom, scope: UiValueSourceScope): Port {
  switch (atom.kind) {
    case 'gameData': return { type: gameDataEntry(atom.field).type };
    case 'literal': return { type: Array.isArray(atom.value) ? 'list' : typeof atom.value === 'object' ? 'uiTransform' : typeof atom.value === 'boolean' ? 'boolean' : typeof atom.value === 'number' ? 'number' : 'string', literal: atom.value };
    case 'design': return scope.designType ? { type: scope.designType } : fail('此处没有属性设计值。');
    case 'content': return atom.binding === 'confirmation' && !scope.pageId ? fail('本次弹窗提示需要当前页面实例。') : { type: 'string' };
    case 'resource': return uiValueResourceExists(project, atom.resource, atom.id) ? { type: atom.resource, assetKind: atom.resource === 'asset' ? project.assets.find(item => item.id === atom.id)?.kind : undefined } : fail('来源资源已不存在：' + atom.id);
    case 'variable': {
      const variable = project.variables.find(item => item.id === atom.variableId);
      if (!variable) return fail('来源作品参数已不存在：' + atom.variableId);
      const list = variable.source && gameDataEntry(variable.source).list;
      if (list && list !== scope.rowList) return fail('来源作品参数只能在对应的列表行中读取。');
      return { type: variable.type, assetKind: variableAssetKind(variable) };
    }
    case 'pageInput': case 'pageState': {
      if (atom.pageId !== scope.pageId) return fail('只能读取当前页面实例的输入或状态。');
      if (atom.kind === 'pageState') {
        const state = project.ui.pageVariables?.[atom.pageId]?.find(item => item.id === atom.variableId);
        return state ? { type: state.type } : fail('所选页面变量已不存在：' + atom.variableId);
      }
      const definition = scope.confirmation ? confirmationPageInterface(project, atom.pageId) : uiPageInterface(project, atom.pageId);
      if (!uiPageInterfaceKnown(definition)) return fail('页面接口版本不受支持。');
      const port = definition?.inputs.find(item => item.id === atom.parameterId);
      return port ? { type: port.dataType } : fail('所选页面输入已不存在：' + atom.parameterId);
    }
    case 'preference':
      if (atom.characterId && !project.characters.some(item => item.id === atom.characterId)) return fail('单独音量的角色已不存在。');
      return { type: playerPreferences[atom.key].type };
    case 'row': {
      const field = gameDataEntry(atom.field);
      return field.list === scope.rowList ? { type: field.type } : fail('此字段只能在对应的列表行中读取：' + field.name);
    }
    case 'stepOutput': {
      const step = ownUiValue(scope.stepOutputs, atom.stepId) as Readonly<Record<string, UiValueSourcePort>> | undefined;
      return ownUiValue(step, atom.outputId) as UiValueSourcePort | undefined ?? fail('此处不可使用前序步骤的输出：' + atom.stepId + '/' + atom.outputId);
    }
    case 'planInput': return ownUiValue(scope.planInputs, atom.inputId) as UiValueSourcePort | undefined ?? fail('此处没有步骤预设输入：' + atom.inputId);
    case 'system': return scope.systemFields?.includes(atom.field) ? { type: uiValueSystemTypes[atom.field] } : fail('当前系统操作不提供所选上下文：' + atom.field);
  }
}

const scalar = (port: Port) => ['string', 'number', 'boolean', 'color', 'any'].includes(port.type);

function modifiedPort(port: Port, modifier: UiValueModifier): Port {
  switch (modifier.kind) {
    case 'clamp': case 'number': return port.type === 'number' || port.type === 'any' ? { type: 'number' } : fail('数值修改器需要数值来源。');
    case 'transform': return port.type === 'uiTransform' || port.type === 'any' ? { type: 'uiTransform' } : fail('变换修改器需要界面变换来源。');
    case 'format': return scalar(port) ? { type: 'string' } : fail('文字格式需要文字、数值或开关来源。');
    case 'affix': return ['string', 'color', 'any'].includes(port.type) ? { type: 'string' } : fail('前后缀需要文字来源。');
    case 'color': return ['color', 'string', 'any'].includes(port.type) ? { type: 'color' } : fail('颜色混合需要颜色来源。');
    case 'opacity':
      if (port.type === 'number' || port.type === 'any') return port;
      return ['string', 'color'].includes(port.type) ? { type: 'color' } : fail('不透明度修改器需要数值或颜色来源。');
  }
}

export function uiValueStackProblem(project: Project, stack: UiValueStack, scope: UiValueSourceScope = {}): string | undefined {
  const parsed = uiValueStackSchema.safeParse(stack);
  if (!parsed.success) return '来源配置无效：' + parsed.error.issues[0].message;
  try {
    const source = parsed.data.base;
    let ports: Port[];
    if (source.kind === 'select') {
      if (!['boolean', 'any'].includes(sourcePort(project, source.condition, scope).type)) return '条件选择需要开关来源。';
      ports = [sourcePort(project, source.whenTrue, scope), sourcePort(project, source.whenFalse, scope)];
    } else if (source.kind === 'template') {
      for (const part of source.parts) if (typeof part !== 'string' && !scalar(sourcePort(project, part, scope))) return '文字模板只接受文字、数值或开关。';
      ports = [{ type: 'string' }];
    } else ports = [sourcePort(project, source, scope)];
    for (const [index, row] of (parsed.data.modifiers ?? []).entries()) if (row.enabled !== false) {
      try { ports = ports.map(port => modifiedPort(port, row)); }
      catch (error) { return `第 ${index + 1} 项修改器 (${row.id})：` + (error as Error).message; }
    }
    for (const port of ports) {
      if (port.literal !== undefined) {
        if (uiValueResourceType(stack.type) && port.literal !== '') return '非空资源请使用结构化资源引用。';
        checkedUiValue(project, stack.type, port.literal, stack.itemType);
      } else if (port.type !== 'any' && !(port.type === stack.type || port.type === 'string' && stack.type === 'color' || port.type === 'color' && stack.type === 'string')) return '来源及修改器的结果类型与 ' + stack.type + ' 不符。';
      if (stack.type === 'list' && stack.itemType && port.itemType && stack.itemType !== port.itemType) return '列表来源的项目类型不符。';
      if (stack.type === 'asset' && scope.assetKind && port.assetKind && port.assetKind !== scope.assetKind) return '来源素材类型与目标属性不符。';
    }
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}
