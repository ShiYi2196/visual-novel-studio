import { useMemo, useState } from 'react';
import type { Project } from '../core/model';
import { isHudSwitch, parameterHudVisibility, setParameterHudVisibility, type HudSwitch } from '../core/parameter-hud-visibility';
import { blueprintParameterGroups } from './blueprint-parameter-groups';
import type { Commit } from './editor';

function optionId(gate?: HudSwitch) {
  return gate ? `${gate.value ? 'on' : 'off'}:${gate.variableId}` : '';
}

export function ParameterHudVisibility({ project, variableId, kind, commit }: {
  project: Project; variableId: string; kind: 'text' | 'progress'; commit: Commit;
}) {
  const { target, problem } = useMemo(() => parameterHudVisibility(project, variableId, kind), [project, variableId, kind]);
  const groups = useMemo(() => blueprintParameterGroups(project, project.variables.filter(isHudSwitch), ''), [project]);
  const [error, setError] = useState('');
  const label = kind === 'text' ? '文字显示条件' : '进度条显示条件';
  if (!target) return <p className="parameter-help">{problem}</p>;
  if (!groups.length) return null;
  const change = (selection: string) => {
    const gate = selection ? { variableId: selection.slice(selection.indexOf(':') + 1), value: selection.startsWith('on:') } : undefined;
    setError('');
    try {
      commit(`修改${label}`, draft => setParameterHudVisibility(draft, target, gate), { separate: true });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  return <div className="parameter-hud-visibility">
    <label>{label}<select aria-label={label} value={optionId(target.gate)} onChange={event => change(event.currentTarget.value)}>
      <option value="">无条件</option>
      {groups.map(({ set, variables }) => <optgroup key={set.id} label={set.name}>
        {variables.flatMap(variable => [true, false].map(value => {
          const id = optionId({ variableId: variable.id, value });
          return <option key={id} value={id}>{variable.name}{value ? '开启时' : '关闭时'}</option>;
        }))}
      </optgroup>)}
    </select></label>
    {error && <p role="alert" className="parameter-form-error">{error}</p>}
  </div>;
}
