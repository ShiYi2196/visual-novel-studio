import { useMemo } from 'react';
import type { BlueprintTraceFrame } from '../core/blueprint-trace';
import type { Project } from '../core/model';
import { objectEventTraceInputs, objectEventTraceSource } from '../core/object-event-trace';

export type LocateObjectEvent = (frame: BlueprintTraceFrame) => void;

export function ObjectEventOrigin({ project, frame, onLocate }: {
  project: Project; frame?: BlueprintTraceFrame; onLocate?: LocateObjectEvent;
}) {
  const source = useMemo(() => objectEventTraceSource(project, frame), [project, frame]);
  const inputs = useMemo(() => source && objectEventTraceInputs(project, source), [project, source]);
  if (!source || !frame) return null;
  return <section className="object-event-origin" aria-label="对象事件来源">
    <div><strong>触发指令 · {source.label}</strong>
      {onLocate && <button type="button" className="small-button" onClick={() => onLocate(frame)}>定位对象事件</button>}
    </div>
    <span>{source.node.name} · 第 {source.lineIndex + 1} 句 · 指令 {source.location.actionIndex + 1}</span>
    {inputs && inputs.length > 0 && <details open={inputs.length <= 3}>
      <summary>调用参数 · {source.graph.name}</summary>
      <ul>{inputs.map(input => <li key={input.id}><span>{input.name}</span><strong>{input.label}</strong><small>{input.override ? '本次' : '默认'}</small></li>)}</ul>
    </details>}
  </section>;
}
