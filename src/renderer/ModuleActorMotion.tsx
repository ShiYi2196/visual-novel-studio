import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { actorMotionStarters } from '../core/actor-motion-starters';
import { errorMessage } from '../core/error-message';
import type { PreviewSelection } from '../core/line-preview';
import { createLinePreviewReader } from '../core/line-preview-cache';
import type { Project } from '../core/model';
import { changePassageActorMotion, passageActorMotions, type PassageActorMotion, type PassageActorMotionChange } from '../core/passage-actor-motion';
import type { Commit } from './editor';
import './module-actor-motion.css';

type Props = { project: Project; selection: PreviewSelection; busy: boolean; commit: Commit };
type Fields = Omit<Props, 'selection'> & { target: PassageActorMotion; remember: () => void };
const starterPrefix = 'starter:';
const seconds = (value: number) => `${Number(value.toPrecision(6))} 秒`;

function MotionFields({ project, target, busy, commit, remember }: Fields) {
  const { motions, current, canCreate } = target;
  const preset = current?.motion.source === 'preset' ? current.motion : undefined;
  const missing = preset && !motions.some(item => item.id === preset.id);
  const bound = !!(current?.afterBlueprintId || current?.afterBlueprintInputs);
  const help = useId();
  const select = useRef<HTMLSelectElement>(null);
  const [draft, setDraft] = useState<{ value: string; wait: boolean }>();
  const [error, setError] = useState('');
  useLayoutEffect(() => { setDraft(undefined); setError(''); }, [project]);
  const value = draft?.value ?? preset?.id ?? '';
  const wait = draft?.wait ?? current?.wait ?? false;
  const dirty = value !== (preset?.id ?? '') || wait !== (current?.wait ?? false);
  const starter = actorMotionStarters.find(item => starterPrefix + item.id === value);
  const motion = motions.find(item => item.id === value);
  const selected = starter ?? motion;
  const sheet = motion?.composition?.sheet;
  const confirm = starter ? current ? '新建并替换' : '新建并添加' : current ? '应用修改' : '添加动画';
  const cancel = () => { setDraft(undefined); setError(''); select.current?.focus(); };
  const apply = (change: PassageActorMotionChange) => {
    const label = change.kind === 'remove' ? '移除本句角色动画' : change.kind === 'starter' ? '新建角色动画并在本句播放' : current ? '修改本句角色动画' : '添加本句角色动画';
    try {
      if (commit(label, draft => changePassageActorMotion(draft, target, change), { separate: true }) === false) {
        setError('没有应用修改，请检查工程是否允许编辑。');
        return;
      }
      remember();
      cancel();
    } catch (cause) { setError(errorMessage(cause)); }
  };
  return <div className="module-motion-fields" onKeyDown={event => {
    if (event.key !== 'Escape' || !dirty || event.nativeEvent.isComposing) return;
    event.preventDefault(); event.stopPropagation(); cancel();
  }}>
    <label className="module-motion-choice"><span>播放动画</span>
      <select ref={select} aria-label="播放动画" aria-describedby={help} title={selected?.name} value={value} disabled={busy} onChange={event => {
        setDraft({ value: event.target.value, wait }); setError('');
      }}>
        <option value="" disabled>{motions.length ? '选择已有动画或新建…' : '选择常用动作新建…'}</option>
        {preset && missing && <option value={preset.id} disabled>原动画已缺失 · {preset.id}</option>}
        {!!motions.length && <optgroup label="已有动画">
          {motions.map((item, index) => {
            const duplicate = motions.some(other => other !== item && other.name === item.name);
            return <option key={item.id} value={item.id}>{item.name}{duplicate && `（第 ${index + 1} 项）`} · {seconds(item.duration)}{item.composition && ' · 组合'}</option>;
          })}
        </optgroup>}
        <optgroup label="新建常用动作" disabled={!canCreate}>
          {actorMotionStarters.map(item => <option key={item.id} value={starterPrefix + item.id}>新建「{item.name}」 · {seconds(item.duration)}</option>)}
        </optgroup>
      </select>
    </label>
    <p id={help} role="status">
      {selected ? <>{selected.name} · 本句 {seconds(preset?.duration ?? selected.duration)}{preset?.duration !== undefined && '（保留原时长）'}{preset?.amount !== undefined && ` · 保留幅度 ${preset.amount}`}。
        {sheet && `组合动画：${sheet.tracks.length} 条轨道、${sheet.cues.length} 个触发点${sheet.tracks.length > 1 ? '，可能联动其他角色或媒体' : ''}。`}
        {starter && '确认后在角色动画库新建一份，并在本句使用。'}
        {dirty && !starter && `点「${confirm}」生效，按 Esc 取消。`}
        {!dirty && current && '已设置，可点「播放预览」查看。'}</> : missing ? '原动画已缺失，请重新选择或移除本句指令。'
        : motions.length ? '只在本句播放，不改变角色的入场和离场设置。' : '这个角色还没有动画。可从常用动作新建，以后直接选用。'}
      {!canCreate && '角色已有 64 段动画，暂不能新建。'}
      {bound && '修改会保留对象事件；移除前请先在「对象事件」中解绑。'}
    </p>
    <div className="module-action-row">
      <label className="check-field" title="勾选后，动画结束才继续后续指令和对白">
        <input type="checkbox" checked={wait} disabled={busy || !selected} aria-description="勾选后，动画结束才继续后续指令和对白。" onChange={event => {
          setDraft({ value, wait: event.target.checked }); setError('');
        }} />等待动画结束
      </label>
      <button type="button" className="small-button" disabled={busy || !dirty || !selected || !!starter && !canCreate}
        onClick={() => apply(starter ? { kind: 'starter', starterId: starter.id, wait } : { kind: 'set', motionId: value, wait })}>{confirm}</button>
      {dirty ? <button type="button" className="small-button" disabled={busy} onClick={cancel} title="放弃未应用的选择（Esc）">取消修改</button>
        : current && <button type="button" className="small-button" disabled={busy || bound} aria-describedby={help}
          title="只移除本句播放指令，不删除角色库里的动画" onClick={() => apply({ kind: 'remove' })}>移除动画</button>}
    </div>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function ModuleActorMotion({ project, selection, busy, commit }: Props) {
  const [read] = useState(createLinePreviewReader);
  const [picked, setPicked] = useState<string>();
  const result = useMemo(() => {
    try { return passageActorMotions(project, selection, read); }
    catch (cause) { return { error: errorMessage(cause) }; }
  }, [project, selection, read]);
  if ('error' in result) return <p role="alert">{result.error}</p>;
  const { actors, notice } = result;
  const target = actors.find(item => item.key === picked) ?? actors.find(item => item.current)
    ?? actors.find(item => item.actor.characterId === item.speakerId) ?? actors[0];
  if (!target) return <p role="status">本句没有在场角色。请先在「立绘与上场」中让角色出现，或让前文角色持续显示。{notice}</p>;
  return <div className="module-actor-motion" role="group" aria-label="本句角色动画">
    <label className="module-motion-choice"><span>在场角色</span>
      <select aria-label="在场角色" value={target.key} title={target.label} disabled={busy} onChange={event => setPicked(event.target.value)}>
        {actors.map(item => <option key={item.key} value={item.key}>{item.label}{item.problem ? ' · 只读' : item.current ? ' · 已设置' : ''}</option>)}
      </select>
    </label>
    {target.problem ? <p role="status">{target.problem}</p> : <MotionFields key={`${target.actor.characterId}/${target.key}`}
      project={project} target={target} busy={busy} commit={commit} remember={() => setPicked(target.key)} />}
    {notice && <p>{notice}</p>}
  </div>;
}
