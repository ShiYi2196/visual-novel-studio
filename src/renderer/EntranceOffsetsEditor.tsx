import { actionSchema, type StageAction, type BlueprintNode } from '../core/model';
import { nodeAfterOffsets, afterOffsetDuration, setAfterOffsetCurve, nodeMoveOffsets, setMoveOffsetCurve, supportsEntranceOffsets } from '../core/move-offsets';
import { actorCurveProperties } from '../core/actor-animation';
import { visualEasingLabels } from '../core/animation-easing';
import { visualCurve } from '../core/visual-object';
import { NumberField } from './Inspector';
import { Field } from './components';
import { PropertyFrameTimeline } from './PropertyFrameTimeline';
import { movedFrameLast } from '../core/timeline-keyframe-edit';

export const entranceOffsetFields = { x: ['横向偏移', 100], y: ['纵向偏移', 100], scale: ['缩放偏移', 100], rotation: ['旋转偏移', 1], opacity: ['不透明度偏移', 100] } as const;
type EditOffset = (change: (node: BlueprintNode) => void, separate?: boolean) => boolean | void;
export function EntranceOffsetsEditor({ node, edit, onSeek, start = 0, duration, context = node }: { node: BlueprintNode; edit: EditOffset; onSeek?: (time: number) => void; start?: number; duration?: number; context?: unknown }) {
  if (!supportsEntranceOffsets(node)) return null;
  let curves: ReturnType<typeof nodeMoveOffsets>;
  try { curves = nodeMoveOffsets(node); } catch { return <section><p>入场偏移数据无效。</p><button onClick={() => edit(target => { delete target.properties.moveOffsets; })}>清除无效入场偏移</button></section>; }
  return <><details className="ui-property-group entrance-offsets-editor"><summary>入场过程中修正轨迹</summary>
    <p className="muted">例如让滑入的角色中途抬高再落下。0～100% 对应入场开始到结束；数值叠加在原轨迹上，0 表示不改变。位置、缩放和不透明度用百分比，旋转用角度。</p>
    {actorCurveProperties.map(key => {
      const [label, multiplier] = entranceOffsetFields[key], frames = curves?.[key];
      const set = (next: typeof frames, separate = false) => edit(target => setMoveOffsetCurve(target, key, next), separate);
      const seek = onSeek && duration !== undefined ? (percent: number) => onSeek(start + percent / 100 * duration) : undefined;
      return <section key={key} aria-label={label + '曲线'}>
        <Field label={label + '曲线'}><input type="checkbox" checked={!!frames?.length} onChange={event => set(event.target.checked ? [{ at: 0, value: 0, easing: 'linear' }, { at: 1, value: 0, easing: 'linear' }] : undefined)} /></Field>
        {frames && <PropertyFrameTimeline context={context} frames={frames.map(frame => ({ ...frame, at: frame.at * 100 }))} duration={100} maxTime={100} start={0} unit="%" label={label} onSeek={seek} onChange={(next, operation) => set(movedFrameLast(next, operation).map(frame => ({ ...frame, at: frame.at / 100 })), true)} />}
        {frames?.map((frame, index) => <div className="timeline-keyframe" key={index}>
          <NumberField label={label + '帧 ' + (index + 1) + ' 进度 %'} value={frame.at * 100} min={0} max={100} step={1} onChange={at => set([...frames.filter((_, i) => i !== index), { ...frame, at: Math.max(0, Math.min(1, at / 100)) }])} />
          <NumberField label={label + '帧 ' + (index + 1) + ' 数值'} value={frame.value * multiplier} step={1} onChange={value => set(frames.map((item, i) => i === index ? { ...item, value: value / multiplier } : item))} />
          <Field label={label + '帧 ' + (index + 1) + ' 缓动'}><select value={frame.easing} onChange={event => set(frames.map((item, i) => i === index ? { ...item, easing: event.target.value as typeof frame.easing } : item))}>{Object.entries(visualEasingLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
          {seek && <button onClick={() => seek(frame.at * 100)}>定位{label}帧</button>}
          <button onClick={() => set(frames.filter((_, i) => i !== index))}>删除{label}帧 {index + 1}</button>
        </div>)}
        {frames && <button disabled={frames.length >= 64} onClick={() => {
          const points = [0, ...frames.map(frame => frame.at), 1].sort((a, b) => a - b);
          let at = .5, gap = -1;
          for (let i = 1; i < points.length; i++) if (points[i] - points[i - 1] > gap) { gap = points[i] - points[i - 1]; at = (points[i] + points[i - 1]) / 2; }
          set([...frames, { at, value: visualCurve({ curves }, key, at, 0), easing: 'linear' }]);
        }}>添加{label}帧</button>}
      </section>;
    })}
  </details><AfterOffsetsEditor node={node} edit={edit} context={context} onSeek={onSeek} start={start + (duration ?? 0)} /></>;
}

export function ShowOffsetsEditor({ action, onChange }: { action: Extract<StageAction, { kind: 'show' }>; onChange: (action: StageAction) => void }) {
  const node: BlueprintNode = { id: 'entrance_offset_adapter', type: 'savedAction', name: '角色入场', x: 0, y: 0, collapsed: false, pins: [], properties: { action: JSON.stringify(action) } };
  return <EntranceOffsetsEditor node={node} edit={change => { change(node); onChange(actionSchema.parse(JSON.parse(String(node.properties.action)))); }} />;
}

export function AfterOffsetsEditor({node, edit, onSeek, start = 0, context = node}: {node: BlueprintNode; edit: EditOffset; onSeek?: (time:number)=>void; start?: number; context?: unknown}) {
  let curves: ReturnType<typeof nodeAfterOffsets>;
  try { curves = nodeAfterOffsets(node); } catch { return <section><p>入场后关键帧数据无效。</p><button onClick={()=>edit(target=>{delete target.properties.afterOffsets;})}>清除无效入场后关键帧</button></section>; }
  const end = Math.max(1, afterOffsetDuration(curves));
  return <details className="ui-property-group after-offsets-editor"><summary>入场结束后继续运动</summary>
    <p className="muted">例如角色到位后再轻轻晃动。0 秒从入场结束算起，数值叠加在到位的姿态上；调整入场时长只改变这段运动的开始时间。</p>
    {actorCurveProperties.map(key=>{const [label,multiplier]=entranceOffsetFields[key],frames=curves?.[key];const set=(next:typeof frames,separate=false)=>edit(target=>setAfterOffsetCurve(target,key,next),separate);return <section key={key}>
      <Field label={'入场后'+label}><input type="checkbox" checked={!!frames?.length} onChange={event=>set(event.target.checked?[{at:0,value:0,easing:'linear'},{at:1,value:0,easing:'linear'}]:undefined)} /></Field>
      {frames && <PropertyFrameTimeline context={context} frames={frames} duration={end} start={start} label={'入场后'+label} onSeek={onSeek} onChange={(next, operation) => set(movedFrameLast(next, operation), true)} />}
      {frames?.map((frame,index)=><div className="timeline-keyframe" key={index}>
        <NumberField label={'入场后'+label+'帧 '+(index+1)+' 秒'} value={frame.at} min={0} step={.1} onChange={at=>set([...frames.filter((_,i)=>i!==index),{...frame,at}])} />
        <NumberField label={'入场后'+label+'帧 '+(index+1)+' 数值'} value={frame.value*multiplier} step={1} onChange={value=>set(frames.map((item,i)=>i===index?{...item,value:value/multiplier}:item))} />
        <Field label={'入场后'+label+'帧 '+(index+1)+' 缓动'}><select value={frame.easing} onChange={event=>set(frames.map((item,i)=>i===index?{...item,easing:event.target.value as typeof frame.easing}:item))}>{Object.entries(visualEasingLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
        {onSeek&&<button onClick={()=>onSeek(start+frame.at)}>定位入场后{label}帧</button>}
        <button onClick={()=>set(frames.filter((_,i)=>i!==index))}>删除入场后{label}帧 {index+1}</button>
      </div>)}
      {frames&&<button disabled={frames.length>=64} onClick={()=>set([...frames,{at:end+1,value:frames.at(-1)!.value,easing:'linear'}])}>添加入场后{label}帧</button>}
    </section>;})}
  </details>;
}
