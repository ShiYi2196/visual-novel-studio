import { useState } from 'react';
import { SharedColorInput } from './SharedColorPicker';
import { Aperture, Scan, ScanEye, SprayCan, Type, Wind } from 'lucide-react';
import type { Project, VisualObject } from '../core/model';
import { editedParticleNumber, particleEmissionRect, particleNumberSpecs, particleNumberValid, particleNumberValue, particleRegionKeys, particleSource, particleVariableBlockReason, withParticleSource, type ParticleNumberKey, type ParticleSource } from '../core/particle-authoring';
import { glyphEmissionPreviewTime } from '../core/visual-glyph-particles';
import { AssetReferenceInput } from './AssetReferenceInput';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { ParticleLifeCurves } from './ParticleLifeCurves';
import { ParticleModule } from './ParticleModule';
import { TimelineVariableField, type TimelineVariableActionFor } from './TimelineVariableLabel';
import './particle-inspector.css';
import './compact-parameters.css';

const shapeLabels = { plain: '矩形', text: '文字笔画', image: '图片轮廓' } as const;
const emissionTextHint = '粒子从这些字的笔画上发出，不会显示为正文。';
type Bindable = ParticleNumberKey | 'glyphAssetId' | 'color' | 'text';
const short = (value: number) => Number(value.toFixed(2));

export function ParticleInspector({ project, object, onChange, controlled, regionReadOnly, onBoundEdit, sourceImpact, onTypography, variableAction, preview }: {
  project: Project; object: VisualObject; onChange: (object: VisualObject) => void; controlled?: ReadonlySet<string>; regionReadOnly?: boolean;
  onBoundEdit?: (key: Bindable, value: string | number) => boolean;
  sourceImpact?: (next: VisualObject) => { blocked?: string; warning?: string };
  onTypography?: () => void; variableAction?: TimelineVariableActionFor;
  preview?: { duration: number; seek: (local: number) => void };
}) {
  const mode = particleSource(object), glyph = object.glyphParticles, emitter = object.particles;
  const [confirmation, setConfirmation] = useState<{ from: ParticleSource; mode: ParticleSource; message: string }>();
  const [issue, setIssue] = useState<{ mode: ParticleSource; section: 'region' | 'lifetime'; message: string }>();
  const firstImage = project.assets.find(asset => asset.kind === 'image');
  const sourceImage = glyph?.assetId ? project.assets.find(asset => asset.id === glyph.assetId && asset.kind === 'image') : undefined;
  const choose = (nextMode: ParticleSource, confirmed = false) => {
    setIssue(undefined); setConfirmation(undefined);
    const next = withParticleSource(object, nextMode, sourceImage?.id ?? firstImage?.id), impact = sourceImpact?.(next);
    if (impact?.blocked) { setIssue({ mode, section: 'region', message: impact.blocked }); return; }
    const loss = glyph && nextMode === 'plain' ? '切换为矩形后将移除当前形状的发射设置和寿命曲线，可撤销。' : '';
    if (!confirmed && (loss || impact?.warning)) { setConfirmation({ from: mode, mode: nextMode, message: [loss, impact?.warning].filter(Boolean).join(' ') }); return; }
    onChange(next);
  };
  const isControlled = (key: Bindable) => controlled?.has('object_' + key) ?? false;
  const bind = (key: Bindable, value: string | number, apply: () => void) => {
    if (!isControlled(key) && !onBoundEdit?.(key, value)) apply();
  };
  const readonly = (key: Bindable) => isControlled(key) && <small className="particle-source-note">蓝图连线 · 只读</small>;
  const updateGlyph = (patch: Partial<NonNullable<VisualObject['glyphParticles']>>) => { if (glyph) onChange({ ...object, glyphParticles: { ...glyph, ...patch } }); };
  const numberField = (key: ParticleNumberKey) => {
    const spec = particleNumberSpecs[key], value = particleNumberValue(object, key);
    if (value === undefined) return null;
    const reason = regionReadOnly && spec.path[1] === 'rect' ? '请在组合资源中调整发射区域' : particleVariableBlockReason(object, key) ?? (isControlled(key) ? '蓝图连线 · 只读' : undefined), disabled = !!reason, factor = spec.factor ?? 1;
    const percent = value * factor, displayed = spec.path[1] === 'rect' && Math.abs(percent) >= .001 ? Number(percent.toFixed(3)) : Number(percent.toPrecision(15));
    return <TimelineVariableField key={key} label={spec.name} fieldKey={key} variableAction={variableAction}><NumberInput type="number" disabled={disabled} title={reason} value={displayed} min={spec.min} max={spec.max} step={spec.step} onChange={event => {
      const proposed = event.target.valueAsNumber / factor, next = spec.integer ? Math.round(proposed) : proposed;
      if (!disabled && particleNumberValid(spec, next)) bind(key, next, () => onChange(editedParticleNumber(object, key, next)));
    }} /></TimelineVariableField>;
  };
  const changeCurves = (next: VisualObject) => {
    const blocked = sourceImpact?.(next).blocked;
    if (blocked) { setIssue({ mode, section: 'lifetime', message: blocked }); return; }
    setIssue(undefined); onChange(next);
  };
  const count = glyph?.count ?? emitter?.count ?? 0, curves = glyph ? glyph.lifeCurves : emitter?.lifeCurves;
  const rect = particleEmissionRect(object), rectKeys = particleRegionKeys(object);
  const visibleDuration = preview?.duration ?? object.duration;
  const previewTime = glyph && glyphEmissionPreviewTime(glyph, visibleDuration);
  const sourceStatus = mode === 'text' && !object.text.trim() ? '文字为空，没有可发射的笔画。' : mode === 'image' && !sourceImage
    ? glyph?.assetId ? '发射用图片不可用。' : firstImage ? '未选择发射用图片。' : '没有可用的图片素材。' : undefined;
  const timeStatus = glyph && previewTime === undefined ? '发射开始不在片段的可见时段内。' : undefined;
  const regionStatus = sourceStatus ?? timeStatus;
  const motionSummary = glyph ? `运动 ×${short(glyph.motionScale)}` : emitter ? `${short(emitter.direction)}° · 散布 ${short(emitter.spread)}°` : '';
  const motionDriven = !!(glyph && curves?.forceX?.length && curves.forceY?.length);
  const speedDriven = !!emitter?.lifeCurves?.speed?.length;
  const colorChannels = [curves?.red && '红', curves?.green && '绿', curves?.blue && '蓝'].filter(Boolean);
  return <section className="particle-inspector compact-parameters" aria-label="粒子参数" data-particle-source={mode}>
    <ParticleModule id="region" title="发射区域" icon={Scan} defaultOpen summary={emitter || glyph ? `${short(rect.width * 100)}% × ${short(rect.height * 100)}%` : shapeLabels[mode]}>
      <Field label="区域形状"><select value={mode} disabled={regionReadOnly} title={regionReadOnly ? '请在组合资源中调整发射区域' : preview ? '暂停时可在播放器内拖动虚线框，或拖动四角调整大小。' : undefined} onChange={event => choose(event.target.value as ParticleSource)}>
        {(Object.keys(shapeLabels) as ParticleSource[]).map(shape => <option key={shape} value={shape}>{shapeLabels[shape]}</option>)}
      </select></Field>
      {issue?.mode === mode && issue.section === 'region' && <p role="alert" className="particle-notice">{issue.message}</p>}
      {confirmation?.from === mode && <div className="particle-notice" role="group" aria-label="确认更换区域形状"><p>{confirmation.message}</p><button type="button" onClick={() => choose(confirmation.mode, true)}>确认切换</button><button type="button" onClick={() => setConfirmation(undefined)}>取消</button></div>}
      {mode === 'image' && glyph && <><TimelineVariableField label="发射用图片" labelContent={<span title="从图片的非透明区域取样；有发射网格时使用网格。">发射用图片</span>} fieldKey="glyphAssetId" variableAction={variableAction}><AssetReferenceInput project={project} kind="image" compact label="发射用图片" value={glyph.assetId} disabled={isControlled('glyphAssetId')} empty="选择图片" allowEmpty={false} onChange={assetId => { if (assetId) bind('glyphAssetId', assetId, () => updateGlyph({ assetId })); }} /></TimelineVariableField>{readonly('glyphAssetId')}</>}
      {mode === 'text' && <><TimelineVariableField label="发射用文字" fieldKey="text" variableAction={variableAction}><textarea aria-label="发射用文字" aria-description={emissionTextHint} title={emissionTextHint} rows={2} value={object.text} disabled={isControlled('text')} onChange={event => bind('text', event.target.value, () => onChange({ ...object, text: event.target.value }))} /></TimelineVariableField>{readonly('text')}</>}
      {regionStatus && <small className="particle-source-note" role="status">{regionStatus}</small>}
      {((mode === 'text' && onTypography) || (preview && glyph)) && <div className="particle-region-actions">
        {mode === 'text' && onTypography && <button type="button" className="text-button" onClick={onTypography}><Type size={14} aria-hidden="true" />字体与排版</button>}
        {preview && glyph && <button type="button" className="text-button" disabled={previewTime === undefined || !!sourceStatus} title="将播放头定位到发射时段" onClick={() => { if (previewTime !== undefined && !sourceStatus) preview.seek(previewTime); }}><ScanEye size={14} aria-hidden="true" />预览发射</button>}
      </div>}
      {(emitter || glyph) && <div className="particle-region-fields compact-parameter-grid">{[rectKeys.x, rectKeys.y, rectKeys.width, rectKeys.height].map(key => numberField(key))}</div>}
    </ParticleModule>
    <ParticleModule id="emission" title="发射" icon={SprayCan} defaultOpen summary={`${count} 个`}>
      {(emitter || glyph) ? <div className="particle-fields">{numberField(glyph ? 'glyphCount' : 'particleCount')}
        <div>{numberField(glyph ? 'glyphSeed' : 'particleSeed')}{glyph && readonly('glyphSeed')}</div>
        {numberField(glyph ? 'glyphEmissionStart' : 'particleLifetime')}
      </div> : <button type="button" onClick={() => choose('plain')}>启用普通粒子</button>}
    </ParticleModule>
    {(glyph || emitter) && <><ParticleModule id="motion" title="运动" icon={Wind} summary={motionDriven ? '加速度曲线' : speedDriven && !glyph ? '速度曲线' : motionSummary}>
      <div className="particle-fields">{glyph ? <>{numberField('glyphTimeScale')}{numberField('glyphMotionScale')}</> : <>{numberField('particleSpeed')}{numberField('particleDirection')}{numberField('particleSpread')}</>}
      </div>{(glyph ? motionDriven : speedDriven) && <small className="particle-source-note">{glyph ? '两个轴均由加速度曲线控制。' : '速度由寿命曲线控制。'}</small>}
    </ParticleModule>
    <ParticleModule id="appearance" title="外观" icon={Aperture} summary={glyph ? `大小 ×${short(glyph.sizeScale)}` : curves?.size ? '大小由曲线控制' : `${short(emitter!.size)} → ${short(emitter!.endSize)} px`}>
      <div className="compact-parameter-grid">
      <TimelineVariableField label="粒子颜色" fieldKey="color" variableAction={variableAction}><SharedColorInput label="粒子颜色" hexLabel="粒子颜色" value={object.color} allowAlpha={false} revision={`${project.id}/${object.instanceId}`} disabled={isControlled('color') || colorChannels.length === 3} onChange={color => bind('color', color, () => onChange({ ...object, color }))} /></TimelineVariableField>{readonly('color')}
      {colorChannels.length > 0 && <small className="particle-source-note">{colorChannels.join('、')}通道由寿命曲线控制。</small>}
      {glyph ? numberField('glyphSizeScale') : <><div className="particle-fields compact-parameter-wide">{numberField('particleSize')}{numberField('particleEndSize')}</div>
        {curves?.size && <small className="particle-source-note">大小由寿命曲线控制。</small>}</>}
      </div>
    </ParticleModule>
    {issue?.mode === mode && issue.section === 'lifetime' && <p role="alert" className="particle-notice">{issue.message}</p>}
    <ParticleLifeCurves key={mode} object={object} onChange={changeCurves} /></>}
  </section>;
}
