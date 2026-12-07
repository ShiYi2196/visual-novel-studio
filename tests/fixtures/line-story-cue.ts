import { addLineTrack, createLinePerformance, putLineCue } from '../../src/core/line-performance';
import type { LineStoryCue } from '../../src/core/line-story-cue';
import { createProject, type StoryNode } from '../../src/core/model';
import { withAuthorWorkflowFormat } from '../../src/core/project-format';

export const storyCue = (command: LineStoryCue['command']): LineStoryCue => ({ kind: 'storyCue', command });
export function lineStoryFixture() {
  const project = createProject('本句写参与转入剧情');
  project.playerDefaults = { fullscreen: false, textSpeed: 0 };
  project.variables = [{ id: 'score', name: '积分', type: 'number', initial: 10, persistent: false }];
  const base = { sceneId: project.scenes[0].id, x: 120, y: 160 };
  const sheet = createLinePerformance('score_sheet'), track = addLineTrack(sheet, 'command');
  sheet.waitForEnd = true;
  const write = (at: number, mode: 'set' | 'add' | 'subtract', value: number) => putLineCue(sheet, track.id, at, storyCue({ operation: 'set', variableId: 'score', mode, value }));
  write(0, 'set', 5); write(.025, 'add', 4); write(.05, 'subtract', 2);
  putLineCue(sheet, track.id, .05, storyCue({ operation: 'route', targetId: 'check' }));
  write(.05, 'set', 98); write(.12, 'set', 99);
  const arrival: Extract<StoryNode, { kind: 'passage' }> = { ...base, id: 'arrival', name: '起点', kind: 'passage', next: 'missed', lines: [{ id: 'departing', text: 'Old line.', actions: [sheet] }] };
  project.nodes = [arrival,
    { ...base, id: 'check', kind: 'condition', name: '判断积分', condition: { kind: 'compare', variableId: 'score', operator: 'eq', value: 7 }, yes: 'pick', no: 'missed' },
    { ...base, id: 'pick', kind: 'choice', name: '实际选项', prompt: '', choices: [{ id: 'accept', text: 'Enter archive', target: 'archive' }, { id: 'play', text: 'Play', target: 'game' }] },
    { ...base, id: 'game', kind: 'minigame', name: '点击玩法', template: 'timedClicks', title: 'Button game', prompt: 'Click once', password: '', caseSensitive: false, attempts: 1, targetClicks: 1, timeLimit: 20, success: 'archive', failure: 'missed', cancel: 'missed' },
    { ...base, id: 'archive', kind: 'passage', name: '档案', next: 'finish', lines: [{ id: 'result', text: 'Archive reached.', actions: [] }] },
    { ...base, id: 'missed', kind: 'passage', name: '未触发', next: 'finish', lines: [{ id: 'miss', text: 'Missed.', actions: [] }] },
    { ...base, id: 'finish', kind: 'end', name: '结束' },
  ];
  project.entryId = arrival.id;
  return { project: withAuthorWorkflowFormat(project), sheet };
}
