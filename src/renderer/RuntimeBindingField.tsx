import { useContext } from 'react';
import type { Project, VariableValue } from '../core/model';
import type { GameRuntimeBinding } from '../core/game-runtime-schema';
import { gameRuntimeBindingValue, validGameRuntimeValue } from '../core/game-runtime';
import { formatNumber, playerPreferences, preferenceInfo, type PlayerPreference } from '../core/preferences';
import { Field } from './components';
import { GroupedParameterOptions } from './GroupedParameterOptions';
import { PreferenceValueInput } from './PlayerPreferences';
import { RuntimeParameterObservation } from './ParameterNavigation';
import { ParameterReferenceField } from './ParameterReferenceField';

const formatValue = (value: VariableValue | undefined, field: PlayerPreference) => typeof value === 'number' ? formatNumber(value, playerPreferences[field]) : typeof value === 'boolean' ? value ? '开启' : '关闭' : value || '未设置';

export function RuntimeBindingField({ project, field, binding, onChange, onOpenParameter, label, compact }: {
  project: Project; field: PlayerPreference; binding?: GameRuntimeBinding;
  label?: string; compact?: boolean;
  onChange: (binding: GameRuntimeBinding | undefined, separate?: boolean) => void; onOpenParameter?: (parameterId: string) => void;
}) {
  const { type } = playerPreferences[field], name = label ?? playerPreferences[field].name;
  const observation = useContext(RuntimeParameterObservation);
  const current = binding && gameRuntimeBindingValue(project, binding);
  const parameters = project.variables.filter(variable => variable.type === type && !variable.source);
  const parameterId = binding?.source === 'parameter' ? binding.parameterId : undefined;
  const source = parameterId ? `parameter:${parameterId}` : binding?.source === 'constant' ? 'constant' : '';
  const value = typeof current === type ? current : undefined;
  const footer = parameterId && <small>初始值 {formatValue(current, field)}{observation?.projectId === project.id && observation.values && Object.hasOwn(observation.values, parameterId) && <> · {observation.active ? '试玩采样' : '上次试玩'} {formatValue(observation.values[parameterId], field)}</>}</small>;
  return <div className="game-runtime-field" data-runtime-field={field}>
    <ParameterReferenceField project={project} label={name} allowed={parameters} value={parameterId} locate={onOpenParameter} footer={footer} change={id => onChange(id ? { source: 'parameter', parameterId: id } : undefined)}>
      <Field label={compact ? '音量' : name}><select data-parameter-reference-search aria-label={`${name}来源`} value={source} onChange={event => {
        const next = event.currentTarget.value;
        if (next === 'constant') onChange({ source: 'constant', value: validGameRuntimeValue(field, value) ? value! : preferenceInfo(project, field).initial });
        else if (next.startsWith('parameter:')) onChange({ source: 'parameter', parameterId: next.slice('parameter:'.length) });
        else onChange(undefined);
      }}><option value="">沿用游戏默认</option><option value="constant">固定值</option>
        {parameterId && !parameters.some(variable => variable.id === parameterId) && <option value={source} disabled>原参数缺失或类型不符</option>}
        <GroupedParameterOptions project={project} variables={parameters} valuePrefix="parameter:" />
      </select></Field>
      {binding?.source === 'constant' && <Field label="固定值"><PreferenceValueInput label={`${name}固定值`} preference={field} value={value} onChange={next => onChange({ source: 'constant', value: next }, false)} /></Field>}
    </ParameterReferenceField>
  </div>;
}
