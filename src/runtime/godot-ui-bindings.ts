import { conditionParameterIds } from '../core/condition-description';
import { gameDataEntry, gameListData } from '../core/game-data';
import { variableAssetKind, type BlueprintValue, type Condition, type GameListKey, type Project, type UiComponent, type UiPropertyControl, type VariableValue } from '../core/model';
import { matches, storyConditionReadable } from '../core/preview-route';
import { uiAssetBindingProblem } from '../core/ui-asset-binding';
import { uiComponentRegionFields } from '../core/ui-component-region';
import { uiLayoutPropertyFields } from '../core/ui-layout';
import { uiImagePaintsFill, uiImagePaintsPicture } from '../core/ui-image';
import { uiControllerPageInputs, uiControllerPageInputValue, type UiControllerPagePropertyName } from '../core/ui-controller-page-ports';
import { uiPageInterface, uiPageParameterDefault } from '../core/ui-page-interface';
import { uiProperties, uiPropertyDefault, uiPropertyValueProblem, type UiProperty } from '../core/ui-properties';
import { uiPropertyControlDisplayValue, uiPropertyControlInitial, uiPropertyControlSourceProblem } from '../core/ui-property-control';
import { readUiTransformInput, uiTransformDesignValue, uiTransformInputProblem, uiTransformInputStack } from '../core/ui-transform-input';
import { uiTransformPropertyFields, type UiTransformProperty } from '../core/ui-transform-properties';
import type { UiTextFormat } from '../core/ui-text-format';
import { evaluateUiValueStack, type UiValueSourceContext } from '../core/ui-value-source';
import { uiValueSourceAtoms, type UiValueAtom, type UiValueModifier, type UiValueSource } from '../core/ui-value-stack-schema';
import type { UiValueRowField } from '../core/ui-value-source-data';

export type GodotUiValue = { condition: Condition; parameters: string[]; initial: boolean } | {
  base: UiValueSource;
  initial: VariableValue;
  design?: BlueprintValue;
  transformField?: string;
  fallback?: VariableValue;
  modifiers?: UiValueModifier[];
  format?: UiTextFormat;
  fallbackImage?: boolean;
  parameters?: string[];
  usesTooltip?: boolean;
  usesTextSpeed?: boolean;
  override?: { pageId: string; key: string };
};

export type GodotUiBindings = Partial<Record<UiProperty, GodotUiValue>>;
export type GodotUiWarning = (component: UiComponent, reason: string) => void;
export type GodotUiScope = { inputs?: Record<string, BlueprintValue>; messageId?: string; row?: GameListKey; forceLayout?: boolean; dialogResults?: Map<string, string>; pageDefaults?: Record<string, VariableValue> };

export const godotLayoutFields = {
  x: 'x', y: 'y', width: 'width', height: 'height', ...uiComponentRegionFields, ...uiLayoutPropertyFields,
} as const;

const supported = new Set<UiProperty>([
  ...Object.keys(godotLayoutFields) as UiProperty[],
  'visible', 'active', 'enabled', 'selected', 'opacity', 'text', 'tooltip', 'value', 'fontSize', 'align',
  'background', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground',
  'textColor', 'hoverTextColor', 'selectedTextColor', 'disabledTextColor', 'outlineColor', 'outlineWidth', 'outlineOpacity',
  'shadowX', 'shadowY', 'shadowColor', 'shadowOpacity', 'shadowBlur', 'shadowSpread',
  'borderWidth', 'borderColor', 'radius', 'image', 'imageFit', 'idleImage', 'hoverImage', 'pressedImage', 'selectedImage', 'disabledImage',
  'video',
]);
const preferences = new Set(['textSpeed', 'autoForwardTime', 'voiceSustain', 'skipAll', 'musicVolume', 'ambientVolume',
  'voiceVolume', 'soundVolume', 'masterVolume', 'dialogueOpacity', 'characterVolume']);

export function godotUiBindings(project: Project, pageId: string, values: Readonly<Record<string, VariableValue>>, warn: GodotUiWarning, scope: GodotUiScope) {
  const parameters = new Map(project.variables.map(variable => [variable.id, variable]));
  const initial = Object.fromEntries(project.variables.map(variable => [variable.id, values[variable.id] ?? variable.initial]));
  const inputs = scope.inputs ?? Object.fromEntries((uiPageInterface(project, pageId)?.inputs ?? [])
    .filter(port => !port.required || port.defaultValue !== undefined).map(port => [port.id, uiPageParameterDefault(port)]));
  const row = scope.row && Object.fromEntries(gameListData(scope.row).map(entry => [entry.key, entry.sample]));
  const context: UiValueSourceContext = { variables: initial, row, page: { id: pageId, instance: 'godot', inputs, variables: scope.pageDefaults ?? {}, confirmation: !!scope.inputs } };

  function localAtom(atom: UiValueAtom): UiValueAtom {
    if (atom.kind === 'pageState' && (atom.pageId !== pageId || !Object.hasOwn(scope.pageDefaults ?? {}, atom.variableId))) {
      throw new Error('需要当前页面可用的页面变量');
    }
    if (atom.kind === 'variable') {
      const field = parameters.get(atom.variableId)?.source;
      if (field && gameDataEntry(field).list) {
        if (gameDataEntry(field).list !== scope.row) throw new Error('列表行数据只能在所属记录条目中读取');
        atom = { kind: 'row', field: field as UiValueRowField };
      }
    }
    if (atom.kind === 'row' && (!row || gameDataEntry(atom.field).list !== scope.row || !Object.hasOwn(row, atom.field))) {
      throw new Error('列表行字段只能在所属记录条目中读取');
    }
    if (atom.kind === 'content' && atom.binding === 'confirmation' && scope.messageId) {
      return { kind: 'pageInput', pageId, parameterId: scope.messageId };
    }
    if (atom.kind !== 'pageInput') return atom;
    if (atom.pageId !== pageId || !Object.hasOwn(inputs, atom.parameterId)) throw new Error('需要本次页面的有效输入');
    const value = inputs[atom.parameterId];
    if (typeof value === 'object') throw new Error('界面变换请关联到对象的位置与大小');
    return scope.inputs ? atom : { kind: 'literal', value };
  }

  function localSource(base: UiValueSource): UiValueSource {
    if (base.kind === 'template') return { ...base, parts: base.parts.map(part => typeof part === 'string' ? part : localAtom(part)) };
    if (base.kind === 'select') return { kind: 'select', condition: localAtom(base.condition), whenTrue: localAtom(base.whenTrue), whenFalse: localAtom(base.whenFalse) };
    return localAtom(base);
  }

  function compileCondition(component: UiComponent, key: 'visible' | 'enabled' | 'selected', condition: Condition): GodotUiValue {
    if (storyConditionReadable(condition, parameters)) return { condition, parameters: conditionParameterIds(condition), initial: matches(condition, initial) };
    warn(component, uiProperties[key].name + '条件引用无效，本次按条件不成立处理');
    return { base: { kind: 'literal', value: false }, initial: false };
  }

  function transformBindings(component: UiComponent): GodotUiBindings {
    const input = component.transformInput;
    if (!input) return {};
    const problem = uiTransformInputProblem(project, pageId, input, component);
    if (problem) throw new Error(problem);
    const stack = uiTransformInputStack(input);
    if (stack.base.kind === 'template') throw new Error('文字模板不能用于位置与大小');
    const branch = (base: UiValueAtom) => {
      if (base.kind !== 'design' && base.kind !== 'literal' && base.kind !== 'pageInput') throw new Error('需要设计值、固定变换或本页的变换输入');
      return readUiTransformInput(project, pageId, { ...component, transformInput: { stack: { ...stack, base } } }, context);
    };
    const condition = stack.base.kind === 'select' ? localAtom(stack.base.condition) : undefined;
    const variable = condition?.kind === 'variable' ? parameters.get(condition.variableId) : undefined;
    if (condition && !['literal', 'row', 'pageInput', 'pageState'].includes(condition.kind) && (!variable || variable.source || variable.type !== 'boolean')) {
      throw new Error('切换变换需要可用的开关');
    }
    const selected = !condition || evaluateUiValueStack(project, { version: 1, type: 'boolean', base: condition }, context);
    const primary = branch(stack.base.kind === 'select' ? stack.base.whenTrue : stack.base);
    const alternate = stack.base.kind === 'select' ? branch(stack.base.whenFalse) : primary;
    const design = uiTransformDesignValue(project, component);
    const result: GodotUiBindings = {};
    const atoms = uiValueSourceAtoms(stack.base);
    const live = scope.inputs && atoms.some(atom => atom.kind === 'pageInput');
    for (const property of Object.keys(uiTransformPropertyFields) as UiTransformProperty[]) {
      const field = uiTransformPropertyFields[property];
      const positive = primary[field] ?? design[field]!;
      const negative = alternate[field] ?? design[field]!;
      const value = selected ? positive : negative;
      if (live) {
        result[property] = { base: stack.base, initial: value, modifiers: stack.modifiers, transformField: field,
          fallback: design[field], design: atoms.some(atom => atom.kind === 'design') ? design : undefined,
          parameters: variable ? [variable.id] : undefined };
        continue;
      }
      if (positive === design[field] && negative === design[field]) continue;
      result[property] = condition && condition.kind !== 'literal' && positive !== negative ? {
        base: { kind: 'select', condition, whenTrue: { kind: 'literal', value: positive }, whenFalse: { kind: 'literal', value: negative } },
        initial: value, parameters: variable ? [variable.id] : undefined,
      } : { base: { kind: 'literal', value }, initial: value };
    }
    return result;
  }

  function expression(component: UiComponent, key: UiProperty, control: UiPropertyControl): GodotUiValue {
    if (!supported.has(key)) throw new Error('暂不支持动态修改');
    if (control.mode !== 'follow' && (control.mode !== 'sync' || !control.parameterId)) throw new Error('双向同步需要可写的作品参数');
    const sourceProblem = uiPropertyControlSourceProblem(project, component, key, control);
    if (sourceProblem && !(key === 'opacity' && control.preference === 'dialogueOpacity' && !control.stack && !control.parameterId)) {
      throw new Error(sourceProblem);
    }
    const base = localSource(control.stack?.base ?? (control.preference
      ? { kind: 'preference', key: control.preference, characterId: control.preferenceCharacterId }
      : { kind: 'variable', variableId: control.parameterId! }));
    const atoms = uiValueSourceAtoms(base);
    for (const atom of atoms) {
      switch (atom.kind) {
        case 'variable': {
          const variable = parameters.get(atom.variableId);
          if (!variable || variable.source) throw new Error('需要可用的作品参数');
          break;
        }
        case 'preference':
          if (!preferences.has(atom.key)) throw new Error('此玩家设置在 Godot 中不可用');
          break;
        case 'content':
          if (atom.binding === 'confirmation') throw new Error('需要确认框上下文');
          break;
        case 'literal':
          if (typeof atom.value === 'object') throw new Error('暂不支持结构化值');
          break;
        case 'resource': case 'design': case 'pageInput': case 'pageState': case 'row': break;
        default: throw new Error(`暂不支持来源 ${atom.kind}`);
      }
    }
    const usesTooltip = atoms.some(atom => atom.kind === 'content' && atom.binding === 'tooltip');
    if (usesTooltip && (key !== 'text' || component.kind !== 'text')) throw new Error('悬停提示仅用于文字控件');
    const variableIds = atoms.flatMap(atom => atom.kind === 'variable' ? [atom.variableId] : []);
    const dependencies = {
      parameters: variableIds.length ? [...new Set(variableIds)] : undefined,
      usesTooltip: usesTooltip || undefined,
      usesTextSpeed: atoms.some(atom => atom.kind === 'preference' && atom.key === 'textSpeed') || undefined,
    };
    const design = atoms.some(atom => atom.kind === 'design') ? uiPropertyDefault(project, component, key) : undefined;
    const modifiers = control.stack?.modifiers?.filter(modifier => modifier.enabled !== false);
    if (modifiers?.some(modifier => modifier.kind === 'transform')) throw new Error('暂不支持变换修改器');
    if (control.stack) {
      const result = evaluateUiValueStack(project, control.stack, { ...context, design });
      if (typeof result === 'object') throw new Error('暂不支持结构化值');
      return { base, initial: result, design, modifiers: modifiers?.length ? modifiers : undefined, ...dependencies };
    }
    const raw = base.kind === 'row' ? row![base.field] : control.parameterId ? initial[control.parameterId] : uiPropertyControlInitial(project, control);
    const result = uiPropertyControlDisplayValue(project, key, control, raw);
    if (result === undefined) throw new Error('无法读取属性初始值');
    const format = key === 'text' && typeof raw !== 'string' ? control.format ?? { version: 1 as const } : control.format;
    return { base, initial: result, format, ...dependencies };
  }

  function compile(component: UiComponent, hud = false): GodotUiBindings {
    const bindings: GodotUiBindings = {};
    for (const [name, port] of Object.entries(uiControllerPageInputs(component) ?? {})) {
      const property = name as UiControllerPagePropertyName;
      const value = inputs[port.parameterId];
      if (port.pageId !== pageId || value === undefined || typeof value === 'object' || property === 'video') {
        warn(component, '的控制器没有可用的本页输入');
        continue;
      }
      const display = uiControllerPageInputValue(project, property, value, uiPropertyDefault(project, component, property));
      if (!scope.inputs) {
        bindings[property] = { base: { kind: 'literal', value: display }, initial: display };
        continue;
      }
      const input = { kind: 'pageInput' as const, pageId, parameterId: port.parameterId };
      bindings[property] = {
        base: property === 'text' && port.type !== 'string' ? { kind: 'template', parts: [input] } : input,
        initial: display,
        modifiers: property === 'value' ? [{ id: 'progress_range', kind: 'clamp', min: 0, max: 1 }] : undefined,
      };
    }
    if (component.transformInput) {
      try { Object.assign(bindings, transformBindings(component)); }
      catch (error) { warn(component, `的位置与大小关联不可用（${error instanceof Error ? error.message : String(error)}），使用设计布局`); }
    }
    const controls = { ...component.propertyControls };
    if (component.kind === 'image' && uiImagePaintsPicture(component) && component.assetParameterId && !controls.image) {
      const problem = uiAssetBindingProblem(project, component);
      if (problem) warn(component, problem);
      else controls.image = { mode: 'follow', parameterId: component.assetParameterId };
    }
    if (component.kind === 'video' && component.assetParameterId && !controls.video) {
      const problem = uiAssetBindingProblem(project, component);
      if (problem) warn(component, problem);
      else controls.video = { mode: 'follow', parameterId: component.assetParameterId };
    }
    if (component.kind === 'text' && component.parameterId && !component.binding && !controls.text) {
      controls.text = { mode: 'follow', parameterId: component.parameterId };
    }
    for (const [name, control] of Object.entries(controls)) {
      const key = name as UiProperty;
      if (component.kind === 'image' && supported.has(key)) {
        if (!uiImagePaintsPicture(component) && uiProperties[key].resource === 'image') continue;
        if (!uiImagePaintsFill(component) && name.toLowerCase().endsWith('background')) continue;
      }
      try {
        const binding = expression(component, key, control);
        const problem = uiPropertyValueProblem(project, key, binding.initial);
        if (problem && uiProperties[key].resource !== 'image') throw new Error(problem);
        if (key === 'image' && !component.propertyControls?.image && 'base' in binding) binding.fallbackImage = true;
        bindings[key] = binding;
      } catch (error) {
        const label = Object.hasOwn(uiProperties, name) ? uiProperties[key].name : name;
        let fallback = '使用设计值';
        if (hud && (key === 'visible' || key === 'active' || key === 'enabled')) {
          bindings[key] = { base: { kind: 'literal', value: false }, initial: false };
          fallback = key === 'enabled' ? '本次停用按钮' : '本次隐藏此项';
        }
        warn(component, `${label}关联不可用（${error instanceof Error ? error.message : String(error)}），${fallback}`);
      }
    }
    for (const [key, condition] of [['visible', component.visibleWhen], ['enabled', component.enabledWhen], ['selected', component.selectedWhen]] as const) {
      if (!condition || bindings[key] || key === 'visible' && hud) continue;
      if (key === 'enabled' && component.disabled) continue;
      bindings[key] = compileCondition(component, key, condition);
    }
    return bindings;
  }
  return { compile, compileCondition };
}

type GodotUiAssetKind = 'image' | 'video';

export function godotUiAssetParameters(project: Project, values: Readonly<Record<string, VariableValue>>, kind: GodotUiAssetKind) {
  const candidates = new Map<string, Set<string>>();
  for (const variable of project.variables) {
    if (variableAssetKind(variable) !== kind || variable.source) continue;
    const ids = new Set<string>();
    for (const value of [variable.initial, values[variable.id]]) if (typeof value === 'string' && value) ids.add(value);
    candidates.set(variable.id, ids);
  }
  if (candidates.size) for (const node of project.nodes) {
    if (node.kind === 'set' && typeof node.value === 'string' && node.value) candidates.get(node.variableId)?.add(node.value);
  }
  return candidates;
}

export function godotUiAssetSources(project: Project, values: Readonly<Record<string, VariableValue>>, kind: GodotUiAssetKind,
  inputs?: Readonly<Record<string, BlueprintValue>>) {
  const candidates = godotUiAssetParameters(project, values, kind);
  return (bindings: GodotUiBindings) => {
    const assets = new Set<string>();
    for (const [key, binding] of Object.entries(bindings)) {
      if (uiProperties[key as UiProperty].resource !== kind || !('base' in binding)) continue;
      if (typeof binding.initial === 'string' && binding.initial) assets.add(binding.initial);
      for (const atom of uiValueSourceAtoms(binding.base)) {
        if (atom.kind === 'resource' && atom.resource === 'asset') assets.add(atom.id);
        if (atom.kind === 'pageInput') {
          const asset = inputs?.[atom.parameterId];
          if (typeof asset === 'string' && asset) assets.add(asset);
        }
        if (atom.kind === 'variable') for (const asset of candidates.get(atom.variableId) ?? []) assets.add(asset);
      }
    }
    return assets;
  };
}

export function godotUiImageParameters(project: Project, values: Readonly<Record<string, VariableValue>>) {
  return godotUiAssetParameters(project, values, 'image');
}

export function godotUiImageSources(project: Project, values: Readonly<Record<string, VariableValue>>, inputs?: Readonly<Record<string, BlueprintValue>>) {
  return godotUiAssetSources(project, values, 'image', inputs);
}

export function godotUiVideoSources(project: Project, values: Readonly<Record<string, VariableValue>>, inputs?: Readonly<Record<string, BlueprintValue>>) {
  return godotUiAssetSources(project, values, 'video', inputs);
}
