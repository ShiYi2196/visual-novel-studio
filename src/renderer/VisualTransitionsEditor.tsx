import type { ActorTransitionRule, VisualTransitions } from '../core/model';
import { visualTransitionNames, visualTransitionSeconds } from '../core/visual-transitions';
import { NumberInput } from './NumberInput';
import { TimelineVariableTarget, type TimelineVariableActionFor } from './TimelineVariableTarget';
import type { ReactElement } from 'react';

export function VisualTransitionField({ label, value, inherit, onChange, phase, variableAction, computed }: { label: string; value?: ActorTransitionRule; inherit?: boolean; onChange: (value?: ActorTransitionRule) => void; phase?: keyof VisualTransitions; variableAction?: TimelineVariableActionFor; computed?: ReadonlySet<string> }) {
  const inherited = !value && inherit;
  const target = (property: string, field: ReactElement<React.HTMLAttributes<HTMLElement>>) => variableAction && phase ? <TimelineVariableTarget fieldKey={`transition_${phase}_${property}`} action={variableAction(`transition_${phase}_${property}`)}>{field}</TimelineVariableTarget> : field;
  return <div className="field-row visual-transition-field">{target('mode', <label>{label}<select aria-label={label} disabled={computed?.has(`object_transition_${phase}_mode`)} value={value?.mode ?? (inherit ? 'inherit' : 'none')} onChange={event => onChange(event.target.value === 'inherit' ? undefined : { mode: event.target.value as ActorTransitionRule['mode'], duration: value?.duration ?? .5 })}>
    {inherit && <option value="inherit">沿用显示时设置</option>}{Object.entries(visualTransitionNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
  </select></label>)}{target('duration', <label>秒数<NumberInput aria-label={label + '秒数'} type="number" value={inherited ? '' : visualTransitionSeconds(value)} placeholder={inherited ? '沿用显示时设置' : undefined} title={inherited ? '使用显示对象的离场时长' : undefined} min={0} step={.1} disabled={!value || value.mode === 'none' || computed?.has(`object_transition_${phase}_duration`)} onChange={event => value && onChange({ ...value, duration: Math.max(0, Number(event.target.value) || 0) })} /></label>)}</div>;
}
export function VisualTransitionsEditor({ value, wait, onChange, onWaitChange, variableAction, computed }: { value?: VisualTransitions; wait?: boolean; onChange: (value: VisualTransitions) => void; onWaitChange?: (wait: boolean) => void; variableAction?: TimelineVariableActionFor; computed?: ReadonlySet<string> }) {
  return <details className="ui-property-group" open={!!value}><summary>进出场过渡</summary>
    {(['enter', 'exit', 'replace'] as const).map(phase => <VisualTransitionField key={phase} phase={phase} variableAction={variableAction} computed={computed} label={{ enter: '入场过渡', exit: '离场过渡', replace: '替换过渡' }[phase]} value={value?.[phase] ?? (phase === 'replace' ? value?.enter : undefined)} onChange={rule => onChange({ ...value, [phase]: rule })} />)}
    {onWaitChange && <><label className="check-field"><input type="checkbox" aria-label="等待图片过渡" checked={!!wait} onChange={event => onWaitChange(event.target.checked)} />等待入场或替换过渡后继续</label>
    <p className="muted">替换过渡用于同一个对象 ID 换成另一张图片，例如 image 从日间照片切换到夜间照片；使用不同 ID 时两张图片会同时显示。仅本句在推进台词后离场；定时显示的离场包含在总时长内；持续显示在隐藏对象时离场。</p></>}
  </details>;
}
