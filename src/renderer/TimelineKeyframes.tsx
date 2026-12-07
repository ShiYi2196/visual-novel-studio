import type { Project, StageAction } from '../core/model';
import { actorInstanceLabel } from '../core/actor-instance';
import { importActorKeyframeStation } from '../core/character-station-import';
import { KeyframeEditor } from './Inspector';
import { VisualCurvesEditor } from './VisualCurvesEditor';
import { createVisualObject } from '../core/visual-object';
import { actorAnimationDuration, actorCurveProperties } from '../core/actor-animation';
import { editPoseKeyframe } from '../core/timeline-keyframe-edit';
import { PoseKeyframeHeading } from './PoseKeyframeHeading';

export function TimelineKeyframes({ project, action, start, onChange, onSeek }: {
  project: Project; action: Extract<StageAction, { kind: 'animate' }>; start: number;
  onChange: (action: Extract<StageAction, { kind: 'animate' }>, separate?: boolean) => void; onSeek: (time: number) => void;
}) {
  let at = start;
  return <section aria-label="角色关键帧" className="timeline-keyframes" data-pose-keyframe-list="">
    <p>目标：{project.characters.find(character => character.id === action.characterId)?.name ?? action.characterId} · {actorInstanceLabel(action.instanceId)}。时长表示从上一帧到达这一帧所需的秒数。</p>
    <VisualCurvesEditor context={project} object={{ ...createVisualObject('solid'), keyframes: action.keyframes, duration: actorAnimationDuration(action), curves: action.curves }} properties={actorCurveProperties} start={start} onSeek={onSeek} onChange={(object, separate) => onChange({ ...action, curves: object.curves }, separate)} />
    {action.keyframes.map((frame, index) => {
      at += frame.duration; const position = at;
      return <details key={index} open className="timeline-keyframe">
        <PoseKeyframeHeading context={project} frames={action.keyframes} index={index} start={start} label={'关键帧 ' + (index + 1)} change={keyframes => onChange({ ...action, keyframes }, true)} seek={onSeek} />
        <div className="field-row"><button onClick={() => onSeek(position)}>定位此帧</button><button disabled={action.keyframes.length <= 1} onClick={() => {
          const result = editPoseKeyframe(action.keyframes, index, { kind: 'delete' });
          if (result) onChange({ ...action, keyframes: result.frames }, true);
        }}>删除此帧</button></div>
        <KeyframeEditor stationSource={{ project, characterId: action.characterId }} onImportStation={target => onChange(importActorKeyframeStation(action, index, target), true)} frame={frame} onChange={next => onChange({ ...action, keyframes: action.keyframes.map((value, i) => i === index ? next : value) })} />
      </details>;
    })}
    <button disabled={action.keyframes.length >= 32} onClick={() => onChange({ ...action, keyframes: [...action.keyframes, { ...action.keyframes.at(-1)!, duration: 1 }] })}>添加关键帧</button>
  </section>;
}
