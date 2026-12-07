import type { VisualObject } from '../core/model';
import { visualEasingLabels } from '../core/animation-easing';
import { visualCurveFields, visualDissolve, visualPose, visualVariableModeAtPath, type VisualCurveProperty } from '../core/visual-object';
import { NumberField } from './Inspector';
import { Field } from './components';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';

export function VisualCurvesEditor({ object, onChange, onSeek, start = 0, properties, locked, context = object.instanceId }: { object: VisualObject; onChange: (object: VisualObject, separate?: boolean) => void; onSeek?: (time: number) => void; start?: number; properties?: readonly VisualCurveProperty[]; locked?: ReadonlySet<VisualCurveProperty>; context?: unknown }) {
  const setFrames = (key: VisualCurveProperty, frames: NonNullable<VisualObject['curves']>[VisualCurveProperty], separate = false) => {
    if (locked?.has(key)) return;
    const curves = { ...object.curves };
    if (frames?.length) curves[key] = frames;
    else delete curves[key];
    onChange({ ...object, curves: Object.keys(curves).length ? curves : undefined }, separate);
  };
  const initialValue = (key: VisualCurveProperty) => key === 'dissolveStrength' ? visualDissolve(object, 0) : key === 'rippleStrength' ? object.ripple?.strength ?? .01 : key === 'rippleSpeed' ? object.ripple?.speed ?? 1 : visualPose(object, 0)[key] ?? 1;
  const variableMode = (key: VisualCurveProperty) => {
    const paths: (string | number)[][] = Object.hasOwn(visualPose(object, 0), key) ? [['keyframes', 0, key]] : key === 'dissolveStrength' ? [['dissolve', 'from'], ['dissolve', 'to']] : key === 'rippleStrength' ? [['ripple', 'strength']] : key === 'rippleSpeed' ? [['ripple', 'speed']] : [];
    return paths.map(path => visualVariableModeAtPath(object, path)).find((mode): mode is 'add' | 'fixed' => !!mode);
  };
  return <details className="ui-property-group"><summary>独立属性曲线</summary>
    <p className="muted">启用后覆盖该属性的对象关键帧。时间从对象开始计算，缓动控制到达此帧的过程。</p>
    {(properties ?? Object.keys(visualCurveFields) as VisualCurveProperty[]).filter(key => object.content === 'image' || !key.startsWith('ripple')).map(key => {
      const [label, multiplier] = visualCurveFields[key], frames = object.curves?.[key];
      return <section key={key} aria-label={`${label}曲线`}>
        <Field label={`${label}独立曲线`}><input type="checkbox" disabled={locked?.has(key)} title={locked?.has(key) ? '此属性由变量或蓝图连线控制' : undefined} checked={!!frames?.length} onChange={event => { const mode = variableMode(key); setFrames(key, event.target.checked ? [{ at: 0, value: mode === 'add' ? 0 : initialValue(key), easing: 'linear', ...(mode && { mode }) }] : undefined); }} /></Field>
        {frames?.length ? <PropertyFrameTimeline context={context} frames={frames} duration={object.duration} label={label} start={start} onSeek={onSeek} readOnly={locked?.has(key)} onChange={next => setFrames(key, next, true)} /> : null}
        {frames?.map((frame, index) => <div key={index} className="timeline-keyframe">
          <NumberField label={`${label}帧 ${index + 1} 时间 秒`} disabled={locked?.has(key)} value={frame.at} min={0} step={.1} onChange={at => setFrames(key, frames.map((item, i) => i === index ? { ...item, at: Math.max(0, at) } : item))} />
          <NumberField label={`${label}帧 ${index + 1} 值`} disabled={locked?.has(key)} value={frame.value * multiplier} step={key === 'rippleStrength' ? .001 : 1} onChange={value => setFrames(key, frames.map((item, i) => i === index ? { ...item, value: value / multiplier } : item))} />
          <Field label={`${label}帧 ${index + 1} 缓动`}><select value={frame.easing} disabled={locked?.has(key)} onChange={event => setFrames(key, frames.map((item, i) => i === index ? { ...item, easing: event.target.value as typeof frame.easing } : item))}>
            {Object.entries(visualEasingLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></Field><Field label={`${label}帧 ${index + 1} 取值方式`}><select aria-label={`${label}帧 ${index + 1} 取值方式`} value={frame.mode ?? ''} disabled={locked?.has(key)} onChange={event => setFrames(key, frames.map((item, i) => i === index ? { ...item, mode: event.target.value ? event.target.value as 'add' | 'fixed' : undefined } : item))}><option value="">绝对值（默认）</option><option value="add">叠加</option><option value="fixed">固定</option></select></Field>
          {onSeek && <button onClick={() => onSeek(start + frame.at)}>定位属性帧</button>}
          <button disabled={locked?.has(key)} onClick={() => setFrames(key, frames.filter((_, i) => i !== index))}>删除属性帧</button>
          {frame.at > object.duration && <p className="muted">此帧超出对象持续时间，延长对象后才能播放到此处。</p>}
        </div>)}
        {frames && <button disabled={locked?.has(key) || frames.length >= 64} onClick={() => { const last = [...frames].sort((a, b) => a.at - b.at).at(-1)!; setFrames(key, [...frames, { ...last, at: last.at + 1 }]); }}>添加{label}帧</button>}
      </section>;
    })}
  </details>;
}
