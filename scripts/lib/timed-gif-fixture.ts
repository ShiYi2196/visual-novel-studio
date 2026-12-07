import { blueprintFromPerformance } from '../../src/core/blueprint-authoring';
import { createProject } from '../../src/core/model';
import { addProjectGraphs } from '../../src/core/project-resources';
import { createVisualObject } from '../../src/core/visual-object';

export const signalGif = Buffer.from('R0lGODlhEAAQAIEAAP///6w4RAAAAAAAACH/C05FVFNDQVBFMi4wAwEBAAAh+QQEHgAAACwAAAAAEAAQAAAIJgABCAQQoKDBgwUHEkTIUCHDhgMfSpxIsaLFixgzatzIsaPHjAEBACH5BAVGAAIALAAAAAAQABAAgf///zGTbQAAAAAAAAgmAAUIFBCgoMGDBQcSRMhQIcOGAx9KnEixosWLGDNq3Mixo8eMAQEAIfkEBTIAAgAsAAAAABAAEACB////Qm+9AAAAAAAACCYABQgUEKCgwYMFBxJEyFAhw4YDH0qcSLGixYsYM2rcyLGjx4wBAQA7', 'base64');
export const signalColors = [[172, 56, 68], [49, 147, 109], [66, 111, 189]];
export function timedGifFixture() {
  const project = createProject('三色信号灯'), relative = 'assets/signal.gif';
  project.assets.push({ id: 'signal_gif', name: '信号灯', kind: 'image', path: relative, width: 16, height: 16 });
  const clip = Object.assign(createVisualObject('image', 'signal_gif'), { instanceId: 'signal_picture', name: '信号灯', duration: 4, width: .45, height: .45, startAt: .5 });
  const group = Object.assign(createVisualObject('group'), { instanceId: 'signal_group', name: '延迟半秒的信号', duration: 4.5, width: 1, height: 1, children: [clip] });
  const graph = blueprintFromPerformance(project, [group], '信号演出'); graph.performanceKind = 'standalone'; graph.timelineComponent = true; addProjectGraphs(project, graph);
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].text = '观察信号灯。'; passage.lines[0].actions = [group];
  return { project, clip, group, graph, relative };
}
