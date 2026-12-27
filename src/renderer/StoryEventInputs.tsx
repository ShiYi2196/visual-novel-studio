import type { BlueprintGraph, BlueprintValue, Project } from '../core/model';
import { sameProjectValue } from '../core/project-history';
import { BlueprintCallFields } from './BlueprintCallFields';
import type { AssetUrl } from './StageEditor';

export type EventInputs = Record<string, BlueprintValue>;

export function eventInputEdit(graph: BlueprintGraph, before?: EventInputs, after?: EventInputs) {
  const changed = graph.exposedInputs.filter(pin => !sameProjectValue(before?.[pin.id], after?.[pin.id]));
  const pin = changed.length === 1 ? changed[0] : undefined;
  const typing = pin && ['number', 'string', 'any'].includes(pin.dataType) && before && after && Object.hasOwn(before, pin.id) && Object.hasOwn(after, pin.id);
  return { label: !after ? '恢复事件默认参数' : pin ? `设置事件参数「${pin.name}」` : '设置事件参数', separate: !typing };
}

export function StoryEventInputs({ project, graph, inputs, onChange, assetUrl, speakerId, disabled }: {
  project: Project; graph: BlueprintGraph; inputs?: EventInputs; onChange: (inputs?: EventInputs) => void;
  assetUrl?: AssetUrl; speakerId?: string; disabled?: boolean;
}) {
  const count = Object.keys(inputs ?? {}).length;
  if (!graph.exposedInputs.length && !count) return null;
  return <fieldset className="story-event-inputs" disabled={disabled} aria-label="本次参数">
    <div className="module-action-row">
      <strong>本次参数{count ? ` · ${count} 项已单独设置` : ''}</strong>
      {count > 0 && <button type="button" className="small-button" onClick={() => onChange()}>全部恢复默认</button>}
    </div>
    <p>勾选后只改这一次，未勾选的跟随蓝图默认值。</p>
    <BlueprintCallFields project={project} graph={graph} inputs={inputs} onChange={onChange} speakerId={speakerId} assetUrl={assetUrl} compact />
  </fieldset>;
}
