import { visualPose, type VisualClipPatch, type VisualTransformProperty, visualPropertyAnimated } from '../core/visual-object';
import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react';
import { effectiveCharacter, type Project, type VisualObject } from '../core/model';
import { AssetReferenceInput } from './AssetReferenceInput';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { useEffect, useMemo, useRef, useState } from 'react';
import { readVideoDuration } from './audio-metadata';
import type { AssetUrl } from './StageEditor';
import { VisualTextAppearanceFields, type VisualTextEffectProperty } from './VisualTextAppearanceFields';
import { TimelineVariableField, type TimelineVariableActionFor } from './TimelineVariableLabel';

const poseFields = [['x', '水平位置 %', 100], ['y', '垂直位置 %', 100], ['scale', '缩放 %', 100], ['scaleX', '缩放 X %', 100], ['scaleY', '缩放 Y %', 100], ['rotation', '旋转 °', 1], ['opacity', '不透明度 %', 100]] as const;

export function TimelineVisualClipEditor({ project, object, linked, lockedPose, variableAction, assetUrl, onChange, onTextEffectChange, time = 0, keyframesEnabled = true, onPoseChange, onToggleKeyframe, onSeek }: { project: Project; object: VisualObject; linked: Set<string>; lockedPose?: ReadonlySet<VisualTransformProperty>; variableAction: TimelineVariableActionFor; assetUrl?: AssetUrl; onChange: (patch: VisualClipPatch) => void; onTextEffectChange?: (key: VisualTextEffectProperty, value: number | string) => void; time?: number; keyframesEnabled?: boolean; onPoseChange?: (key: VisualTransformProperty, value: number) => void; onToggleKeyframe?: (key: VisualTransformProperty) => void; onSeek?: (time: number) => void }) {
  const pending = useRef<AbortController | undefined>(undefined);
  const assetAction = variableAction('assetId');
  const assetIsLocal = !!assetAction && !assetAction.disabled;
  const current = useRef({ object, linked, assetIsLocal }); current.current = { object, linked, assetIsLocal };
  const [notice, setNotice] = useState('');
  useEffect(() => () => pending.current?.abort(), []);
  const changeVideo = async (assetId?: string) => {
    pending.current?.abort(); const controller = new AbortController(); pending.current = controller;
    if (!assetId || !assetUrl) { onChange({ assetId, sourceDuration: undefined, mediaOffset: 0 }); return; }
    try {
      setNotice('正在读取视频时长…');
      const sourceDuration = await readVideoDuration(assetUrl(assetId) ?? '', controller.signal);
      if (current.current.object.instanceId !== object.instanceId || current.current.object.assetId !== object.assetId || current.current.linked.has('object_assetId') || current.current.assetIsLocal !== assetIsLocal) { setNotice('片段已修改，请重新选择素材。'); return; }
      onChange({ assetId, sourceDuration, mediaOffset: 0 }); setNotice('');
    } catch (error) { if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : String(error)); }
  };
  const first = visualPose(object, Math.max(0, Math.min(object.duration, time)));
  const character = useMemo(() => object.characterId ? effectiveCharacter(project, object.characterId) : undefined, [project, object.characterId]);
  const poseRows = useMemo(() => poseFields.filter(([key]) => key === 'scale' ? object.content !== 'image' || object.keyframes.some(frame => frame.scale !== 1) || !!object.curves?.scale : key !== 'scaleX' && key !== 'scaleY' || object.content === 'image').map(([key, label, factor]) => ({ key, label, factor, frames: [...(object.curves?.[key] ?? [])].sort((first, second) => first.at - second.at) })), [object.content, object.keyframes, object.curves]);
  const expression = character?.expressions.find(item => item.id === object.expressionId) ?? character?.expressions.find(item => item.id === character.defaultExpressionId) ?? character?.expressions[0];
  const characterImage = object.content === 'image' && !!object.characterId;
  const expressionName = (characterName: string, expressionLabel?: string) => `角色 · ${characterName}${expressionLabel ? ` · ${expressionLabel}` : ''}`;
  const displayed = (value: number) => Math.round(value * 100) / 100;
  return <div className="timeline-clip-basics">
    {characterImage && <fieldset disabled={linked.has('object_assetId')}><Field label="角色"><select aria-label="角色图片角色" value={object.characterId ?? ''} onChange={event => {
      const next = effectiveCharacter(project, event.target.value), nextExpression = next?.expressions.find(item => item.id === next.defaultExpressionId) ?? next?.expressions[0];
      if (next && nextExpression) onChange({ characterId: next.id, expressionId: nextExpression.id, assetId: nextExpression.assetId, name: expressionName(next.name, nextExpression.name) });
    }}>{project.characters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field></fieldset>}
    {characterImage && character && <fieldset disabled={linked.has('object_assetId')}><Field label="表情"><select aria-label="角色图片表情" value={expression?.id ?? ''} onChange={event => {
      const next = character.expressions.find(item => item.id === event.target.value);
      if (next) onChange({ expressionId: next.id, assetId: next.assetId, name: expressionName(character.name, next.name) });
    }}>{character.expressions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field></fieldset>}
    {object.content === 'image' && !characterImage && <fieldset disabled={linked.has('object_assetId')}><TimelineVariableField label="图片素材" fieldKey="assetId" variableAction={variableAction}><AssetReferenceInput project={project} kind="image" compact label="片段图片素材" value={object.assetId} empty="选择图片" onChange={assetId => onChange({ assetId })} /></TimelineVariableField></fieldset>}
    {object.content === 'video' && <fieldset disabled={linked.has('object_assetId')}><TimelineVariableField label="视频素材" fieldKey="assetId" variableAction={variableAction}><AssetReferenceInput project={project} kind="video" compact label="片段视频素材" value={object.assetId} empty="选择视频" onChange={assetId => void changeVideo(assetId)} /></TimelineVariableField></fieldset>}
    {object.content === 'video' && notice && <p role="status">{notice}</p>}
    {object.content === 'video' && <div className="timeline-media-editing"><div className="field-row">
      <TimelineVariableField label="素材入点 秒" fieldKey="mediaOffset" variableAction={variableAction}><NumberInput aria-label="视频素材入点" disabled={linked.has('object_mediaOffset')} min={0} max={Math.max(0, (object.sourceDuration ?? Infinity) - .05)} step={.1} value={object.mediaOffset ?? 0} onChange={event => onChange({ mediaOffset: Math.max(0, Math.min(Math.max(0, (object.sourceDuration ?? Infinity) - .05), Number(event.target.value) || 0)) })} /></TimelineVariableField>
      <TimelineVariableField label="音量 %" fieldKey="volume" variableAction={variableAction}><NumberInput aria-label="视频音量" disabled={linked.has('object_volume')} min={0} max={100} step={1} value={(object.volume ?? 1) * 100} onChange={event => onChange({ volume: Math.max(0, Math.min(1, (Number(event.target.value) || 0) / 100)) })} /></TimelineVariableField>
    </div><div className="field-row">{(['fadeIn', 'fadeOut'] as const).map(key => <TimelineVariableField key={key} label={key === 'fadeIn' ? '淡入 秒' : '淡出 秒'} fieldKey={key} variableAction={variableAction}><NumberInput aria-label={key === 'fadeIn' ? '视频淡入秒数' : '视频淡出秒数'} disabled={linked.has('object_' + key)} min={0} max={object.duration} step={.1} value={object[key] ?? 0} onChange={event => onChange({ [key]: Math.max(0, Math.min(object.duration, Number(event.target.value) || 0)) })} /></TimelineVariableField>)}</div>
    {object.sourceDuration !== undefined && <p className="muted">原视频 {object.sourceDuration.toFixed(2)} 秒 · 使用 {(object.mediaOffset ?? 0).toFixed(2)}–{Math.min(object.sourceDuration, (object.mediaOffset ?? 0) + object.duration).toFixed(2)} 秒</p>}
    <TimelineVariableField label="视频静音" fieldKey="muted" variableAction={variableAction}><input aria-label="视频静音" type="checkbox" disabled={linked.has('object_muted')} checked={object.muted ?? false} onChange={event => onChange({ muted: event.target.checked })} /></TimelineVariableField></div>}
    {(object.content === 'text' || object.glyphParticles?.source === 'text') && <VisualTextAppearanceFields project={project} object={object} variant="clip" typographyOnly={object.content === 'particles'} linked={linked} variableAction={variableAction} onChange={onChange} onEffectChange={onTextEffectChange} />}
    {object.content === 'solid' && <TimelineVariableField label="色块颜色" fieldKey="color" variableAction={variableAction}><input aria-label="片段颜色" type="color" disabled={linked.has('object_color')} value={object.color} onChange={event => onChange({ color: event.target.value })} /></TimelineVariableField>}
    {[...linked].some(key => key.startsWith('object_')) && <p className="muted">灰色属性的值由蓝图连线提供。</p>}
    <details open className="ui-property-group"><summary>画面与变换</summary>
      {object.content !== 'image' && <div className="field-row">{(['width', 'height'] as const).map(key => <TimelineVariableField key={key} label={key === 'width' ? '宽度 %' : '高度 %'} fieldKey={key} variableAction={variableAction}><NumberInput value={displayed(object[key] * 100)} step={1} disabled={linked.has('object_' + key)} onChange={event => onChange({ [key]: Math.max(.001, Math.min(4, event.target.valueAsNumber / 100)) })} /></TimelineVariableField>)}</div>}
      {(object.content === 'image' || object.content === 'video') && <TimelineVariableField fieldKey="imageFit" variableAction={variableAction} label={object.content === 'video' ? '视频适配' : '图片适配'}><select aria-label={object.content === 'video' ? '片段视频适配' : '片段图片适配'} disabled={linked.has('object_imageFit')} value={object.imageFit ?? 'stretch'} onChange={event => onChange({ imageFit: event.target.value as VisualObject['imageFit'] })}><option value="contain">完整显示</option><option value="cover">等比铺满</option><option value="stretch">拉伸填满</option></select></TimelineVariableField>}
      {object.content === 'image' && <TimelineVariableField fieldKey="imageAlign" variableAction={variableAction} label="图片垂直对齐"><select aria-label="片段图片垂直对齐" disabled={linked.has('object_imageAlign')} value={object.imageAlign ?? 'center'} onChange={event => onChange({ imageAlign: event.target.value as VisualObject['imageAlign'] })}><option value="top">顶部</option><option value="center">居中</option><option value="bottom">底部</option></select></TimelineVariableField>}
      <output className="timeline-property-time" aria-label="片段当前时间">{time.toFixed(2)} 秒</output>
      {poseRows.map(({ key, label, factor, frames }) => {
        const active = frames.some(frame => Math.abs(frame.at - time) < .001);
        let previous: typeof frames[number] | undefined;
        for (let index = frames.length - 1; index >= 0; index--) if (frames[index].at < time - .001) { previous = frames[index]; break; }
        const next = frames.find(frame => frame.at > time + .001);
        const locked = lockedPose?.has(key);
        return <div className="timeline-property-value" key={key}><TimelineVariableField label={label} fieldKey={'pose_' + key} variableAction={variableAction}><NumberInput aria-label={label} disabled={linked.has('object_pose_' + key) || !keyframesEnabled && visualPropertyAnimated(object, key)} value={displayed((first[key] ?? 1) * factor)} step={1} onChange={event => {
          const value = Number(event.target.value) / factor, result = key === 'opacity' ? Math.max(0, Math.min(1, value)) : value;
          if (onPoseChange) onPoseChange(key, result); else onChange({ firstFrame: { [key]: result } });
        }} /></TimelineVariableField>{onToggleKeyframe && <div className="timeline-keyframe-controls">
          <button type="button" className="icon-button" title={`上一帧：${label}`} aria-label={`上一帧：${label}`} disabled={!previous} onClick={() => previous && onSeek?.(previous.at)}><ChevronLeft size={14} /></button>
          <button type="button" className={'icon-button' + (active ? ' active' : '')} title={locked ? '此属性由变量或蓝图连线控制' : `${active ? '删除' : '添加'}关键帧：${label}`} aria-label={`关键帧：${label}`} aria-pressed={active} disabled={!keyframesEnabled || locked} onClick={() => onToggleKeyframe(key)}><Diamond size={14} fill={active ? 'currentColor' : 'none'} /></button>
          <button type="button" className="icon-button" title={`下一帧：${label}`} aria-label={`下一帧：${label}`} disabled={!next} onClick={() => next && onSeek?.(next.at)}><ChevronRight size={14} /></button>
        </div>}</div>;
      })}
    </details>
  </div>;
}
