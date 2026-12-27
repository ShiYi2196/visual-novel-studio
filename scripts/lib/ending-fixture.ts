import type { Project, StoryNode, StageAction } from '../../src/core/model';
import { expandPreviewActions, previewActionContext } from '../../src/core/preview-actions';

export function endingCaption(project: Project, node: StoryNode | string): string {
  const selected = typeof node === 'string' ? project.nodes.find(item => item.id === node) : node;
  const passage = selected?.kind === 'passage' ? selected : project.nodes.find(item => item.kind === 'passage' && item.next === selected?.id);
  if (passage?.kind !== 'passage') throw new Error('Ending fixture has no performance');
  const texts = (action: StageAction): string[] => action.kind === 'visual' ? [...(action.content === 'text' ? [action.text] : []), ...(action.children ?? []).flatMap(texts)] : [];
  return expandPreviewActions(project, passage.lines.flatMap(line => line.actions), previewActionContext(project)).flatMap(texts).join('\n');
}
