import { useState } from 'react';
import { Copy, Film, Plus, Trash2 } from 'lucide-react';
import { actorMotionPhaseLabels, characterActorMotions, motionBlendLabels, parseActorMotionSelection, type ActorMotionPhase, type ActorMotionSelection, type PlayActorMotion } from '../core/actor-motion';
import { actorMotionStarters, createActorMotionStarter } from '../core/actor-motion-starters';
import { effectiveCharacter, makeId, type ActorMotionDefinition, type Character, type Project } from '../core/model';
import { ActorMotionTimeline } from './ActorMotionTimeline';
import { CharacterAnimationComposition } from './CharacterAnimationComposition';
import { resizeCharacterMotion } from '../core/character-motion-authoring';
import { projectReferences } from '../core/project-references';
import { Field, IconButton } from './components';
import { NumberInput } from './NumberInput';
import type { AssetUrl } from './StageEditor';
import './character-motions.css';
import './compact-parameters.css';

const firstFrame = (value = 0) => ({ at: 0, value, easing: 'linear' as const });
const lastFrame = (value = 0) => ({ at: 1, value, easing: 'easeout' as const });

function MotionNumber({ label, value, placeholder, min, step = .1, onChange }: { label: string; value?: number; placeholder?: string; min?: number; step?: number; onChange: (value: number | undefined) => void }) {
  return <Field label={label}><NumberInput type="number" aria-label={label} min={min} step={step} placeholder={placeholder} value={value ?? ''} onChange={event => {
    const next = event.target.valueAsNumber;
    if (event.target.value === '') onChange(undefined);
    else if (Number.isFinite(next) && (min === undefined || next >= min)) onChange(next);
  }} /></Field>;
}

export function ActorMotionField({ project, characterId, phase, value, onChange, label = actorMotionPhaseLabels[phase], disabled, offerDefault = true }: {
  project: Project; characterId?: string; phase: ActorMotionPhase; value: ActorMotionSelection; onChange: (value: ActorMotionSelection) => void; label?: string; disabled?: boolean; offerDefault?: boolean;
}) {
  const character = effectiveCharacter(project, characterId ?? '');
  const definitions = characterActorMotions(project, characterId ?? '', phase);
  const inherited = offerDefault ? character?.defaultActorMotions?.[phase] : character?.baseCharacterId ? effectiveCharacter(project, character.baseCharacterId)?.defaultActorMotions?.[phase] : undefined;
  if (offerDefault && !definitions.length && value === undefined) return null;
  const active = value ? definitions.find(item => item.id === value.id) : undefined;
  const fallback = inherited ? definitions.find(item => item.id === inherited.id) : undefined;
  return <div className="actor-motion-field compact-parameters">
    <Field label={label}><select aria-label={label} disabled={disabled} value={value === false ? '__none' : value?.id ?? ''} onChange={event => onChange(event.target.value === '' ? undefined : event.target.value === '__none' ? false : { id: event.target.value, blend: 'skip' })}>
      <option value="">{fallback ? `沿用旧自动播放 · ${fallback.name}` : '不播放动画（保留过渡）'}</option>
      <option value="__none">无动画（保留原过渡）</option>
      {value && !active && <option value={value.id}>动画不适用或已不存在 · {value.id}</option>}
      {definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field>
    {value && active && <div className="field-row compact-parameter-grid"><MotionNumber label={`${label}秒数`} min={0} value={value.duration} placeholder={String(active.duration)} onChange={duration => onChange({ ...value, duration })} /><MotionNumber label={`${label}幅度`} value={value.amount} placeholder={String(active.amount)} onChange={amount => onChange({ ...value, amount })} />{(value.duration !== undefined || value.amount !== undefined) && <button type="button" onClick={() => onChange({ id: value.id, ...(value.blend ? { blend: value.blend } : {}) })}>还原{label}参数</button>}</div>}
    {(value || value === undefined && inherited) && <Field label="与角色过渡的关系"><select aria-label={`${label}与角色过渡的关系`} disabled={disabled} value={(value || inherited || undefined)?.blend ?? 'skip'} onChange={event => { const call = value || inherited; if (call) onChange({ ...call, blend: event.target.value as keyof typeof motionBlendLabels }); }}>{Object.entries(motionBlendLabels).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Field>}
  </div>;
}

export function BlueprintActorMotionFields({ project, characterId, phase, raw, onChange }: { project: Project; characterId?: string; phase: ActorMotionPhase; raw: unknown; onChange: (raw: string) => void }) {
  let value: ActorMotionSelection;
  try { value = parseActorMotionSelection(raw); }
  catch { return <p role="status">角色动画配置无法读取。<button type="button" onClick={() => onChange('')}>清除无效配置</button></p>; }
  return <ActorMotionField project={project} characterId={characterId} phase={phase} value={value} onChange={next => onChange(next === undefined ? '' : JSON.stringify(next))} />;
}

export function CharacterMotions({ project, character, assetUrl, onChange }: {
  project: Project; character: Character; assetUrl: AssetUrl; onChange: (patch: Partial<Pick<Character, 'actorMotions' | 'defaultActorMotions'>>, separate?: boolean) => void;
}) {
  const effective = effectiveCharacter(project, character.id)!;
  const definitions = effective.actorMotions ?? [];
  const [selectedId, setSelectedId] = useState('');
  const selected = definitions.find(motion => motion.id === selectedId) ?? definitions[0];
  const owned = (character.actorMotions ?? []).some(motion => motion.id === selected?.id);
  const update = (motion: ActorMotionDefinition, separate = false) => { const items = character.actorMotions ?? []; onChange({ actorMotions: items.some(item => item.id === motion.id) ? items.map(item => item.id === motion.id ? motion : item) : [...items, motion] }, separate); };
  const create = (source?: ActorMotionDefinition) => {
    const id = makeId('actor_motion');
    update(source ? { ...source, id, phase: 'any', name: Array.from(source.name).slice(0, 75).join('') + '（副本）' } : { id, phase: 'any', name: '新动画', duration: 1, amount: 1, curves: { y: [firstFrame(), lastFrame()] } });
    setSelectedId(id);
  };
  const cannotAdd = (character.actorMotions?.length ?? 0) >= 64;
  const addStarter = (id: string) => {
    if (cannotAdd || !id) return;
    const motion = createActorMotionStarter(effective, id);
    update(motion, true);
    setSelectedId(motion.id);
  };
  const used = selected && projectReferences(project).some(ref => ref.kind === 'actorMotion' && ref.role === 'use' && ref.id === selected.id);
  const legacyAutomatic = Object.values(effective.defaultActorMotions ?? {}).some(Boolean);
  return <section className="character-setting-card actor-motion-library compact-parameters" aria-label="角色动画">
    <header className="actor-motion-library-toolbar"><Film size={17}/><strong>动画</strong>
      {selected && <select aria-label="编辑角色动画" value={selected.id} onChange={event => setSelectedId(event.target.value)}>{definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>}
      {selected && <select className="actor-motion-starter" aria-label="从常用动作新建动画" title={cannotAdd ? '此角色已有 64 段动画' : '新建可编辑的动作，不覆盖当前动画'} disabled={cannotAdd} value="" onChange={event => addStarter(event.target.value)}>
        <option value="" disabled>常用动作…</option>
        {actorMotionStarters.map(item => <option key={item.id} value={item.id}>{item.name} · {item.duration} 秒</option>)}
      </select>}
      <button type="button" className="small-button" aria-label="新建动画" disabled={cannotAdd} onClick={() => create()}><Plus size={14}/>新建</button>
      {selected && <><IconButton title="复制为新动画" disabled={cannotAdd} onClick={() => create(selected)}><Copy size={14}/></IconButton><IconButton title="删除所选动画" disabled={!owned || !!used} aria-description={used ? '动画仍被引用，先解除引用才能删除' : undefined} onClick={() => {
        const next = character.actorMotions?.filter(item => item.id !== selected.id);
        onChange({ actorMotions: next?.length ? next : undefined }, true); setSelectedId('');
      }}><Trash2 size={14}/></IconButton></>}
    </header>
    {!selected && <div className="actor-motion-library-empty"><Film size={32}/><strong>给角色创建一段动画</strong>
      <span>选一个常用动作开始，或点「新建」自己打关键帧。</span>
      <div className="actor-motion-starters" role="group" aria-label="常用动作">
        {actorMotionStarters.map(item => <button type="button" className="small-button" key={item.id} disabled={cannotAdd} onClick={() => addStarter(item.id)}>{item.name}<span>{item.duration} 秒</span></button>)}
      </div>
    </div>}
    {selected && <>
      <div className="actor-motion-definition-fields"><Field label="名称"><input aria-label="动画名称" disabled={!owned} maxLength={80} value={selected.name} onChange={event => { if (event.target.value.trim()) update({ ...selected, name: event.target.value }); }}/></Field><Field label="时长"><NumberInput aria-label="动画时长（秒）" type="number" disabled={!owned} min={0} step={.1} value={selected.duration} onChange={event => { if (Number.isFinite(event.target.valueAsNumber) && event.target.valueAsNumber >= 0) update(resizeCharacterMotion(selected, event.target.valueAsNumber)); }}/><span className="actor-motion-unit">秒</span></Field><Field label="默认幅度"><NumberInput type="number" aria-label="动画默认幅度" disabled={!owned} step={.1} value={selected.amount} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) update({ ...selected, amount: event.target.valueAsNumber }); }}/></Field></div>
      {!owned && <p className="muted">这是旧关联角色的动画；可复制为本角色的动画后编辑。</p>}
      <CharacterAnimationComposition key={selected.id} project={project} characterId={character.id} motion={selected} assetUrl={assetUrl} readOnly={!owned} onChange={motion => update(motion, true)}/>
    </>}
    {legacyAutomatic && <details className="actor-motion-extra"><summary>旧工程自动播放配置</summary><p className="muted">这个角色仍沿用旧工程的自动播放设置；清除后只播放剧本中明确指定的动画。</p><button type="button" className="small-button" onClick={() => onChange({ defaultActorMotions: character.baseCharacterId ? { enter: false, exit: false } : undefined }, true)}>清除旧自动播放</button></details>}
  </section>;
}

export function ActorMotionClipFields({ project, action, onChange, assetUrl }: { project: Project; action: PlayActorMotion; onChange: (action: PlayActorMotion) => void; assetUrl?: AssetUrl }) {
  const clip = action.motion, definitions = characterActorMotions(project, action.characterId), selected = clip.source === 'preset' ? definitions.find(item => item.id === clip.id) : undefined;
  return <><Field label="角色动画片段"><select value={clip.source === 'inline' ? '' : clip.id} onChange={event => onChange({ ...action, motion: event.target.value ? { source: 'preset', id: event.target.value } : { source: 'inline', duration: 1, curves: {} } })}><option value="">手动关键帧</option>{definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field>
    <div className="field-row"><MotionNumber label="片段时长（秒）" min={0} value={clip.duration} placeholder={String(selected?.duration ?? 1)} onChange={duration => { if (clip.source === 'inline') { if (duration !== undefined) onChange({ ...action, motion: { ...clip, duration } }); } else onChange({ ...action, motion: { ...clip, duration } }); }}/><MotionNumber label="片段幅度" value={clip.amount} placeholder={String(selected?.amount ?? 1)} onChange={amount => onChange({ ...action, motion: { ...clip, amount } })}/></div>
    {selected && !selected.composition && <button type="button" onClick={() => onChange({ ...action, motion: { source: 'inline', duration: clip.duration ?? selected.duration, amount: clip.amount ?? selected.amount, curves: structuredClone(selected.curves) } })}>转为本片段手动帧</button>}
    {selected?.composition && <p className="muted">包含多个对象或片段；在演出时间轴选中后使用「仅改本次」可展开整段。</p>}
    {clip.source === 'inline' && <ActorMotionTimeline project={project} characterId={action.characterId} assetUrl={assetUrl} motion={{ id: '', duration: clip.duration, amount: clip.amount ?? 1, curves: clip.curves }} onChange={curves => onChange({ ...action, motion: { ...clip, curves } })}/>}
    <label className="check-field"><input type="checkbox" checked={action.wait} onChange={event => onChange({ ...action, wait: event.target.checked })}/>等待完成</label></>;
}
