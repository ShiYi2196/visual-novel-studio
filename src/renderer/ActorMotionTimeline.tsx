import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronFirst, ChevronLast, Diamond, Maximize2, Pause, Play, SkipBack, SkipForward, UserRound } from 'lucide-react';
import { actorCurveProperties } from '../core/actor-animation';
import { recordActorMotionPose, sampleActorMotion, type ActorMotionPose, type ResolvedActorMotion } from '../core/actor-motion';
import { characterDisplayPresets, characterFramingPresets, displayPresetPlacement } from '../core/character-presets';
import { recordActorMotionStation } from '../core/character-station-import';
import { editLineMotionFrame, type LineFrameEdit } from '../core/line-inline-motion-frame';
import { effectiveCharacter, type Project } from '../core/model';
import { portraitGeometry } from '../core/portrait';
import { groupSummaryKeyframes, type SummaryKeyframeGroup } from '../core/summary-keyframes';
import { keyframeCopyTime } from '../core/timeline-keyframe-edit';
import { timelineRulerScale } from '../core/timeline-ruler';
import { previewPortrait, useActorMotionCanvas } from './actor-motion-canvas';
import { useStoryCanvasDraft } from './useStoryCanvasDraft';
import { IconButton } from './components';
import { CharacterStationImport } from './CharacterStationImport';
import { focusEditedKeyframe, useKeyframeContextMenu, type KeyframeMenuTarget } from './KeyframeContextMenu';
import { NumberInput } from './NumberInput';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';
import type { AssetUrl } from './StageEditor';
import { TimelineRulerTicks } from './TimelineRulerTicks';
import { TimelineObjectHeading } from './TimelineObjectHeading';
import { releaseTimelinePointer, useTimelineGestureCancellation, type TimelinePointerCapture } from './useTimelineGestureCancellation';
import './actor-motion-timeline.css';

const labels = { x: '横向位置', y: '纵向位置', scale: '缩放', rotation: '旋转', opacity: '不透明度' };
const timelineOrigin = 164, endInset = 50;
export function ActorMotionTimeline({ project, characterId, motion, assetUrl, onChange, readOnly = false }: { project: Project; characterId: string; motion: ResolvedActorMotion; assetUrl?: AssetUrl; onChange: (curves: ResolvedActorMotion['curves']) => void; readOnly?: boolean }) {
  const [at, setAt] = useState(0), [playing, setPlaying] = useState(false), [mode, setMode] = useState<'add' | 'fixed'>('add');
  const [slot, setSlot] = useState('default'), [framing, setFraming] = useState('default'), [magnification, setMagnification] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const scroll = useRef<HTMLDivElement>(null), [viewportWidth, setViewportWidth] = useState(480);
  const objectClip = useRef<HTMLDivElement>(null);
  const studioId = useId();
  const drag = useRef<(TimelinePointerCapture & { x: number; y: number; width: number; height: number; pose: ActorMotionPose }) | undefined>(undefined);
  const [pending, setPending] = useState<Partial<ActorMotionPose>>({});
  const zoom = Math.max(16, (viewportWidth - timelineOrigin - endInset) / Math.max(.5, motion.duration)) * magnification;
  const contentWidth = Math.max(viewportWidth, timelineOrigin + motion.duration * zoom + endInset);
  const time = Math.min(at, motion.duration), progress = motion.duration ? time / motion.duration : 1;
  const character = useMemo(() => effectiveCharacter(project, characterId), [project, characterId]);
  const expression = character?.expressions.find(item => item.id === character.defaultExpressionId) ?? character?.expressions[0];
  const image = portraitGeometry(project.assets.find(asset => asset.id === expression?.assetId), project.width, project.height);
  const base = useMemo(() => ({ ...displayPresetPlacement(project, characterId, expression?.id ?? '', slot, framing === 'default' ? undefined : framing), rotation: 0, opacity: 1 }), [project, characterId, expression?.id, slot, framing]);
  const pose = { ...sampleActorMotion(base, motion, progress), ...pending };
  const canvasActions = useMemo(() => {
    if (!assetUrl || !expression) return;
    return [previewPortrait(characterId, expression.id, base), {
      kind: 'playActorMotion' as const, characterId, wait: true,
      motion: { source: 'inline' as const, duration: motion.duration, amount: motion.amount, curves: motion.curves },
    }];
  }, [assetUrl, expression, characterId, base, motion.duration, motion.amount, motion.curves]);
  const godot = useActorMotionCanvas(project, canvasActions, time, playing);
  useStoryCanvasDraft(pending.x !== undefined || pending.y !== undefined
    ? { kind: 'actor', id: characterId, x: pose.x, y: pose.y } : undefined, godot.preview);
  type MotionSummaryEntry = { property: typeof actorCurveProperties[number]; index: number };
  const summaryGroups = useMemo<SummaryKeyframeGroup<MotionSummaryEntry>[]>(() => groupSummaryKeyframes(
    actorCurveProperties.flatMap(property => (motion.curves[property] ?? []).map((frame, index) => ({ at: frame.at * motion.duration, entry: { property, index } }))),
  ), [motion.curves, motion.duration]);
  const keyTimes = useMemo(() => summaryGroups.map(group => group.at), [summaryGroups]);
  const summaryRevisionKey = useMemo(() => JSON.stringify([motion.curves, motion.duration, motion.amount, base, readOnly]), [motion.curves, motion.duration, motion.amount, base, readOnly]);
  const summaryRevision = useMemo(() => ({}), [summaryRevisionKey, zoom]);
  const summaryMenu = useKeyframeContextMenu(summaryRevision);
  const keyedProperties = actorCurveProperties.filter(property => motion.curves[property]?.length);
  const previousTime = [...keyTimes].reverse().find(value => value < time - 1e-7), nextTime = keyTimes.find(value => value > time + 1e-7);
  const seek = (value: number) => { setPlaying(false); setAt(Math.max(0, Math.min(value, motion.duration))); };
  const writePose = (values: Partial<ActorMotionPose>) => {
    if (readOnly) return;
    let curves = motion.curves;
    for (const property of actorCurveProperties) if (values[property] !== undefined) {
      const frame = curves[property]?.find(item => Math.abs(item.at - progress) < 1e-7);
      curves = recordActorMotionPose(curves, progress, base, { [property]: values[property] }, frame ? frame.mode ?? 'add' : mode, motion.amount);
    }
    if (JSON.stringify(curves) !== JSON.stringify(motion.curves)) onChange(curves);
  };
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setViewportWidth(element.clientWidth));
    observer.observe(element); setViewportWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const start = useRef(0);
  useEffect(() => {
    if (!playing) return;
    const epoch = performance.now(); let token: number;
    const tick = () => { const next = Math.min(motion.duration, start.current + (performance.now() - epoch) / 1000); setAt(next); if (next < motion.duration) token = requestAnimationFrame(tick); else setPlaying(false); };
    token = requestAnimationFrame(tick); return () => cancelAnimationFrame(token);
  }, [playing, motion.duration]);
  const cancel = () => { const previous = drag.current; drag.current = undefined; setPending({}); releaseTimelinePointer(previous); };
  useTimelineGestureCancellation(cancel, () => [drag.current], [motion.curves, motion.duration, motion.amount, base, readOnly, playing]);
  const changed = (x: number, y: number) => { const gesture = drag.current; if (!gesture) return {}; return { ...(x !== gesture.x ? { x: gesture.pose.x + (x - gesture.x) / gesture.width } : {}), ...(y !== gesture.y ? { y: gesture.pose.y + (y - gesture.y) / gesture.height } : {}) }; };
  const togglePlayback = () => { if (motion.duration <= 0) return; start.current = time >= motion.duration ? 0 : time; setPlaying(!playing); };
  const removeFrame = (property: typeof actorCurveProperties[number]) => {
    const curves = { ...motion.curves }, frames = curves[property]?.filter(frame => Math.abs(frame.at - progress) >= 1e-7);
    if (frames?.length) curves[property] = frames; else delete curves[property];
    onChange(curves);
  };
  const editSummaryFrame = (property: typeof actorCurveProperties[number], index: number, operation: LineFrameEdit, focusAt?: number) => {
    if (readOnly) return false;
    const frames = editLineMotionFrame({ source: 'inline', duration: motion.duration, amount: motion.amount, curves: motion.curves }, property, index, operation, base);
    if (!frames) return false;
    const curves = { ...motion.curves };
    if (frames.length) curves[property] = frames;
    else delete curves[property];
    onChange(curves);
    if (operation.kind === 'duplicate' || operation.kind === 'delete') {
      if (focusAt !== undefined) seek(focusAt);
      focusEditedKeyframe(objectClip.current, '.actor-motion-summary-key', focusAt);
    }
    return true;
  };
  const summaryTargets = (group: SummaryKeyframeGroup<MotionSummaryEntry>, groupIndex: number): KeyframeMenuTarget[] => {
    if (drag.current) return [];
    seek(group.at);
    const deleteFocusAt = group.entries.length > 1 ? group.at : (summaryGroups[groupIndex + 1] ?? summaryGroups[groupIndex - 1])?.at;
    const inlineMotion = { source: 'inline' as const, duration: motion.duration, amount: motion.amount, curves: motion.curves };
    return group.entries.map(({ property, index }) => {
      const frames = motion.curves[property] ?? [];
      const frame = frames[index];
      const times = frames.map(item => item.at * motion.duration);
      const copyAt = !readOnly && frames.length < 64 ? keyframeCopyTime(times, index, motion.duration, .1) : undefined;
      const canDuplicate = copyAt !== undefined && !!editLineMotionFrame(inlineMotion, property, index, { kind: 'duplicate', seconds: copyAt }, base);
      return {
        label: `${labels[property]} · 帧 ${index + 1}`,
        easing: frame.easing,
        onEasing: readOnly ? undefined : easing => { editSummaryFrame(property, index, { kind: 'easing', easing }); },
        extraActions: readOnly ? undefined : [
          { label: '二次缓出', shortcut: frame.easing === 'outquad' ? '✓' : undefined, run: () => { editSummaryFrame(property, index, { kind: 'easing', easing: 'outquad' }); } },
          ...(['add', 'fixed'] as const).map(targetMode => {
            const active = (frame.mode ?? 'add') === targetMode;
            const possible = editLineMotionFrame(inlineMotion, property, index, { kind: 'mode', mode: targetMode }, base);
            return {
              label: targetMode === 'fixed' ? '固定帧' : '叠加帧',
              separator: targetMode === 'add',
              shortcut: active ? '✓' : undefined,
              disabled: active || !possible,
              run: () => { editSummaryFrame(property, index, { kind: 'mode', mode: targetMode }); },
            };
          }),
        ],
        onDuplicate: canDuplicate && copyAt !== undefined ? () => { editSummaryFrame(property, index, { kind: 'duplicate', seconds: copyAt }, copyAt); } : undefined,
        onDelete: readOnly ? undefined : () => { editSummaryFrame(property, index, { kind: 'delete' }, deleteFocusAt); },
      };
    });
  };
  return <section className="actor-motion-studio" aria-label="角色动画时间轴">
    <div className="actor-motion-editing-area" data-has-preview={!!assetUrl}>
      {assetUrl && <div className="actor-motion-view-panel">
        <header className="actor-motion-view-tools"><strong>预览</strong>{godot.retry}<label><span>站位</span><select aria-label="预览站位" value={slot} onChange={event => setSlot(event.target.value)}><option value="default">角色默认</option>{characterDisplayPresets(project, characterId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label><span>构图</span><select aria-label="预览构图" value={framing} onChange={event => setFraming(event.target.value)}><option value="default">角色默认</option>{characterFramingPresets(project, characterId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></header>
        <div className="actor-motion-stage-surround"><div className="actor-motion-preview" aria-label="角色动画预览" style={{ aspectRatio: `${project.width}/${project.height}`, width: `min(100%, calc(var(--actor-motion-preview-height) * ${project.width / project.height}))` }}>
          {godot.surface}
          <i className="actor-motion-guide" aria-hidden="true" style={{ top: `${base.y * 100}%` }} />
          {expression && <div className="actor-motion-portrait" role="img" aria-label={character?.name} tabIndex={readOnly ? -1 : 0} style={{ width: `${image.width * Math.abs(pose.scale) / project.width * 100}%`, height: `${image.height * Math.abs(pose.scale) / project.height * 100}%`, left: `${pose.x * 100}%`, top: `${pose.y * 100}%`, transform: `translate(-50%, -100%) rotate(${pose.rotation}deg) scale(${pose.scale < 0 ? -1 : 1})` }}
            onPointerDown={event => { if (event.button || readOnly || playing || drag.current) return; const box = event.currentTarget.parentElement!.getBoundingClientRect(); if (!box.width || !box.height) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { element: event.currentTarget, pointerId: event.pointerId, x: event.clientX, y: event.clientY, width: box.width, height: box.height, pose }; }}
            onPointerMove={event => { if (drag.current?.pointerId === event.pointerId) setPending(changed(event.clientX, event.clientY)); }} onPointerCancel={cancel} onLostPointerCapture={cancel}
            onPointerUp={event => { if (drag.current?.pointerId !== event.pointerId) return; const next = changed(event.clientX, event.clientY); cancel(); if (Object.keys(next).length) writePose(next); }}>
            {!godot.ready && <img src={assetUrl(expression.assetId)} alt="" draggable={false} style={{ opacity: pose.opacity }} />}
          </div>}
          {!expression && <span className="actor-motion-empty-portrait">添加角色表情后可预览立绘</span>}
        </div></div>
        <footer className="actor-motion-view-caption"><span>{character?.name ?? '角色'} · {expression?.name ?? '暂无表情'}</span><span>{readOnly ? '继承动画 · 只读预览' : playing ? '正在播放' : '拖动立绘调整位置'}</span></footer>
      </div>}
      <aside className="actor-motion-pose-panel" aria-label="当前动画姿态"><header><strong>当前姿态</strong><output>{time.toFixed(2)} 秒</output></header>
        {!readOnly && <CharacterStationImport project={project} characterId={characterId} expressionId={expression?.id} framingId={framing === 'default' ? undefined : framing} scale={pose.scale} disabled={playing} onImport={target => {
          const curves = recordActorMotionStation(motion, progress, base, target, mode);
          if (JSON.stringify(curves) !== JSON.stringify(motion.curves)) onChange(curves);
        }} />}
        <div className="actor-motion-values">{actorCurveProperties.map(property => {
          const factor = property === 'rotation' ? 1 : 100;
          const frame = motion.curves[property]?.find(item => Math.abs(item.at - progress) < 1e-7);
          const blocked = readOnly || playing || (frame?.mode ?? mode) === 'add' && motion.amount === 0;
          return <div className="actor-motion-value" key={property} data-keyed={!!frame}>
            <div className="actor-motion-value-heading"><label htmlFor={studioId + property}>{labels[property]} <span>{factor === 1 ? '°' : '%'}</span></label></div>
            <div className="actor-motion-value-input"><NumberInput id={studioId + property} aria-label={labels[property] + (factor === 1 ? '（°）' : '（%）')} type="number" step={1} value={Number((pose[property] * factor).toFixed(4))} disabled={blocked} onChange={event => { const value = event.target.valueAsNumber / factor; if (Number.isFinite(value) && value !== pose[property]) writePose({ [property]: value }); }}/>{frame && <select className="actor-motion-frame-mode" aria-label={labels[property] + '帧模式'} disabled={readOnly || playing} value={frame.mode ?? 'add'} onChange={event => onChange(recordActorMotionPose(motion.curves, progress, base, { [property]: pose[property] }, event.target.value as typeof mode, motion.amount))}><option value="add" disabled={motion.amount === 0}>叠加</option><option value="fixed">固定</option></select>}<IconButton title={`${frame ? '删除' : '添加'}${labels[property]}当前关键帧`} aria-pressed={!!frame} disabled={readOnly || playing || !frame && (blocked || (motion.curves[property]?.length ?? 0) >= 64)} onClick={() => frame ? removeFrame(property) : writePose({ [property]: pose[property] })}><Diamond size={13} fill={frame ? 'currentColor' : 'none'} /></IconButton></div>
          </div>;
        })}</div>
        {!readOnly && <div className="actor-motion-record-mode"><label><span>新关键帧</span><select aria-label="打帧方式" value={mode} onChange={event => setMode(event.target.value as typeof mode)}><option value="add">叠加</option><option value="fixed">固定</option></select></label><span>修改属性自动打帧</span></div>}
      </aside>
    </div>
    <div className="actor-motion-sequencer">
      <div className="actor-motion-transport" role="group" aria-label="动画播放控制">
        <div className="actor-motion-play-buttons"><IconButton title="跳到动画开头" onClick={() => seek(0)}><ChevronFirst size={16}/></IconButton><IconButton title="上一个关键帧" disabled={previousTime === undefined} onClick={() => seek(previousTime ?? 0)}><SkipBack size={14}/></IconButton><IconButton title={playing ? '暂停角色动画' : '播放角色动画'} disabled={motion.duration === 0} onClick={togglePlayback}>{playing ? <Pause size={17}/> : <Play size={17}/>}</IconButton><IconButton title="下一个关键帧" disabled={nextTime === undefined} onClick={() => seek(nextTime ?? motion.duration)}><SkipForward size={14}/></IconButton><IconButton title="跳到动画结尾" onClick={() => seek(motion.duration)}><ChevronLast size={16}/></IconButton></div>
        <label className="actor-motion-time"><NumberInput aria-label="播放头（秒）" type="number" min={0} max={motion.duration} step={.01} value={Number(time.toFixed(3))} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) seek(event.target.valueAsNumber); }}/><span>/ {motion.duration} 秒</span></label>
        <div className="actor-motion-zoom"><IconButton title="适配整个动画" onClick={() => { setMagnification(1); scroll.current?.scrollTo({ left: 0 }); }}><Maximize2 size={14}/></IconButton><select aria-label="时间轴缩放" value={magnification} onChange={event => setMagnification(Number(event.target.value))}>{[.5, 1, 2, 4, 8].map(value => <option key={value} value={value}>{value * 100}%</option>)}</select></div>
      </div>
      <div ref={scroll} className="timeline-scroll actor-motion-scroll"><div style={{ width: contentWidth }}>
        <div className="actor-motion-ruler" role="slider" tabIndex={0} aria-label="角色动画时间标尺" aria-valuemin={0} aria-valuemax={motion.duration} aria-valuenow={Number(time.toFixed(3))}
          onKeyDown={event => { if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return; const value = event.key === 'Home' ? 0 : event.key === 'End' ? motion.duration : event.key === 'ArrowLeft' ? time - (event.shiftKey ? .1 : .01) : event.key === 'ArrowRight' ? time + (event.shiftKey ? .1 : .01) : undefined; if (value !== undefined) { event.preventDefault(); seek(value); } else if (event.key === ' ') { event.preventDefault(); if (!event.repeat) togglePlayback(); } }}
          onPointerDown={event => { if (event.button || (event.target as Element).closest('.actor-motion-track-title')) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); seek((event.clientX - event.currentTarget.getBoundingClientRect().left - timelineOrigin) / zoom); }} onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seek((event.clientX - event.currentTarget.getBoundingClientRect().left - timelineOrigin) / zoom); }}>
          <TimelineRulerTicks labelWidth={timelineOrigin} end={motion.duration} scale={timelineRulerScale(zoom)}/><span className="actor-motion-track-title">对象</span>
        </div>
        <div className="actor-motion-object-row" data-character-id={characterId}>
          <div className="actor-motion-object-title"><TimelineObjectHeading name={character?.name ?? '角色'} icon={UserRound} expanded={expanded} expandable={keyedProperties.length > 0} count={keyedProperties.length} selected onToggle={() => setExpanded(value => !value)} onSelect={() => document.getElementById(studioId + 'x')?.focus({ preventScroll: true })}/></div>
          <div ref={objectClip} className="actor-motion-object-clip" aria-label="角色动画片段" style={{ left: timelineOrigin, width: Math.max(2, motion.duration * zoom) }} onPointerDown={event => { if (event.button || (event.target as Element).closest('button')) return; seek((event.clientX - event.currentTarget.getBoundingClientRect().left) / zoom); }}>
            {summaryGroups.map((group, groupIndex) => {
              const summaryNames = group.entries.map(entry => labels[entry.property]).join('、');
              return <button type="button" className="actor-motion-summary-key" key={group.at} aria-label={`定位角色关键时刻 ${Number(group.at.toFixed(3))} 秒`} aria-description={summaryNames} aria-haspopup="menu" aria-keyshortcuts="Shift+F10 ContextMenu" data-time={group.at} data-key-count={group.entries.length} data-readonly={readOnly} title={`${summaryNames} · ${Number(group.at.toFixed(3))} 秒${readOnly ? '（只读）' : '；右键编辑关键帧'}`} style={{ left: group.at * zoom }}
                onPointerDown={event => event.stopPropagation()}
                onDoubleClick={event => event.stopPropagation()}
                onContextMenu={event => summaryMenu.onContextMenu(event, summaryTargets(group, groupIndex))}
                onKeyDown={event => {
                  if (summaryMenu.onKeyDown(event, () => summaryTargets(group, groupIndex))) return;
                  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); if (!event.repeat) seek(group.at); }
                }}
                onClick={event => { event.stopPropagation(); seek(group.at); }}>◆</button>;
            })}
          </div>
          {summaryMenu.menu}
        </div>
        {expanded && keyedProperties.map(property => { const frames = motion.curves[property] ?? []; return <div className="actor-motion-lane" key={property} data-property={property} onDoubleClick={event => { if (readOnly || playing || (event.target as Element).closest('button, .actor-motion-track-title')) return; const nextTime = Math.max(0, Math.min(motion.duration, Math.round((event.clientX - event.currentTarget.getBoundingClientRect().left - timelineOrigin) / zoom * 100) / 100)); const nextProgress = motion.duration ? nextTime / motion.duration : 1; seek(nextTime); onChange(recordActorMotionPose(motion.curves, nextProgress, base, { [property]: sampleActorMotion(base, motion, nextProgress)[property] }, mode, motion.amount)); }}>
          <PropertyFrameTimeline label={labels[property]} duration={motion.duration} start={0} zoom={zoom} labelWidth={timelineOrigin} maxTime={motion.duration} context={motion.curves} readOnly={readOnly} fineTiming frames={frames.map(frame => ({ ...frame, at: frame.at * motion.duration }))} onSeek={seek} onChange={next => { const curves = { ...motion.curves }; if (next.length) { if (new Set(next.map(frame => frame.at)).size !== next.length) return false; curves[property] = next.map(frame => ({ ...frame, at: motion.duration ? frame.at / motion.duration : 0 })); } else delete curves[property]; onChange(curves); }}/>
          <span className="actor-motion-track-title"><span>{labels[property]}</span><small>{frames.length || '—'}</small></span>
        </div>; })}
        <i className="actor-motion-head" style={{ left: timelineOrigin + time * zoom }} aria-hidden="true"/>
      </div></div>
      <footer className="actor-motion-timeline-help"><span>{readOnly ? '继承动画可复制后编辑' : '在参数列表修改并打帧 · 展开角色查看关键帧'}</span><span>{keyTimes.length} 个关键时刻</span></footer>
    </div>
  </section>;
}
