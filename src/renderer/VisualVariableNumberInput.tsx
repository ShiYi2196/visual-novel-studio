import type { InputHTMLAttributes } from 'react';
import type { VisualObject } from '../core/model';
import { particleNumberSettings } from '../core/particle-authoring';
import { visualScalarChoices, visualScalarNumberSettings } from '../core/visual-effect-variables';
import { visualInputPoseKey } from '../core/visual-object';
import { visualAtPath } from '../core/visual-parameters';
import { visualInstancePath } from '../core/visual-selection';
import { NumberInput } from './NumberInput';

type FieldPath = readonly (string | number)[];
export interface VisualVariableNumberSettings {
  factor?: number; unit?: string; min?: number; max?: number; step?: number; integer?: boolean; positive?: boolean;
}

function targetPaths(object: VisualObject, path: FieldPath, seen = new Set<string>()): FieldPath[] {
  if (path[0] === 'children') {
    const child = object.children?.[Number(path[1])];
    return child ? targetPaths(child, path.slice(2), seen) : [];
  }
  if (path[0] !== 'parameterValues') return [path];
  const parameter = object.parameters?.find(item => item.id === path[1]), id = JSON.stringify([object.instanceId, path[1]]);
  if (!parameter || seen.has(id)) return [];
  seen.add(id);
  return parameter.targets.flatMap(target => {
    const relative = visualInstancePath(object, target.instanceId);
    return relative ? targetPaths(visualAtPath(object, relative), target.path, seen) : [];
  });
}

export function visualVariableChoices(object: VisualObject, path: FieldPath): Record<string, string> | undefined {
  const choices = targetPaths(object, path).map(target => visualScalarChoices(target));
  const first = choices[0];
  return first && choices.every(choice => choice && Object.keys(choice).length === Object.keys(first).length && Object.entries(first).every(([key, label]) => choice[key] === label)) ? first : undefined;
}

function numberSettings(path: FieldPath): VisualVariableNumberSettings | undefined {
  const pose = visualInputPoseKey(path);
  if (pose) return pose === 'rotation' ? { unit: '°', step: 1 } : { factor: 100, unit: '%', step: 1, ...(pose === 'opacity' && { min: 0, max: 1 }) };
  const particle = particleNumberSettings(path);
  if (particle) return { min: particle.min, max: particle.max, step: particle.step, factor: particle.factor, unit: particle.factor === 100 ? '%' : undefined, integer: particle.integer, positive: particle.positive };
  const scalar = visualScalarNumberSettings(path);
  if (scalar) return { ...scalar, min: scalar.min === undefined ? undefined : scalar.min / (scalar.factor ?? 1), max: scalar.max === undefined ? undefined : scalar.max / (scalar.factor ?? 1) };
  if (path.length !== 1) return;
  switch (path[0]) {
    case 'width': case 'height': return { factor: 100, unit: '%', min: 0, positive: true, step: 1 };
    case 'volume': return { factor: 100, unit: '%', min: 0, max: 1, step: 1 };
    case 'duration': case 'mediaOffset': case 'fadeIn': case 'fadeOut': return { unit: '秒', step: .1, min: 0 };
    case 'fontSize': return { min: 1, integer: true, step: 1 };
  }
}

export function visualVariableNumberSettings(object: VisualObject, path: FieldPath): VisualVariableNumberSettings | undefined {
  const specs = targetPaths(object, path).map(numberSettings);
  const first = specs[0];
  if (specs.length <= 1) return first;
  const commonUnit = specs.every(spec => (spec?.factor ?? 1) === (first?.factor ?? 1) && spec?.unit === first?.unit);
  const minima = specs.flatMap(spec => spec?.min === undefined ? [] : [spec.min]), maxima = specs.flatMap(spec => spec?.max === undefined ? [] : [spec.max]);
  return { factor: commonUnit ? first?.factor : undefined, unit: commonUnit ? first?.unit : undefined, min: minima.length ? Math.max(...minima) : undefined,
    max: maxima.length ? Math.min(...maxima) : undefined, positive: specs.some(spec => spec?.positive), integer: specs.some(spec => spec?.integer), step: commonUnit ? first?.step : undefined };
}

export function VisualVariableNumberInput({ value, onValue, settings, ...props }: Pick<InputHTMLAttributes<HTMLInputElement>, 'aria-label' | 'disabled'> & {
  value: number; onValue: (value: number) => void; settings?: VisualVariableNumberSettings;
}) {
  const { factor = 1, unit, min, max, integer, positive, step = .1 } = settings ?? {};
  const input = <NumberInput {...props} value={factor === 1 ? value : Number((value * factor).toPrecision(15))} min={min === undefined ? undefined : min * factor} max={max === undefined ? undefined : max * factor} step={step} onChange={event => {
    const next = event.currentTarget.valueAsNumber / factor;
    if ((!integer || Number.isSafeInteger(next)) && (!positive || next > 0)) onValue(next);
  }} />;
  return unit ? <span className="timeline-variable-number">{input}<small>{unit}</small></span> : input;
}
