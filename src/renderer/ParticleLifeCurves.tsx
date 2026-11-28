import { useState } from 'react';
import { Activity, Plus, Trash2 } from 'lucide-react';
import type { VisualObject } from '../core/model';
import { visualCurve } from '../core/visual-object';
import { NumberField } from './Inspector';
import { Field, IconButton } from './components';
import { ParticleModule } from './ParticleModule';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';

const channels = { size: '粒子大小', opacity: '粒子不透明度', speed: '粒子速度', red: '粒子红色通道', green: '粒子绿色通道', blue: '粒子蓝色通道', forceX: '粒子横向加速度', forceY: '粒子纵向加速度' } as const;
type Channel = keyof typeof channels;
type Carrier = NonNullable<VisualObject['particles']>;
type Frames = NonNullable<NonNullable<Carrier['lifeCurves']>[Channel]>;

const easingLabels = { linear: '线性', ease: '缓入缓出', easein: '缓入', easeout: '缓出', outquad: '二次缓出' } as const;

function curvePlot(frames: Frames) {
  const span = Math.max(1, ...frames.map(frame => Math.abs(frame.value)));
  const scaled = frames.map(frame => ({ ...frame, value: frame.value / span }));
  const low = Math.min(...scaled.map(frame => frame.value)), high = Math.max(...scaled.map(frame => frame.value));
  const positions = [...new Set([...Array.from({ length: 33 }, (_, index) => index / 32), ...frames.map(frame => frame.at)])].sort((left, right) => left - right);
  return positions.map(at => `${at * 100},${high > low ? 22 - 20 * (visualCurve({ curves: { x: scaled } }, 'x', at, 0) - low) / (high - low) : 12}`).join(' ');
}

export function ParticleLifeCurves({ object, onChange }: { object: VisualObject; onChange: (object: VisualObject) => void }) {
  const [channel, selectChannel] = useState<Channel>('size');
  const emitter = object.particles, glyph = object.glyphParticles;
  const curves: Carrier['lifeCurves'] = glyph ? glyph.lifeCurves : emitter?.lifeCurves;
  if (!glyph && !emitter) return null;

  const labels = { ...channels, size: glyph ? '字形粒子大小倍率' : channels.size };
  const available = (Object.keys(labels) as Channel[]).filter(key => !glyph || key !== 'speed');
  const key = glyph && channel === 'speed' ? 'size' : channel, label = labels[key];
  const frames = curves?.[key];
  const enabled = available.filter(property => curves?.[property]?.length).length;
  const set = (nextFrames?: Frames) => {
    const nextCurves = { ...curves };
    if (nextFrames?.length) nextCurves[key] = nextFrames;
    else delete nextCurves[key];
    const lifeCurves = Object.keys(nextCurves).length ? nextCurves : undefined;
    if (glyph) onChange({ ...object, glyphParticles: { ...glyph, lifeCurves } });
    else if (emitter) onChange({ ...object, particles: { ...emitter, lifeCurves } });
  };
  const colorChannel = ['red', 'green', 'blue'].indexOf(key);
  const color = colorChannel >= 0 ? Number.parseInt(object.color.slice(1 + colorChannel * 2, 3 + colorChannel * 2), 16) : 0;
  const initial = key === 'size' ? glyph ? 1 : emitter!.size : key === 'opacity' ? 1 : key === 'speed' ? emitter!.speed : color;
  const final = key === 'size' ? glyph ? 1 : emitter!.endSize : key === 'opacity' && !glyph ? 0 : initial;
  const editFrame = (index: number, patch: Partial<Frames[number]>) => set(frames?.map((frame, offset) => offset === index ? { ...frame, ...patch } : frame));
  return <ParticleModule id="lifetime" title="粒子寿命曲线" icon={Activity} summary={enabled ? `启用 ${enabled} 项` : '未启用'}>
    <Field label="寿命曲线属性"><select value={key} onChange={event => selectChannel(event.target.value as Channel)}>
      {available.map(property => <option key={property} value={property}>{labels[property]}{curves?.[property]?.length ? ' · 已启用' : ''}</option>)}
    </select></Field>
    <Field label={`${label}寿命曲线`}><input type="checkbox" checked={!!frames?.length} onChange={event => set(event.target.checked ? [{ at: 0, value: initial, easing: 'linear' }, { at: 1, value: final, easing: 'linear' }] : undefined)} /></Field>
    {frames?.length ? <>
      <svg className="particle-curve-plot" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline points={curvePlot(frames)} vectorEffect="non-scaling-stroke" /></svg>
      <PropertyFrameTimeline frames={frames} duration={1} maxTime={1} start={0} unit="寿命比例" label={label} onChange={set} />
      <div className="particle-curve-keys">{frames.map((frame, index) => <div className="particle-curve-key" key={index}>
        <div className="particle-curve-key-heading"><span>帧 {index + 1}</span><IconButton title={`删除${label}帧 ${index + 1}`} onClick={() => set(frames.filter((_, offset) => index !== offset))}><Trash2 size={13} /></IconButton></div>
        <div className="particle-fields">
          <NumberField label={`${label}帧 ${index + 1} 寿命比例`} value={frame.at} min={0} max={1} step={.05} onChange={at => editFrame(index, { at })} />
          <NumberField label={`${label}帧 ${index + 1} 数值`} value={frame.value} step={colorChannel >= 0 ? 1 : .1} onChange={value => editFrame(index, { value })} />
        </div>
        <Field label={`${label}帧 ${index + 1} 缓动`}><select value={frame.easing} onChange={event => editFrame(index, { easing: event.target.value as typeof frame.easing })}>{Object.entries(easingLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      </div>)}</div>
      <button type="button" className="text-button particle-curve-add" disabled={frames.length >= 64} onClick={() => set([...frames, { at: .5, value: frames[0].value, easing: 'linear' }])}><Plus size={14} />添加{label}帧</button>
    </> : null}
  </ParticleModule>;
}
