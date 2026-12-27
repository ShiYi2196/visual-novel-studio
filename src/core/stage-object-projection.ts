import { actorInstanceReferences, actorKey } from './actor-instance';
import { actionSchema, effectiveCharacter, projectSchema, type Project, type VisualObject } from './model';
import { projectGraphs } from './project-resources';
import { stageObjectId, stageObjectTargetKey, type StageObjectTarget } from './stage-object-schema';
import { textCommandAction } from './text-script';

export interface ProjectStageObject {
  id: string;
  target: StageObjectTarget;
  label: string;
  subtitle: string;
  assetId?: string;
  width?: number;
  height?: number;
}

function visualActions(project: Project): VisualObject[] {
  const actions: VisualObject[] = [], add = (action: unknown) => {
    const result = actionSchema.safeParse(action);
    if (!result.success) return;
    if (result.data.kind === 'visual') actions.push(result.data);
    if (result.data.kind === 'linePerformance') for (const cue of result.data.cues) if (cue.action.kind === 'visual') actions.push(cue.action);
  };
  const command = (source: string) => add(textCommandAction(project, source));
  for (const node of project.nodes) if (node.kind === 'passage') for (const line of node.lines) line.actions.forEach(add);
  for (const scene of project.scenes) scene.entryActions?.forEach(add);
  for (const effect of project.effects) {
    effect.actions?.forEach(add);
    effect.commands.forEach(command);
  }
  for (const character of project.characters) for (const feature of effectiveCharacter(project, character.id)?.features ?? []) feature.actions?.forEach(add);
  for (const graph of projectGraphs(project)) for (const node of graph.nodes) {
    if (node.type === 'sceneAction' && typeof node.properties.command === 'string') command(node.properties.command);
    const source = node.properties.action;
    if (typeof source === 'string') { try { add(JSON.parse(source)); } catch { continue; } }
    else if (source) add(source);
  }
  const unique = new Map<string, VisualObject>();
  for (const action of actions) unique.set(action.instanceId, action);
  return [...unique.values()];
}

export function projectStageObjects(project: Project): ProjectStageObject[] {
  const actors = actorInstanceReferences(project).filter(actor => actor.characterId && actorKey(actor) !== '');
  const rows: ProjectStageObject[] = actors.flatMap(actor => {
    const character = effectiveCharacter(project, actor.characterId);
    if (!character) return [];
    const target: StageObjectTarget = { kind: 'actor', characterId: actor.characterId, ...(actor.instanceId ? { instanceId: actor.instanceId } : {}) };
    return [{ id: stageObjectId(target), target, label: character.name, subtitle: `角色${actor.instanceId ? ` · 实例 ${actor.instanceId}` : ''}`, assetId: character.expressions.find(expression => expression.id === character.defaultExpressionId)?.assetId ?? character.expressions[0]?.assetId }];
  });
  for (const object of visualActions(project)) {
    const target: StageObjectTarget = { kind: 'visual', instanceId: object.instanceId };
    rows.push({ id: stageObjectId(target), target, label: object.name, subtitle: `视觉对象 · ${object.content}`, assetId: object.assetId, width: object.width, height: object.height });
  }
  return rows.sort((first, second) => first.label.localeCompare(second.label, 'zh-CN') || first.id.localeCompare(second.id));
}

export function stageObjectReferenceProblem(project: Project, target: StageObjectTarget): string | undefined {
  const key = stageObjectTargetKey(target);
  return projectStageObjects(project).some(item => stageObjectTargetKey(item.target) === key) ? undefined : '此舞台对象在工程中已不存在，请重新连接。';
}

export function stageObjectProjectIsValid(project: unknown): boolean {
  return projectSchema.safeParse(project).success;
}
