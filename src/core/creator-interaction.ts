import { attachCreatorBranch, creatorBranchLayout, creatorBranchPoint } from './creator-branch';
import { makeId, type Project } from './model';

export function creatorInteractionProblem(project: Project, passageId: string): string | undefined {
  const point = creatorBranchPoint(project, passageId, '点击互动');
  return typeof point === 'string' ? point : undefined;
}

export function insertCreatorInteraction(project: Project, passageId: string): string {
  const point = creatorBranchPoint(project, passageId, '点击互动');
  if (typeof point === 'string') throw new Error(point);
  if (point.next.kind === 'interaction') return point.next.id;

  const { create, reply, additions } = creatorBranchLayout(project, point);
  const interaction = create('interaction', 0, 0.5);
  interaction.hotspots = [
    { id: interaction.hotspots[0].id, name: '左侧', x: 0.1, y: 0.25, width: 0.3, height: 0.4, target: reply(1, 0, '左侧回应', '我朝左边看了看。') },
    { id: makeId('hotspot'), name: '右侧', x: 0.6, y: 0.25, width: 0.3, height: 0.4, target: reply(1, 1, '右侧回应', '我转头看向右边。') },
  ];
  interaction.cancel = point.next.id;
  return attachCreatorBranch(project, point, additions);
}
