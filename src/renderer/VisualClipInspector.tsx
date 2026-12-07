import { useId, useLayoutEffect, useMemo, useState } from 'react';
import { Layers, Sparkles } from 'lucide-react';
import type { BlueprintGraph, Project, VariableValue, VisualObject, VisualVariableMode } from '../core/model';
import { compositionParticleSourceImpact, insideCompositionResource, type CompositionObjectView } from '../core/composition-timeline';
import type { VisualClipPatch, VisualCurveProperty, VisualInputField, VisualTransformProperty } from '../core/visual-object';
import { visualInputPoseKey, visualVariableModeAtPath } from '../core/visual-object';
import { visualEffectCurveForField, visualEffectValueCurveForField } from '../core/visual-effect-variables';
import { clipVariableBlockReason } from './timeline-variable-authoring';
import { chapterSource } from '../core/chapter';
import { TimelineVisualClipEditor } from './TimelineVisualClipEditor';
import { VisualObjectEditor } from './VisualObjectEditor';
import { ParticleInspector } from './ParticleInspector';
import { particleRegionKeys, particleSourceClockValue, type ParticleEmissionRect, type ParticleRegionAxis } from '../core/particle-authoring';
import { VisualClipParameters, visualClipParameterIndex } from './VisualClipParameters';
import type { TimelineVariableActionFor } from './TimelineVariableLabel';
import type { AssetUrl } from './StageEditor';
import type { VisualEditing } from './VisualObjectPreview';
import { useStableCallbacks } from './useStableCallbacks';
import type { TimelinePreviewClock } from '../core/timeline-preview-clock';
import { useTimelineValue } from './TimelineClock';
import './visual-clip-inspector.css';
import './compact-parameters.css';

export function useVisualClipVariableControls(graph: BlueprintGraph, view: CompositionObjectView | undefined, expose: (view: CompositionObjectView, field: VisualInputField, existingId?: string) => void) {
  const fields = useMemo(() => {
    if (!view) return;
    const index = visualClipParameterIndex(graph, view);
    const byKey = new Map(index.fields.map(field => [field.key, field]));
    return { index, byKey };
  }, [graph, view]);
  if (!view || !fields) return;
  const onExpose = (field: VisualInputField, existingId?: string) => expose(view, field, existingId);
  const variableAction: TimelineVariableActionFor = key => {
    const field = fields.byKey.get(key), binding = fields.index.bindings.get(key);
    if (!field || !binding) return;
    const reason = clipVariableBlockReason(view, field, binding);
    if (!reason && !binding.pinId && !field.onDemand) return;
    return { scope: view.path.length ? 'composition' : 'timeline', label: reason, disabled: !!reason, run: () => { if (!reason) onExpose(field); } };
  };
  return { parameterIndex: fields.index, variableAction, onExpose };
}

export function useClipParticleRegion(view: CompositionObjectView | undefined, computed: ReadonlySet<string> | undefined, available: boolean, save: (view: CompositionObjectView, patch: Partial<ParticleEmissionRect>, separate: boolean) => void) {
  const [tabActive, onRegionTabChange] = useState(false);
  const { onRegionChange, commit } = useStableCallbacks({ onRegionChange: (patch: Partial<ParticleEmissionRect>) => { if (view) save(view, patch, false); }, commit: (patch: Partial<ParticleEmissionRect>) => { if (view) save(view, patch, true); } });
  const particleRegion = useMemo<VisualEditing['particleRegion']>(() => {
    if (!available || !tabActive || view?.object.content !== 'particles' || insideCompositionResource(view)) return;
    const keys = particleRegionKeys(view.object), axes = Object.keys(keys) as ParticleRegionAxis[];
    return { rootId: view.root.instanceId, instanceId: view.object.instanceId, revision: view, locked: new Set(axes.filter(axis => computed?.has('object_' + keys[axis]))), commit };
  }, [available, tabActive, view, computed, commit]);
  return { particleRegion, onRegionChange, onRegionTabChange };
}

export function VisualClipInspector({ project, graph, view, parameterIndex, variableAction, assetUrl, clock, showLocate = true, onSeek, onChange, onPose, onKeyframe, onEditCurve, onEffects, onRegionTabChange, onRegionChange, onExpose, onParameterValue, onVariableMode, onRemoveParameter, onRenameParameter, onOpen, onSave, onResource, onDetach, onGlyphParticles }: {
  project: Project; graph: BlueprintGraph; view: CompositionObjectView; assetUrl: AssetUrl; clock: TimelinePreviewClock;
  parameterIndex: ReturnType<typeof visualClipParameterIndex>; variableAction: TimelineVariableActionFor;
  showLocate?: boolean; onSeek: (time: number) => void; onChange: (patch: VisualClipPatch) => void;
  onPose: (key: VisualTransformProperty, value: number) => void; onKeyframe: (key: VisualTransformProperty) => void;
  onEditCurve: (key: VisualTransformProperty, frames: NonNullable<NonNullable<VisualObject['curves']>['x']>) => boolean;
  onEffects: (object: VisualObject, separate?: boolean) => void;
  onRegionTabChange: (active: boolean) => void; onRegionChange: (patch: Partial<ParticleEmissionRect>) => void;
  onExpose: (field: VisualInputField, existingId?: string) => void; onParameterValue: (field: VisualInputField, value: VariableValue | undefined) => void;
  onVariableMode: (field: VisualInputField, mode: VisualVariableMode | undefined) => void;
  onRemoveParameter?: (id: string) => void; onRenameParameter?: (id: string, name: string) => void;
  onOpen?: () => void; onSave?: () => void; onResource?: () => void; onDetach?: () => void; onGlyphParticles?: () => void;
}) {
  const object = view.action;
  const isParticle = object.content === 'particles';
  const tabId = useId();
  const [tab, setTab] = useState<'basic' | 'animation' | 'parameters' | 'particles'>(() => isParticle ? 'particles' : 'basic');
  const local = useTimelineValue(clock, time => tab === 'basic' ? Math.max(0, time - view.at) : 0);
  const enabled = useTimelineValue(clock, time => (tab === 'basic' || showLocate && tab === 'particles') && time >= view.at && time < view.until);
  useLayoutEffect(() => {
    if (tab !== 'particles' || !isParticle) return;
    onRegionTabChange(true);
    return () => onRegionTabChange(false);
  }, [tab, isParticle, onRegionTabChange]);
  const { fields, computed } = parameterIndex;
  const lockedPose = new Set<VisualTransformProperty>();
  const lockedEffectCurves = new Set<VisualCurveProperty>();
  const boundEffects = new Set<'dissolve' | 'ripple'>();
  for (const field of fields) {
    const key = visualInputPoseKey(field.path), binding = parameterIndex.bindings.get(field.key);
    if (binding?.link || binding?.publicPath) { if (key && !visualVariableModeAtPath(object, field.path)) lockedPose.add(key); }
    const effect = field.path[0];
    if ((effect === 'dissolve' || effect === 'ripple') && binding?.pinId && (binding.link || binding.publicPath || Object.hasOwn(view.node.properties, binding.pinId))) {
      boundEffects.add(effect);
      const curve = visualEffectCurveForField(field.key);
      if (curve && visualEffectValueCurveForField(field.key) && !visualVariableModeAtPath(object, field.path)) lockedEffectCurves.add(curve);
    }
  }
  const inkLocked = lockedPose.has('x') || lockedEffectCurves.has('dissolveStrength');
  const tabs = isParticle ? [['particles', '粒子'], ['basic', '基础'], ['animation', '动画'], ['parameters', '变量']] as const
    : [['basic', '基础'], ['animation', '动画'], ['parameters', '变量']] as const;
  const animate = (kind: 'fade' | 'slide' | 'ink') => {
    const duration = object.duration, curves = { ...object.curves }, first = object.keyframes[0];
    const key = (at: number, value: number, easing: 'linear' | 'outquad' = 'linear') => ({ at, value, easing });
    if (kind === 'fade') curves.opacity = [key(0, 0), key(duration * .12, 1, 'outquad'), key(duration * .8, 1), key(duration, 0)];
    else if (kind === 'slide') curves.x = [key(0, first.x - .5), key(Math.min(1, duration * .25), first.x, 'outquad')];
    else {
      const ratio = duration / chapterSource.timing.duration, start = (chapterSource.timing.move + chapterSource.timing.holdTitle) * ratio;
      curves.x = [key(0, first.x - .5), key(chapterSource.timing.move * ratio, first.x, 'outquad')];
      curves.dissolveStrength = [key(0, 1), key(start, 1), key(start + chapterSource.timing.disappear * ratio, -1, 'outquad')];
    }
    onEffects({ ...object, curves });
  };
  return <div className="visual-clip-inspector compact-parameters" aria-label="通用片段属性">
    {object.content === 'group' && <div className="visual-composition-actions">{onOpen && <button className="small-button" onClick={onOpen}><Layers size={15} />进入组合</button>}{onSave && !object.compositionId && <button className="small-button" onClick={onSave}>保存为组合资源</button>}{object.compositionId && onResource && <button className="small-button" onClick={onResource}>编辑组合资源</button>}{object.compositionId && onDetach && <button className="small-button" onClick={onDetach}>转为本地组合</button>}</div>}
    <div className="visual-inspector-tabs" role="tablist" aria-label="片段属性分类" data-particle-tabs={isParticle || undefined}>{tabs.map(([id, name], index) => <button type="button" role="tab" id={`${tabId}-${id}`} key={id} aria-selected={tab === id} aria-controls={tab === id ? `${tabId}-panel` : undefined} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={event => {
      const next = event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
      if (next < 0) return;
      event.preventDefault(); event.stopPropagation(); setTab(tabs[next][0]);
      event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
    }}>{name}</button>)}</div>
    <div role="tabpanel" id={`${tabId}-panel`} aria-labelledby={`${tabId}-${tab}`}>
    {showLocate && (tab === 'basic' || tab === 'particles') && !enabled && view.until > view.at && <button className="visual-locate" onClick={() => onSeek(view.at + Math.min(.01, (view.until - view.at) / 2))}>定位到片段，调整当前画面</button>}
    {isParticle && tab === 'particles' && <ParticleInspector project={project} object={object} onChange={onEffects} controlled={computed} regionReadOnly={insideCompositionResource(view)} variableAction={variableAction} preview={{ duration: view.until - view.at, seek: localTime => onSeek(view.at + localTime) }}
      sourceImpact={next => compositionParticleSourceImpact(graph, view, next)} onTypography={() => setTab('basic')} onBoundEdit={(key, value) => {
        const keys = particleRegionKeys(object), axis = (Object.keys(keys) as ParticleRegionAxis[]).find(axis => keys[axis] === key);
        if (axis && typeof value === 'number') { onRegionChange({ [axis]: value }); return true; }
        const field = fields.find(item => item.key === key), binding = parameterIndex.bindings.get(key);
        if (!field || !binding?.pinId || !(binding.input || binding.publicPath || Object.hasOwn(view.node.properties, binding.pinId))) return false;
        onParameterValue(field, typeof value === 'number' ? particleSourceClockValue(key, value, view.scale) : value);
        return true;
      }} />}
    {tab === 'basic' && <>
      <TimelineVisualClipEditor project={project} object={object} linked={computed} lockedPose={lockedPose} variableAction={variableAction} assetUrl={assetUrl} onChange={onChange} onTextEffectChange={(key, value) => {
        const field = fields.find(item => item.key === 'textEffects_' + key);
        if (field && !computed.has('object_' + field.key)) onParameterValue(field, value);
      }} time={local} keyframesEnabled={enabled} onPoseChange={onPose} onToggleKeyframe={onKeyframe} onEditCurve={onEditCurve} onSeek={at => onSeek(view.at + at)} />
      <label className="visual-retime"><input type="checkbox" aria-label="同步缩放动画" checked={object.retimeOnDuration ?? false} onChange={event => onChange({ retimeOnDuration: event.target.checked })} />调整时长时同步缩放动画</label>
    </>}
    {tab === 'animation' && <div className="visual-effects">
      {object.content === 'group' && <label className="visual-retime"><input type="checkbox" aria-label="快进时跳过此演出" checked={object.chapterPresentation ?? false} onChange={event => onChange({ chapterPresentation: event.target.checked })} />快进时跳过此演出</label>}
      <div className="visual-animation-presets" aria-label="添加动画"><button disabled={lockedPose.has('opacity')} title={lockedPose.has('opacity') ? '不透明度由变量或蓝图连线控制' : undefined} onClick={() => animate('fade')}><Sparkles size={14} />淡入淡出</button><button disabled={lockedPose.has('x')} title={lockedPose.has('x') ? '水平位置由变量或蓝图连线控制' : undefined} onClick={() => animate('slide')}>滑入</button>{['text', 'image'].includes(object.content) && <button disabled={inkLocked} title={inkLocked ? '水平位置或消散属性由变量或蓝图连线控制' : undefined} onClick={() => animate('ink')}>笔触消散</button>}</div>
      {onGlyphParticles && ['text', 'image'].includes(object.content) && <button className="visual-glyph-create" onClick={onGlyphParticles}>从此{object.content === 'text' ? '文字' : '图片'}生成粒子</button>}
      <VisualObjectEditor project={project} object={object} effectsOnly lockedPose={lockedPose} lockedEffectCurves={lockedEffectCurves} boundEffects={boundEffects} variableAction={variableAction} computed={computed} textAppearanceInBasics onChange={onEffects} start={view.at} onSeek={onSeek} />
    </div>}
    {tab === 'parameters' && <VisualClipParameters project={project} graph={graph} view={view} index={parameterIndex} variableAction={variableAction} onExpose={onExpose} onParameterValue={onParameterValue} onVariableMode={onVariableMode}
      onRemoveParameter={object.compositionId ? undefined : onRemoveParameter} onRenameParameter={object.compositionId ? undefined : onRenameParameter} />}
    </div>
  </div>;
}
