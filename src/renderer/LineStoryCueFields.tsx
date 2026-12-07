import { parameterSuits } from '../core/game-data';
import { type LineStoryCue } from '../core/line-story-cue';
import type { Project } from '../core/model';
import { Field, TargetSelect, ValueInput } from './components';

export function LineStoryCueFields({ project, action, onChange }: { project: Project; action: LineStoryCue; onChange: (action: LineStoryCue) => void }) {
  const { command } = action;
  if (command.operation === 'route') return <Field label="转入剧情"><TargetSelect project={project} label="转入剧情节点" value={command.targetId} onChange={targetId => { if (targetId) onChange({ ...action, command: { ...command, targetId } }); }} /></Field>;
  const variable = project.variables.find(candidate => candidate.id === command.variableId);
  return <>
    <Field label="作品参数"><select aria-label="指令作品参数" value={command.variableId} onChange={event => {
      const next = project.variables.find(candidate => candidate.id === event.target.value);
      if (next) onChange({ ...action, command: { ...command, variableId: next.id, mode: 'set', value: next.initial } });
    }}>{!variable && <option value={command.variableId}>缺失：{command.variableId}</option>}{project.variables.filter(candidate => parameterSuits(candidate, 'write') || candidate === variable).map(candidate => <option key={candidate.id} value={candidate.id} disabled={!parameterSuits(candidate, 'write')}>{candidate.name}</option>)}</select></Field>
    <Field label="操作"><select aria-label="参数修改方式" value={command.mode} onChange={event => onChange({ ...action, command: { ...command, mode: event.target.value as typeof command.mode } })}>
      <option value="set">设为</option>{variable?.type === 'number' && <><option value="add">增加</option><option value="subtract">减少</option></>}
    </select></Field>
    <Field label="值"><ValueInput project={project} variable={variable} label="指令参数值" value={command.value} onChange={value => onChange({ ...action, command: { ...command, value } })} /></Field>
  </>;
}
