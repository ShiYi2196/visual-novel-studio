import { blueprintValueLabel } from './blueprint';
import type { BlueprintTraceFrame } from './blueprint-trace';
import type { Project } from './model';
import { objectEventLabel } from './object-event';
import { isObjectEventAction } from './object-event-actions';
import { sameProjectValue } from './project-history';
import { projectGraphs } from './project-resources';
import { projectStageObjects } from './stage-object-projection';

export function objectEventTraceSource(project: Project, frame?: BlueprintTraceFrame) {
  if (!frame?.objectEvent || frame.parentId !== undefined) return;
  const { nodeId, lineId, actionIndex } = frame.objectEvent;
  const node = project.nodes.find(item => item.id === nodeId);
  if (node?.kind !== 'passage') return;
  const lineIndex = node.lines.findIndex(item => item.id === lineId);
  const line = node.lines[lineIndex], action = line?.actions[actionIndex];
  if (!isObjectEventAction(action) || action.afterBlueprintId !== frame.graphId) return;
  const graph = projectGraphs(project).find(item => item.id === frame.graphId);
  if (!graph) return;
  const label = objectEventLabel(project, line, action, actionIndex);
  return { location: frame.objectEvent, node, line, lineIndex, action, graph, label };
}

export function objectEventTraceInputs(project: Project, source: NonNullable<ReturnType<typeof objectEventTraceSource>>) {
  const inputs = source.action.afterBlueprintInputs;
  return source.graph.exposedInputs.map(pin => {
    const override = !!inputs && Object.hasOwn(inputs, pin.id);
    const value = override ? inputs[pin.id] : pin.defaultValue;
    const label = value === undefined ? '未设置'
      : pin.dataType === 'scene' ? project.scenes.find(scene => scene.id === value)?.name ?? '未指定场景'
      : pin.dataType === 'stageObject' ? projectStageObjects(project).find(object => object.id === value)?.label ?? '未指定舞台对象'
      : blueprintValueLabel(project, value, pin.dataType);
    return { id: pin.id, name: pin.name, label, override };
  });
}

export function currentObjectEventLocation(snapshot: Project, current: Project, frame: BlueprintTraceFrame) {
  if (snapshot.id !== current.id) return;
  const before = objectEventTraceSource(snapshot, frame), after = objectEventTraceSource(current, frame);
  if (!before || !after || before.line.speakerId !== after.line.speakerId || !sameProjectValue(before.action, after.action)
    || !sameProjectValue(before.graph.exposedInputs, after.graph.exposedInputs)) return;
  return after.location;
}
