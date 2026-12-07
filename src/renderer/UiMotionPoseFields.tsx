import { useMemo } from 'react';
import { Diamond } from 'lucide-react';
import type { UiAnimationProperty } from '../core/ui-animation';
import { previewUiPagePoseRetime, uiPagePoseFieldProblem, type UiPagePose, type UiPagePoseField } from '../core/ui-animation-page-pose';
import { uiProperties } from '../core/ui-properties';
import { NumberInput } from './NumberInput';
import { NumericEditContext, type NumericEditControls } from './NumericEditContext';
import type { UiAnimationClock } from './UiAnimationClock';
import { uiMotionCanvasValue, useUiMotionCanvasPose, useUiMotionDragPreview } from './UiMotionDragPreview';
import { useTimelineValue } from './TimelineClock';
import './ui-motion-pose-fields.css';

const names: Record<UiAnimationProperty, string> = { x: '位置 X', y: '位置 Y', width: '宽度', height: '高度', scaleX: '缩放 X', scaleY: '缩放 Y', layoutRotation: '旋转（°）', opacity: '不透明度', value: '进度' };
const order: UiAnimationProperty[] = ['x', 'y', 'width', 'height', 'scaleX', 'scaleY', 'layoutRotation', 'opacity', 'value'];

export function UiMotionPoseFields({ player, fields, trackCount, selection, owner, values, controls, onValue, onKey }: {
  player: UiAnimationClock; fields: readonly UiPagePoseField[]; trackCount: number; selection: string; owner?: string; values?: Readonly<UiPagePose>;
  controls: NumericEditControls; onValue(property: UiAnimationProperty, value: number): void; onKey(property: UiAnimationProperty): void;
}) {
  const time = useTimelineValue(player.clock, current => current);
  const drag = useUiMotionCanvasPose(), retime = useUiMotionDragPreview();
  const moved = useMemo(() => previewUiPagePoseRetime(fields, retime), [fields, retime]);
  return <fieldset className="ui-motion-pose-fields"><legend>播放头姿态</legend>
    <header><strong title={selection}>{selection}</strong><output aria-label="当前姿态时间">{Number(time.toFixed(4))} 秒</output></header>
    {owner && <small>位置与变换：{owner}</small>}
    <NumericEditContext.Provider value={controls}><div className="ui-motion-pose-grid">{order.map(property => {
      const field = fields.find(item => item.property === property); if (!field) return null;
      const { min, max, name } = uiProperties[property], problem = uiPagePoseFieldProblem(field, time, trackCount);
      const pending = values?.[property], curve = moved?.field === field ? moved : undefined, live = uiMotionCanvasValue(drag, field.target.id, time, property);
      const value = live ?? curve?.sample(time) ?? pending ?? field.sample(time), keyed = (curve?.keys ?? field.track?.keys)?.some(key => key.time === time), label = names[property];
      const disabled = player.playing || !!problem || !!curve || live !== undefined;
      return <div className="ui-motion-pose-cell" key={property} data-pending={pending !== undefined || undefined} data-live={live !== undefined || !!curve || undefined}>
        <label title={problem ?? name}><span>{label}</span><NumberInput data-motion-pose-field={property} data-project-history="true" aria-label={'播放头姿态：' + label} undoWithProject disabled={disabled} min={min} max={max} step={property === 'layoutRotation' ? 1 : .01} value={Number(value.toFixed(8))} onChange={event => onValue(property, event.currentTarget.valueAsNumber)}/></label>
        <button type="button" className="icon-button" aria-label={'记录姿态关键帧：' + label} title={problem ?? (keyed ? '选择此关键帧' : '在播放头记录' + label)} disabled={disabled} onClick={() => onKey(property)}><Diamond size={12} fill={keyed ? 'currentColor' : 'none'}/></button>
      </div>;
    })}</div></NumericEditContext.Provider>
    {!fields.length && <small>此组件没有可动画属性。</small>}
    {fields[0]?.blocked && fields.every(field => field.blocked === fields[0].blocked) && <small>{fields[0].blocked}</small>}
  </fieldset>;
}
