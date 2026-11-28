import { useEffect, useState } from 'react';
import { actorMotionEasings, actorMotionPhaseLabels, actorMotionProperties, characterActorMotions, parseActorMotionSelection, sampleActorMotion, type ActorMotionPhase, type ActorMotionSelection } from '../core/actor-motion';
import { actorCurveProperties } from '../core/actor-animation';
import { characterDisplayPreset, displayPresetPlacement } from '../core/character-presets';
import { effectiveCharacter, makeId, type ActorMotionDefinition, type Character, type Project } from '../core/model';
import { portraitGeometry } from '../core/portrait';
import { projectReferences } from '../core/project-references';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import type { AssetUrl } from './StageEditor';
import './character-motions.css';
import './compact-parameters.css';

const phases = ['enter', 'exit'] as const;
type MotionProperty = keyof typeof actorMotionProperties;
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
    <Field label={label}><select aria-label={label} disabled={disabled} value={value === false ? '__none' : value?.id ?? ''} onChange={event => onChange(event.target.value === '' ? undefined : event.target.value === '__none' ? false : { id: event.target.value })}>
      <option value="">{offerDefault ? `角色默认${fallback ? ` · ${fallback.name}` : character ? ' · 只用过渡' : ''}` : fallback ? `沿用旧关联 · ${fallback.name}` : '未指定 · 只用过渡'}</option>
      <option value="__none">无动画（保留原过渡）</option>
      {value && !active && <option value={value.id}>动画不适用或已不存在 · {value.id}</option>}
      {definitions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></Field>
    {value && active && <div className="field-row compact-parameter-grid"><MotionNumber label={`${label}秒数`} min={0} value={value.duration} placeholder={String(active.duration)} onChange={duration => onChange({ ...value, duration })} /><MotionNumber label={`${label}幅度`} value={value.amount} placeholder={String(active.amount)} onChange={amount => onChange({ ...value, amount })} />{(value.duration !== undefined || value.amount !== undefined) && <button type="button" onClick={() => onChange({ id: value.id })}>还原{label}参数</button>}</div>}
  </div>;
}

export function BlueprintActorMotionFields({ project, characterId, phase, raw, onChange }: { project: Project; characterId?: string; phase: ActorMotionPhase; raw: unknown; onChange: (raw: string) => void }) {
  let value: ActorMotionSelection;
  try { value = parseActorMotionSelection(raw); }
  catch { return <p role="status">角色动画配置无法读取。<button type="button" onClick={() => onChange('')}>还原为角色默认</button></p>; }
  return <ActorMotionField project={project} characterId={characterId} phase={phase} value={value} onChange={next => onChange(next === undefined ? '' : JSON.stringify(next))} />;
}

export function CharacterMotions({ project, character, assetUrl, onChange }: {
  project: Project; character: Character; assetUrl: AssetUrl; onChange: (patch: Partial<Pick<Character, 'actorMotions' | 'defaultActorMotions'>>) => void;
}) {
  const effective = effectiveCharacter(project, character.id)!;
  const definitions = effective.actorMotions ?? [];
  const [selectedId, setSelectedId] = useState(''), [property, setProperty] = useState<MotionProperty>('y');
  const [progress, setProgress] = useState(1), [playing, setPlaying] = useState(false);
  const selected = definitions.find(motion => motion.id === selectedId) ?? definitions[0], duration = selected?.duration;
  useEffect(() => {
    if (!playing) return;
    const started = performance.now();
    let frame = 0;
    const tick = () => {
      const position = duration ? Math.min(1, (performance.now() - started) / (duration * 1000)) : 1;
      setProgress(position);
      if (position < 1) frame = requestAnimationFrame(tick); else setPlaying(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration]);
  const owned = (character.actorMotions ?? []).some(motion => motion.id === selected?.id);
  const update = (motion: ActorMotionDefinition) => onChange({ actorMotions: [...(character.actorMotions ?? []).filter(item => item.id !== motion.id), motion] });
  const create = (phase: ActorMotionPhase, source?: ActorMotionDefinition) => {
    const id = makeId('actor_motion');
    update(source ? { ...source, id, name: Array.from(source.name).slice(0, 75).join('') + '（副本）' } : { id, phase, name: phase === 'enter' ? '从天而降' : '向上离场', duration: .6, amount: 1, curves: { y: phase === 'enter' ? [firstFrame(-.8), lastFrame()] : [firstFrame(), lastFrame(-.8)], ...(phase === 'exit' ? { opacity: [firstFrame(), lastFrame(-1)] } : {}) } });
    setSelectedId(id); setProperty('y'); setProgress(1); setPlaying(false);
  };
  const expression = effective.expressions.find(item => item.id === effective.defaultExpressionId) ?? effective.expressions[0];
  const image = expression && portraitGeometry(project.assets.find(asset => asset.id === expression.assetId), project.width, project.height);
  const anchor = expression && displayPresetPlacement(project, character.id, expression.id, characterDisplayPreset(project, character.id)?.id ?? 'center');
  const pose = anchor && selected && sampleActorMotion({ ...anchor, rotation: 0, opacity: 1 }, selected, progress);
  const frames = selected?.curves[property] ?? [];
  const updateFrames = (next: typeof frames) => {
    if (!selected) return;
    const curves = { ...selected.curves };
    if (next.length) curves[property] = next; else delete curves[property];
    update({ ...selected, curves });
  };
  const cannotAdd = (character.actorMotions?.length ?? 0) >= 64;
  const used = selected && projectReferences(project).some(ref => ref.kind === 'actorMotion' && ref.role === 'use' && ref.id === selected.id);
  return <section className="character-setting-card actor-motion-library compact-parameters" aria-label="角色动画"><h3>角色动画</h3>
    <p className="muted">位移、缩放和旋转以执行时的角色站位为基准。命名动画替代同阶段的过渡；表情切换仍用原有过渡。选择动画的每次使用可覆盖秒数和幅度。</p>
    <div className="field-row"><button type="button" disabled={cannotAdd} onClick={() => create('enter')}>新建入场动画</button><button type="button" disabled={cannotAdd} onClick={() => create('exit')}>新建离场动画</button></div>
    {phases.map(phase => <ActorMotionField key={phase} project={project} characterId={character.id} phase={phase} label={`默认${actorMotionPhaseLabels[phase]}`} offerDefault={false} value={character.defaultActorMotions?.[phase]} onChange={value => {
      const next = { ...character.defaultActorMotions, [phase]: value };
      if (value === undefined) delete next[phase];
      onChange({ defaultActorMotions: Object.keys(next).length ? next : undefined });
    }} />)}
    {selected && <>
      <Field label="编辑角色动画"><select aria-label="编辑角色动画" value={selected.id} onChange={event => { setSelectedId(event.target.value); setPlaying(false); setProgress(1); }}>{definitions.map(item => <option key={item.id} value={item.id}>{actorMotionPhaseLabels[item.phase]} · {item.name}</option>)}</select></Field>
      <div className="field-row"><button type="button" disabled={cannotAdd} onClick={() => create(selected.phase, selected)}>复制为新动画</button><button type="button" disabled={!owned || !!used} title={used ? '动画仍被引用，先解除引用才能删除' : undefined} onClick={() => {
        const next = character.actorMotions?.filter(item => item.id !== selected.id);
        onChange({ actorMotions: next?.length ? next : undefined }); setSelectedId('');
      }}>删除所选动画</button></div>
      {!owned && <p className="muted">这是旧关联角色的动画；可复制为本角色的动画后编辑。</p>}
      <div className="actor-motion-preview" aria-label="角色动画预览" style={{ aspectRatio: `${project.width}/${project.height}` }}>
        {expression && image && pose && <img src={assetUrl(expression.assetId)} alt={character.name} style={{ width: `${image.width * Math.abs(pose.scale) / project.width * 100}%`, height: `${image.height * Math.abs(pose.scale) / project.height * 100}%`, left: `${pose.x * 100}%`, top: `${pose.y * 100}%`, opacity: pose.opacity, transform: `translate(-50%, -100%) rotate(${pose.rotation}deg) scale(${pose.scale < 0 ? -1 : 1})` }} />}
      </div>
      <div className="field-row"><button type="button" disabled={playing} onClick={() => { setProgress(0); setPlaying(true); }}>播放角色动画</button><input aria-label="角色动画预览进度" type="range" min={0} max={1} step={.001} value={progress} onChange={event => { setPlaying(false); setProgress(event.target.valueAsNumber); }} /></div>
      {owned && <>
        <div className="compact-parameter-wide"><Field label="动画名称" layout="stacked"><input aria-label="动画名称" maxLength={80} value={selected.name} onChange={event => { if (event.target.value.trim()) update({ ...selected, name: event.target.value }); }} /></Field></div>
        <div className="field-row"><MotionNumber label="动画时长（秒）" min={0} value={selected.duration} onChange={value => { if (value !== undefined) update({ ...selected, duration: value }); }} /><MotionNumber label="动画默认幅度" value={selected.amount} onChange={value => { if (value !== undefined) update({ ...selected, amount: value }); }} /></div>
        <Field label="关键帧属性"><select aria-label="动画关键帧属性" value={property} onChange={event => setProperty(event.target.value as MotionProperty)}>{actorCurveProperties.map(item => <option key={item} value={item}>{actorMotionProperties[item]}</option>)}</select></Field>
        <p className="muted">进度 0% 为开始，100% 为完成。最后一帧的值会保留到入场后；将其设为 0 会落到指定站位。</p>
        {frames.map((frame, index) => <div className="actor-motion-key compact-parameter-grid" key={index}>
          <MotionNumber label={`${index + 1} · 进度（%）`} min={0} step={1} value={frame.at * 100} onChange={value => { if (value !== undefined && value <= 100) updateFrames(frames.map((item, itemIndex) => itemIndex === index ? { ...item, at: value / 100 } : item)); }} />
          <MotionNumber label={actorMotionProperties[property]} value={frame.value * (property === 'rotation' ? 1 : 100)} onChange={value => { if (value !== undefined && Number.isFinite(value)) updateFrames(frames.map((item, itemIndex) => itemIndex === index ? { ...item, value: value / (property === 'rotation' ? 1 : 100) } : item)); }} />
          <Field label="缓动"><select aria-label={`关键帧 ${index + 1} 缓动`} value={frame.easing} onChange={event => updateFrames(frames.map((item, itemIndex) => itemIndex === index ? { ...item, easing: event.target.value as typeof frame.easing } : item))}>{Object.entries(actorMotionEasings).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          <button type="button" aria-label={`删除关键帧 ${index + 1}`} onClick={() => updateFrames(frames.filter((_, itemIndex) => itemIndex !== index))}>删除</button>
        </div>)}
        <button type="button" disabled={frames.length >= 64 || frames.some(frame => Math.abs(frame.at - progress) < 1e-8)} onClick={() => updateFrames([...frames, { ...firstFrame(), at: progress }].sort((left, right) => left.at - right.at))}>在预览进度添加关键帧</button>
      </>}
    </>}
  </section>;
}
