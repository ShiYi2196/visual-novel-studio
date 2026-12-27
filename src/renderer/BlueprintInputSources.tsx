import { useState } from 'react';
import { boundInputsMessage, hasBoundBlueprintInputs, setBlueprintInputSource } from '../core/blueprint-input-bindings';
import { boundResultsMessage, hasBlueprintResults } from '../core/blueprint-result-uses';
import { isStoryResult, storyResultParameters, type StoryCallSelection } from '../core/blueprint-results';
import { defaultBlueprintValue } from '../core/blueprint';
import { findFlowStep } from '../core/game-flow-graph';
import type { GameFlowStep } from '../core/game-flow-schema';
import type { BlueprintGraph, BlueprintPin, BlueprintValue, Project, StageAction } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { findLine, type Commit } from './editor';

export type StoryInputTarget = StoryCallSelection & { commit: Commit };
type InputTarget = StoryInputTarget | { nodeId: string; step: Extract<GameFlowStep, { kind: 'blueprint' }>; commit: Commit };

export function blueprintPackagingProblem(actions: StageAction[]) {
  if (actions.some(hasBoundBlueprintInputs)) return boundInputsMessage;
  if (actions.some(hasBlueprintResults)) return boundResultsMessage;
}

function currentCall(project: Project, target: InputTarget) {
  if ('step' in target) return findFlowStep(project, target.nodeId)?.step;
  const line = findLine(project, target.nodeId, target.lineId);
  return line?.id === target.lineId ? line.actions[target.index] : undefined;
}

export function useBlueprintInputSources(project: Project, graph?: BlueprintGraph, target?: InputTarget) {
  const [error, setError] = useState('');
  const call = target && ('step' in target ? target.step : target.expected);
  const bindings = call?.inputBindings ?? {};
  const pins = new Set(target && graph && !graph.native && !graph.uiPageId ? graph.exposedInputs.filter(isStoryResult).map(pin => pin.id) : []);
  const variables = pins.size ? storyResultParameters(project) : [];
  const stale = Object.keys(bindings).filter(id => !pins.has(id));

  const change = (pinId: string, variableId?: string, fixed?: BlueprintValue) => {
    if (!target) return;
    try {
      setError('');
      target.commit('修改蓝图输入来源', draft => {
        const current = currentCall(draft, target);
        if (current?.kind !== 'blueprint' || !sameProjectValue(current, call)) throw new Error('蓝图调用已变化，请重新选择输入来源。');
        setBlueprintInputSource(draft, current, pinId, variableId);
        if (variableId !== undefined || !pins.has(pinId)) return;
        if (fixed !== undefined) (current.inputs ??= {})[pinId] = fixed;
        else if (current.inputs && Object.hasOwn(current.inputs, pinId)) {
          delete current.inputs[pinId];
          if (!Object.keys(current.inputs).length) delete current.inputs;
        }
      }, { separate: true });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : '未能修改输入来源。');
    }
  };

  const forPin = (pin: BlueprintPin) => {
    if (!call || !pins.has(pin.id)) return;
    const bound = Object.hasOwn(bindings, pin.id);
    const override = !!call.inputs && Object.hasOwn(call.inputs, pin.id);
    const selected = bound ? bindings[pin.id] : override ? '__fixed__' : '';
    const options = variables.filter(variable => variable.type === pin.dataType);
    const variable = options.find(item => item.id === selected);
    const unavailable = bound && !variable;
    const setFixed = (enabled: boolean) => change(pin.id, undefined, enabled ? pin.defaultValue ?? defaultBlueprintValue(pin.dataType) : undefined);
    const select = <select className="blueprint-input-source" aria-label={'输入来源 ' + pin.name} value={selected}
      title={unavailable ? '原参数不可用 · ' + selected : variable ? '调用开始时读取「' + variable.name + '」' : '输入来源 · 调用开始时读取故事参数'}
      onChange={event => {
        const value = event.target.value;
        if (value === '__fixed__') setFixed(true);
        else change(pin.id, value || undefined);
      }}>
      <option value="">默认值</option>
      <option value="__fixed__">固定值</option>
      {unavailable && <option value={selected} disabled>原参数不可用 · {selected}</option>}
      <optgroup label="故事参数">
        {options.map(variable => <option key={variable.id} value={variable.id}>{variable.name}{variable.persistent ? '（本机保留）' : ''}</option>)}
        {!options.length && <option disabled>暂无同类型故事参数</option>}
      </optgroup>
    </select>;
    return { bound, select, setFixed };
  };

  const notices = <>
    {stale.map(id => <button type="button" key={id} className="text-button" onClick={() => change(id)}>解除失效的输入 · {graph?.exposedInputs.find(pin => pin.id === id)?.name ?? id}</button>)}
    {error && <p className="game-flow-error" role="alert">{error}</p>}
  </>;
  return { forPin, notices };
}
