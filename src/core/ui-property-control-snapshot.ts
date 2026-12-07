import type { Project, UiComponent, Variable, VariableValue } from './model';
import { cloneData } from './project-mutation';
import { uiAssetBinding, uiBoundAssetId } from './ui-asset-binding';
import { uiControlDefinition, uiControlPrimaryProperty, uiControlEffectiveValue, uiControlRangeFields, uiControlRangeProblem, uiControlValueProblem } from './ui-control-properties';
import { applyUiPropertySnapshot, uiProperties, uiPropertyFallbacks, uiPropertyValueProblem, type UiProperty } from './ui-properties';
import { sampleUiPropertyValueStack, uiPropertyControlDisplayValue, uiPropertyControlFor, uiPropertyControlInitial, uiPropertyControlKey, uiPropertyControlProblem, uiPropertyControlSourceProblem } from './ui-property-control';
import { uiValueSourceDesignContext, type UiValueSourceContext } from './ui-value-source';
import { uiSpineSkinProblem } from './ui-spine';
import { isUiStageDisplayActive, withUiStageDisplayActive } from './ui-stage-display';
import { readUiTransformInput } from './ui-transform-input';
import { uiComponentPageId } from './ui-page-settings';
import { uiTransformPropertyFields } from './ui-transform-properties';

export interface UiPropertyControlSnapshot {
  component: UiComponent;
  values: Partial<Record<UiProperty, VariableValue>>;
  problems?: { property: string; message: string }[];
}
type SourceProblems = NonNullable<UiPropertyControlSnapshot['problems']>;

function transformValues(project: Project, component: UiComponent, current: Readonly<Record<string, VariableValue>> | undefined, context: UiValueSourceContext | undefined, problems: SourceProblems): UiPropertyControlSnapshot['values'] {
  if (!component.transformInput) return {};
  const pageId = uiComponentPageId(project, component);
  try {
    const source = context ? { ...context, variables: context.variables ?? current } : current ? { ...uiValueSourceDesignContext(project, { pageId, component }), variables: current } : undefined;
    const value = readUiTransformInput(project, pageId, component, source);
    return Object.fromEntries(Object.entries(uiTransformPropertyFields).flatMap(([property, field]) => value[field] === undefined ? [] : [[property, value[field]]]));
  } catch (error) {
    problems.push({ property: 'transformInput', message: error instanceof Error ? error.message : String(error) });
    return {};
  }
}

const parameterValue = (parameter: Variable, current?: Readonly<Record<string, VariableValue>>) =>
  current && Object.hasOwn(current, parameter.id) ? current[parameter.id] : parameter.initial;

/** Validate a current frame independently from the author's initial values.
 * Invalid sources leave the authored field intact; one bad field cannot erase
 * the remaining dialogue frame. Related range fields are checked together. */
function currentControlValues(project: Project, component: UiComponent, current: Readonly<Record<string, VariableValue>>, context: UiValueSourceContext, problems: SourceProblems): UiPropertyControlSnapshot['values'] {
  const values: UiPropertyControlSnapshot['values'] = {};
  for (const [name, control] of Object.entries(component.propertyControls ?? {})) {
    const message = uiPropertyControlSourceProblem(project, component, name, control);
    if (message || !Object.hasOwn(uiProperties, name)) {
      if (message && control.stack) problems.push({ property: name, message });
      continue;
    }
    const property = uiPropertyControlKey(project, component, name as UiProperty);
    if (control.stack) {
      try { values[property] = sampleUiPropertyValueStack(project, component, property, control.stack, context); }
      catch (error) { problems.push({ property, message: error instanceof Error ? error.message : String(error) }); }
      continue;
    }
    const parameter = project.variables.find(parameter => parameter.id === control.parameterId);
    const value = uiPropertyControlDisplayValue(project, property, control, parameter ? parameterValue(parameter, current) : uiPropertyControlInitial(project, control));
    if (!uiPropertyValueProblem(project, property, value)) values[property] = value as VariableValue;
  }
  if (!Object.keys(values).length) return values;
  const definition = uiControlDefinition(project, component);
  if (definition) {
    const range = definition.range && { ...definition.range };
    const rangeProperties = Object.keys(uiControlRangeFields) as (keyof typeof uiControlRangeFields)[];
    if (range && rangeProperties.some(property => Object.hasOwn(values, property))) {
      for (const property of rangeProperties) {
        const value = values[property];
        if (typeof value === 'number') range[uiControlRangeFields[property]] = value;
      }
      const message = uiControlRangeProblem(definition, range);
      if (message) for (const property of rangeProperties) {
        if (component.propertyControls?.[property]?.stack) problems.push({ property, message });
        delete values[property];
      }
    }
    const primary = uiControlPrimaryProperty(definition), value = values[primary];
    const maxLength = typeof values.maxLength === 'number' ? values.maxLength : component.input?.maxLength ?? 200;
    // A numeric source outside its display range is valid; clamp the private
    // display below, without rewriting either source or authored defaults.
    const message = value !== undefined ? uiControlValueProblem({ ...definition, range: undefined }, value, maxLength) : undefined;
    if (message) {
      if (uiPropertyControlFor(project, component, primary)?.control.stack) problems.push({ property: primary, message });
      delete values[primary];
    }
  }
  if (values.spineSkin !== undefined) {
    const message = uiSpineSkinProblem(project.assets.find(asset => asset.id === component.assetId), values.spineSkin);
    if (message) {
      if (component.propertyControls?.spineSkin?.stack) problems.push({ property: 'spineSkin', message });
      delete values.spineSkin;
    }
  }
  return values;
}

/** Initial parameter values for the design canvas, without executing page logic
 * or writing those values into the authored component or the parameter set. */
export function uiPropertyControlDesignSnapshot(project: Project, authored: UiComponent): UiPropertyControlSnapshot {
  return uiPropertyControlSnapshot(project, authored);
}

/** A read-only render snapshot. Omitting current values preserves the design
 * canvas's initial-value semantics; supplying them samples story parameters. */
export function uiPropertyControlSnapshot(project: Project, authored: UiComponent, current?: Readonly<Record<string, VariableValue>>, initial?: UiPropertyControlSnapshot['values'], context?: UiValueSourceContext): UiPropertyControlSnapshot {
  const problems: SourceProblems = [];
  const live = current !== undefined || context !== undefined;
  const values: UiPropertyControlSnapshot['values'] = { ...transformValues(project, authored, current, context, problems), ...initial };
  if (live) Object.assign(values, currentControlValues(project, authored, current ?? {}, { ...context, variables: context?.variables ?? current }, problems));
  if (!live) for (const [name, control] of Object.entries(authored.propertyControls ?? {})) {
    const message = uiPropertyControlProblem(project, authored, name, control);
    if (message || !Object.hasOwn(uiProperties, name)) {
      if (message && control.stack) problems.push({ property: name, message });
      continue;
    }
    const property = uiPropertyControlKey(project, authored, name as UiProperty);
    if (control.stack) {
      try { values[property] = sampleUiPropertyValueStack(project, authored, property, control.stack); }
      catch (error) { problems.push({ property, message: error instanceof Error ? error.message : String(error) }); }
    } else values[property] = uiPropertyControlDisplayValue(project, property, control, uiPropertyControlInitial(project, control)) as VariableValue;
  }
  for (const { property } of problems) if (Object.hasOwn(uiProperties, property)) delete values[uiPropertyControlKey(project, authored, property as UiProperty)];
  const report = problems.length ? { problems } : {};
  const mediaProperty = authored.kind === 'image' ? 'image' : authored.kind === 'video' ? 'video' : undefined;
  const explicitMedia = mediaProperty && uiPropertyControlFor(project, authored, mediaProperty);
  const legacyMedia = explicitMedia ? undefined : uiAssetBinding(project, authored);
  if (!Object.keys(values).length && !legacyMedia) return { component: authored, values, ...report };
  const copy = cloneData(authored);
  const component = isUiStageDisplayActive(authored) ? withUiStageDisplayActive(copy) : copy;
  if (legacyMedia) component.assetId = uiBoundAssetId(project, authored, parameterValue(legacyMedia, current));
  if (explicitMedia) delete component.assetParameterId;
  if (['minimum', 'maximum', 'step'].some(property => Object.hasOwn(values, property))) {
    const range = uiControlDefinition(project, authored)?.range;
    if (range) component.controlRange = { ...range };
  }
  for (const [property, value] of Object.entries(values)) applyUiPropertySnapshot(component, property as UiProperty, value!);
  if (live) for (const property of ['hoverTextColor', 'selectedTextColor', 'disabledTextColor', 'hoverBackground', 'pressedBackground', 'selectedBackground', 'disabledBackground'] as const) {
    if (Object.hasOwn(values, property) || problems.some(problem => problem.property === property)) continue;
    const source = uiPropertyFallbacks(authored, property).find(candidate => Object.hasOwn(values, candidate));
    if (source) applyUiPropertySnapshot(component, property, values[source]!);
  }
  if (typeof values.enabled === 'boolean') component.disabled = !values.enabled;
  const definition = uiControlDefinition(project, component);
  if (definition) {
    const primary = uiControlPrimaryProperty(definition), value = values[primary];
    if (value !== undefined) values[primary] = uiControlEffectiveValue(definition, value);
    if ((!live || Object.hasOwn(values, primary)) && uiPropertyControlFor(project, authored, primary)?.control.mode === 'follow') component.readOnly = true;
  }
  return { component, values, ...report };
}
