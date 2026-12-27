import { useEffect, useRef, useState } from 'react';
import { conditionDescription, conditionParameterIds } from '../core/condition-description';
import { parameterSuits } from '../core/game-data';
import type { Condition, InteractionHotspot, Project, VariableValue } from '../core/model';
import { parameterSetFor } from '../core/parameter-sets';
import { matches } from '../core/preview-route';
import { previewVariableSample } from '../core/preview-variable-watch';
import { ConditionEditor, Field } from './components';

type Props = {
  project: Project;
  hotspot: InteractionHotspot;
  onCharacter: (characterId?: string) => void;
  onCondition: (condition?: Condition) => void;
};

export function InteractionConditions({ project, hotspot, onCharacter, onCondition }: Props) {
  const readable = project.variables.filter(variable => parameterSuits(variable));
  const first = readable.find(variable => !variable.source && parameterSetFor(project, variable).kind === 'story') ?? readable[0];
  return <>
    <Field label="需要角色在场">
      <select aria-label="需要角色在场" value={hotspot.characterId ?? ''} onChange={event => onCharacter(event.target.value || undefined)}>
        <option value="">不限制</option>
        {hotspot.characterId && !project.characters.some(character => character.id === hotspot.characterId) && <option value={hotspot.characterId} disabled>角色已缺失</option>}
        {project.characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
      </select>
    </Field>
    <label className="check-field">
      <input type="checkbox" checked={!!hotspot.condition} disabled={!first && !hotspot.condition} onChange={event => {
        onCondition(event.target.checked && first ? { kind: 'compare', variableId: first.id, operator: 'eq', value: first.initial } : undefined);
      }} />满足条件时显示
    </label>
    {!first && !hotspot.condition && <p className="muted">先在参数集里添加剧情状态，或从点击蓝图示例创建开关。</p>}
    {hotspot.condition && <ConditionEditor project={project} condition={hotspot.condition} onChange={onCondition} groupBySet />}
  </>;
}

export function StageInteractionConditions({ busy, reference, reveal, ...props }: Props & { busy?: boolean; reference?: Record<string, VariableValue>; reveal?: () => void }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!reveal || busy || !panel.current) return;
    if (!open) {
      panel.current.open = true;
      setOpen(true);
      return;
    }
    panel.current.querySelector('summary')?.focus({ preventScroll: true });
    panel.current.scrollIntoView({ block: 'center' });
    reveal();
  }, [reveal, busy, open]);
  const { project, hotspot } = props;
  const character = hotspot.characterId && project.characters.find(item => item.id === hotspot.characterId);
  const condition = hotspot.condition;
  const summary = [hotspot.characterId && (character ? `${character.name}在场` : '角色已缺失'), condition && conditionDescription(project, condition)].filter(Boolean).join('，并且');
  const comparable = open && condition && reference && conditionParameterIds(condition).every(id => {
    const variable = project.variables.find(item => item.id === id);
    return variable && previewVariableSample(variable, reference) !== undefined;
  });
  return <details ref={panel} className="interaction-conditions" inert={busy} aria-busy={busy} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary title={summary || undefined}>可点击条件{summary && ` · ${summary}`}</summary>
    {open && <div className="interaction-condition-fields">
      <InteractionConditions {...props} />
      {condition && <p className="muted">{comparable && reference ? `按参考剧情的状态，${matches(condition, reference) ? '满足' : '不满足'}这条条件。` : '请在试玩的运行状态里核对实际值。'}</p>}
      {hotspot.objectTarget && <p className="muted">跟随对象时，对象还需要在画面内可见。</p>}
    </div>}
  </details>;
}
