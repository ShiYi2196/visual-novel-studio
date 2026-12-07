import { VisualTransitionsEditor } from './VisualTransitionsEditor';
import { SharedColorInput } from './SharedColorPicker';
import { AssetReferenceInput } from './AssetReferenceInput';
import type { Project, VisualObject } from '../core/model';
import { TextMotionFields } from './TextMotionFields';
import { KeyframeEditor, NumberField } from './Inspector';
import { Field } from './components';
import { VisualCurvesEditor } from './VisualCurvesEditor';
import { createVisualObject, retimeVisualObject, visualVariableModeAtPath, type VisualCurveProperty, type VisualTransformProperty } from '../core/visual-object';
import { CompositionTimeline } from './CompositionTimeline';
import { ParticleInspector } from './ParticleInspector';
import { ImageTransformFields } from './ImageTransformFields';
import { canonicalImageVisual, imageTransform } from '../core/image-transform';
import { isSimpleMediaVisual, mediaLifetime, mediaLifetimeNames, withMediaLifetime, type MediaLifetime } from '../core/media-command';
import { VisualTextAppearanceFields } from './VisualTextAppearanceFields';
import { TimelineVariableField, type TimelineVariableActionFor } from './TimelineVariableLabel';
import { NumberInput } from './NumberInput';
import { dissolveFieldLabels, visualEffectVariableBlockReason } from '../core/visual-effect-variables';
import { editPoseKeyframe } from '../core/timeline-keyframe-edit';
import { PoseKeyframeHeading } from './PoseKeyframeHeading';

export function VisualObjectEditor({ project, object, onChange, onSeek, onOpenObject, start = 0, trackLayer = false, effectsOnly = false, textAppearanceInBasics = false, lockedPose, lockedEffectCurves, boundEffects, variableAction, computed }: { project: Project; object: VisualObject; onChange: (object: VisualObject, separate?: boolean) => void; onSeek?: (time: number) => void; onOpenObject?: (instanceId: string) => void; start?: number; trackLayer?: boolean; effectsOnly?: boolean; lockedPose?: ReadonlySet<VisualTransformProperty>; lockedEffectCurves?: ReadonlySet<VisualCurveProperty>; boundEffects?: ReadonlySet<'dissolve' | 'ripple'>; variableAction?: TimelineVariableActionFor; computed?: ReadonlySet<string>; /** The caller already exposes the complete static text appearance in its basic tab. */ textAppearanceInBasics?: boolean }) {
  const scaleTiming = !!object.retimeOnDuration;
  const simpleImage = object.content === 'image' && isSimpleMediaVisual(object) ? canonicalImageVisual(project, object) : undefined;
  const simpleText = object.content === 'text' && isSimpleMediaVisual(object);
  const lockedCurves = new Set<VisualCurveProperty>();
  for (const key of lockedPose ?? []) lockedCurves.add(key);
  for (const key of lockedEffectCurves ?? []) lockedCurves.add(key);
  const dissolveBound = boundEffects?.has('dissolve'), rippleBound = boundEffects?.has('ripple');
  const effectNumber = (key: string, label: string, value: number, onEdit: (value: number) => void, step: number, min?: number, max?: number) => <TimelineVariableField key={key} fieldKey={key} variableAction={variableAction} label={label}><NumberInput aria-label={label} value={Number(value.toPrecision(15))} min={min} max={max} step={step} disabled={computed?.has('object_' + key) || !!visualEffectVariableBlockReason(object, key, visualVariableModeAtPath(object, key.split('_')))} onChange={event => onEdit(event.target.valueAsNumber)} /></TimelineVariableField>;
  let time = start;
  return <section aria-label="演出对象属性">
    {!effectsOnly && object.content === 'group' && <details open className="ui-property-group"><summary>组合内容</summary>
      <p className="muted">子对象的位置和尺寸相对于组合矩形，组合曲线作用于合成后的整体画面。</p>
      <CompositionTimeline object={object} onChange={onChange} onSeek={onSeek} onOpenObject={onOpenObject} start={start} />
      {(object.children ?? []).map((child, index) => <details key={child.instanceId}><summary>{child.name}</summary>
        <NumberField label="子对象开始 秒" value={child.startAt ?? 0} min={0} step={.1} onChange={value => onChange({ ...object, children: object.children!.map((item, i) => i === index ? { ...item, startAt: Math.max(0, value) } : item) })} />
        <VisualObjectEditor project={project} object={child} start={start + (child.startAt ?? 0)} onSeek={onSeek} onOpenObject={onOpenObject} onChange={next => onChange({ ...object, children: object.children!.map((item, i) => i === index ? next : item) })} />
        <button onClick={() => onChange({ ...object, children: object.children!.filter((_, i) => i !== index) })}>移除子对象</button>
      </details>)}
      {(['image', 'video', 'text', 'particles', 'solid', 'group'] as const).map(content => <button key={content} disabled={(object.children?.length ?? 0) >= 128} onClick={() => { const child = createVisualObject(content, content === 'image' ? project.assets.find(a => a.kind === 'image')?.id : content === 'video' ? project.assets.find(a => a.kind === 'video')?.id : undefined); child.duration = object.duration; onChange({ ...object, children: [...(object.children ?? []), child] }); }}>添加{({ image: '图片', video: '视频', text: '文字', particles: '粒子', solid: '色块', group: '组合' })[content]}子对象</button>)}
    </details>}
    {!effectsOnly && <><Field label="对象名称"><input value={object.name} onChange={event => onChange({ ...object, name: event.target.value })} /></Field>
    {object.persistent !== undefined && <Field label="对象 ID" hint="隐藏此对象时，填写这个 ID。"><input value={object.instanceId} readOnly /></Field>}
    <Field label="修改时长时同比缩放动画"><input type="checkbox" checked={scaleTiming} onChange={event => onChange({ ...object, retimeOnDuration: event.target.checked })} /></Field>
    {object.content === 'image' && <Field label="显示范围"><select aria-label="图片显示范围" value={mediaLifetime(object)} onChange={event => onChange(withMediaLifetime(object, event.target.value as MediaLifetime))}>{Object.entries(mediaLifetimeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>}
    {(object.content !== 'image' || mediaLifetime(object) === 'duration') && <NumberField label="对象持续秒数" value={object.duration} min={0} step={.1} onChange={duration => onChange({ ...(scaleTiming ? retimeVisualObject(object, Math.max(0, duration)) : { ...object, duration: Math.max(0, duration), retimeBasisDuration: undefined }), ...(object.persistent !== undefined ? { persistent: duration <= 0, ...(duration <= 0 ? { wait: false } : {}) } : {}) })} />}
    {object.persistent && <p className="muted">{object.lifetime === 'line' ? '仅本句显示，推进台词后按离场设置隐藏。' : '持续显示，直到隐藏对象或切换背景。'}</p>}
    <Field label="等待显示结束"><input type="checkbox" checked={object.wait && !object.persistent && object.duration > 0} disabled={!!object.persistent || object.duration === 0} onChange={event => onChange({ ...object, wait: event.target.checked })} /></Field>
    {scaleTiming && !object.persistent && object.duration === 0 && object.retimeBasisDuration && <p className="muted">当前不显示此对象；重新设置正时长时，将按原 {object.retimeBasisDuration} 秒的动画比例恢复。</p>}
    <VisualTransitionsEditor value={object.visualTransitions} wait={object.transitionWait} onChange={visualTransitions => onChange({ ...object, visualTransitions })} onWaitChange={transitionWait => onChange({ ...object, transitionWait })} />
    {!trackLayer && <NumberField label="对象层级" value={object.layer} onChange={layer => onChange({ ...object, layer: Math.round(layer) })} />}
    {simpleText && <div className="field-row">{(['x', 'y'] as const).map(key => <NumberField key={key} label={key === 'x' ? '文字横向位置 %' : '文字纵向位置 %'} value={object.keyframes[0][key] * 100} onChange={value => onChange({ ...object, keyframes: [{ ...object.keyframes[0], [key]: value / 100 }] })} />)}</div>}
    {simpleImage ? <ImageTransformFields value={imageTransform(simpleImage)} onChange={value => onChange({ ...simpleImage, keyframes: [{ ...simpleImage.keyframes[0], ...value }] })} /> : <div className="field-row">{(['width', 'height'] as const).map(key => <NumberField key={key} label={key === 'width' ? '对象宽度 %' : '对象高度 %'} value={object[key] * 100} step={1} onChange={value => { if (value > 0) onChange({ ...object, [key]: value / 100 }); }} />)}</div>}
    {object.content === 'image' && <Field label="对象图片"><AssetReferenceInput project={project} kind="image" label="对象图片" value={object.assetId} empty="选择图片" onChange={value => onChange({ ...object, assetId: value })} /></Field>}
    {object.content === 'video' && <><Field label="对象视频"><AssetReferenceInput project={project} kind="video" label="对象视频" value={object.assetId} empty="选择视频" onChange={value => onChange({ ...object, assetId: value, sourceDuration: value === object.assetId ? object.sourceDuration : undefined, mediaOffset: 0 })} /></Field><div className="field-row"><NumberField label="视频入点 秒" value={object.mediaOffset ?? 0} min={0} step={.1} onChange={value => onChange({ ...object, mediaOffset: Math.max(0, Math.min(Math.max(0, (object.sourceDuration ?? Infinity) - .05), value)) })} /><NumberField label="视频音量 %" value={(object.volume ?? 1) * 100} min={0} max={100} step={1} onChange={value => onChange({ ...object, volume: Math.max(0, Math.min(1, value / 100)) })} /></div><div className="field-row"><NumberField label="视频淡入 秒" value={object.fadeIn ?? 0} min={0} max={object.duration} step={.1} onChange={value => onChange({ ...object, fadeIn: Math.max(0, Math.min(object.duration, value)) })} /><NumberField label="视频淡出 秒" value={object.fadeOut ?? 0} min={0} max={object.duration} step={.1} onChange={value => onChange({ ...object, fadeOut: Math.max(0, Math.min(object.duration, value)) })} /></div><Field label="视频静音"><input type="checkbox" checked={object.muted ?? false} onChange={event => onChange({ ...object, muted: event.target.checked })} /></Field></>}
    {object.content === 'video' && <Field label="视频循环"><input type="checkbox" checked={object.loop ?? false} onChange={event => onChange({ ...object, loop: event.target.checked })} /></Field>}
    {(object.content === 'image' || object.content === 'video') && <Field label={object.content === 'video' ? '视频适配' : '图片适配'}><select value={object.imageFit ?? 'stretch'} onChange={event => onChange({ ...object, imageFit: event.target.value as VisualObject['imageFit'] })}><option value="stretch">拉伸填满</option><option value="contain">完整显示</option><option value="cover">等比铺满</option></select></Field>}
    {object.content === 'image' && <Field label="图片垂直对齐"><select value={object.imageAlign ?? 'center'} onChange={event => onChange({ ...object, imageAlign: event.target.value as VisualObject['imageAlign'] })}><option value="top">顶部</option><option value="center">居中</option><option value="bottom">底部</option></select></Field>}
    </>}
    {(object.content === 'text' || object.glyphParticles?.source === 'text') && !textAppearanceInBasics && <VisualTextAppearanceFields project={project} object={object} includeContent={!effectsOnly} typographyOnly={object.content === 'particles'} onChange={patch => onChange({ ...object, ...patch })} />}
    {effectsOnly && variableAction && <VisualTransitionsEditor variableAction={variableAction} computed={computed} value={object.visualTransitions} onChange={visualTransitions => onChange({ ...object, visualTransitions })} />}
    {object.content === 'text' && <TextMotionFields motion={object.textMotion} variableAction={variableAction} computed={computed} onChange={textMotion => onChange({ ...object, textMotion })} />}
    {!effectsOnly && ['solid', 'group'].includes(object.content) && <Field label="对象颜色"><SharedColorInput label="对象颜色" hexLabel="对象颜色" value={object.color} allowAlpha={false} revision={`${project.id}/${object.instanceId}`} onChange={color => onChange({ ...object, color }, true)} /></Field>}
    {!effectsOnly && object.content === 'particles' && <ParticleInspector key={object.instanceId} project={project} object={object} onChange={onChange} />}
    <details className="ui-property-group"><summary>遮罩与消散</summary>
      <TimelineVariableField label="透明度遮罩" fieldKey="maskAssetId" variableAction={variableAction}><AssetReferenceInput project={project} kind="image" label="透明度遮罩" disabled={computed?.has('object_maskAssetId')} value={object.maskAssetId} empty="无遮罩" onChange={value => onChange({ ...object, maskAssetId: value })} /></TimelineVariableField>
      <Field label="启用笔触消散"><input type="checkbox" checked={!!object.dissolve} disabled={dissolveBound} title={dissolveBound ? '先解除消散属性的关联' : undefined} onChange={event => onChange({ ...object, dissolve: event.target.checked ? { start: object.duration * .4, end: object.duration * .9, from: 1, to: -1 } : undefined })} /></Field>
      {object.dissolve && (['start', 'end', 'from', 'to'] as const).map(key => effectNumber('dissolve_' + key, dissolveFieldLabels[key], object.dissolve![key], value => onChange({ ...object, dissolve: { ...object.dissolve!, [key]: value } }), .1, key === 'start' || key === 'end' ? 0 : -1, key === 'from' || key === 'to' ? 1 : undefined))}
    </details>
    {object.content === 'image' && <details className="ui-property-group"><summary>背景波动</summary><Field label="启用背景波动"><input type="checkbox" checked={!!object.ripple} disabled={rippleBound} title={rippleBound ? '先解除波动属性的关联' : undefined} onChange={event => onChange({ ...object, ripple: event.target.checked ? { strength: .01, speed: 1 } : undefined })} /></Field>{object.ripple && <>{effectNumber('ripple_strength', '波动强度', object.ripple.strength, strength => onChange({ ...object, ripple: { ...object.ripple!, strength } }), .001, 0, 1)}{effectNumber('ripple_speed', '波动速度', object.ripple.speed, speed => onChange({ ...object, ripple: { ...object.ripple!, speed } }), .1)}</>}</details>}
    <VisualCurvesEditor context={project} object={object} locked={lockedCurves} onChange={onChange} onSeek={onSeek} start={start} />
    <details className="ui-property-group" data-pose-keyframe-list=""><summary>整帧动画</summary>{object.keyframes.map((frame, index) => { time += frame.duration; const at = time; return <details key={index} className="timeline-keyframe"><PoseKeyframeHeading context={project} frames={object.keyframes} index={index} start={start} maxTime={object.duration} label={'对象关键帧 ' + (index + 1)} change={keyframes => onChange({ ...object, keyframes }, true)} seek={onSeek} />{onSeek && <button onClick={() => onSeek(at)}>定位对象帧</button>}<KeyframeEditor frame={frame} locked={lockedPose} onChange={next => onChange({ ...object, keyframes: object.keyframes.map((item, i) => i === index ? next : item) })} /><button disabled={object.keyframes.length <= 1} onClick={() => { const result = editPoseKeyframe(object.keyframes, index, { kind: 'delete' }); if (result) onChange({ ...object, keyframes: result.frames }, true); }}>删除对象帧</button></details>; })}
    <button disabled={object.keyframes.length >= 32} onClick={() => onChange({ ...object, keyframes: [...object.keyframes, { ...object.keyframes.at(-1)!, duration: 1 }] })}>添加对象关键帧</button></details>
  </section>;
}
