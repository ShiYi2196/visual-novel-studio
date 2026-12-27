import { attachCreatorBranch, creatorBranchLayout, creatorBranchPoint, insideControlBlock } from './creator-branch';
import { makeId, targets, type PassageNode, type Project, type StoryLine, type StoryNode } from './model';
import { addParameter, storyParametersId } from './parameter-sets';
import { matches } from './preview-route';
import { sameProjectValue } from './project-history';
import { scanTextComments } from './text-comments';
import { setLineText } from './text-spans';
import { uiStoryPlaybackEntryIds } from './ui-story-playback-target';

export const creatorChoiceOrdinals = ['一', '二', '三', '四', '五', '六'] as const;

export interface RememberedCreatorChoice {
  mode?: 'remember';
  prompt: string;
  options: [string, string];
  bridge: string;
  results: [string, string];
}

export interface DirectCreatorChoice {
  mode: 'direct';
  prompt: string;
  options: string[];
  bridge: '';
  results: string[];
}

export type CreatorChoice = RememberedCreatorChoice | DirectCreatorChoice;

function contentProblem(input: CreatorChoice): string | undefined {
  const direct = input?.mode === 'direct';
  if (!direct && input?.mode !== undefined && input.mode !== 'remember') return '请选择有效的分支方式。';
  if (!Array.isArray(input?.options) || !Array.isArray(input.results) || input.options.length !== input.results.length
    || input.options.length < 2 || input.options.length > (direct ? creatorChoiceOrdinals.length : 2)) {
    return direct ? '请填写 2～6 个选项，并为每项填写一句回应。' : '请填写两个选项和两句对应的回应。';
  }
  if (direct && input.bridge) return '直接分支不使用共同旁白。';
  const fields = [input.prompt, ...input.options, ...input.results];
  if (!direct) fields.push(input.bridge);
  if (fields.some(text => typeof text !== 'string' || !text.trim())) return direct ? '问题、选项和对应的回应都不能为空。' : '问题、两个选项、过渡旁白和两句回应都不能为空。';
  if (fields.some(text => /[\r\n\0]/.test(text))) return '每项只能填写一行文字，不能包含换行或空字符。';
  if (scanTextComments(input.prompt).ranges.length) return '问题中不能包含剧本注释，请去掉 // 或 /*。';
  if (new Set(input.options.map(text => text.trim())).size !== input.options.length) return direct ? '各个选项的文字需要不同。' : '两个选项的文字需要不同。';
  if (new Set(input.results.map(text => text.trim())).size !== input.results.length) return direct ? '请为各个选项填写不同的回应。' : '请为两个选项填写不同的回应。';
}

export function creatorChoiceProblem(project: Project, passageId: string): string | undefined {
  const point = creatorBranchPoint(project, passageId, '选择');
  return typeof point === 'string' ? point : undefined;
}

export function insertCreatorChoice(project: Project, passageId: string, input: CreatorChoice): string {
  const point = creatorBranchPoint(project, passageId, '选择');
  if (typeof point === 'string') throw new Error(point);
  const problem = contentProblem(input);
  if (problem) throw new Error(problem);

  const { title, create, reply: createReply, additions } = creatorBranchLayout(project, point);
  function reply(column: number, position: number) {
    return createReply(column, position, `选项${creatorChoiceOrdinals[position]}回应`, input.results[position]);
  }

  const choice = create('choice', 0, (input.options.length - 1) / 2);
  choice.prompt = input.prompt.trim();
  if (input.mode === 'direct') {
    choice.choices = input.options.map((text, position) => ({
      id: choice.choices[position]?.id ?? makeId('option'), text, target: reply(1, position),
    }));
  } else {
    const variableId = addParameter(project, storyParametersId, 'boolean', { persistent: false, resetWithSettings: false });
    project.variables.find(item => item.id === variableId)!.name = `${title} · 是否选一`;
    const writes = [create('set', 1, 0, '记住选项一', variableId), create('set', 1, 1, '记住选项二', variableId)];
    const bridge = create('passage', 2, 0.5, '共同旁白');
    const check = create('condition', 3, 0.5, '判断选择', variableId);
    bridge.lines[0].text = input.bridge;
    bridge.next = check.id;
    check.condition = { kind: 'compare', variableId, operator: 'eq', value: true };
    check.yes = reply(4, 0);
    check.no = reply(4, 1);
    for (const [position, write] of writes.entries()) {
      choice.choices[position].text = input.options[position];
      choice.choices[position].target = write.id;
      write.value = position === 0;
      write.next = bridge.id;
    }
  }

  return attachCreatorBranch(project, point, additions);
}

function isNarration(node?: StoryNode): node is PassageNode {
  return node?.kind === 'passage' && node.lines.length === 1 && !node.lines[0].silent && !node.lines[0].speakerId;
}

function rememberedBranches(project: Project, nodes: ReadonlyMap<string, StoryNode>, paths: (StoryNode | undefined)[]) {
  if (paths.length !== 2) return;
  const [left, right] = paths;
  if (left?.kind !== 'set' || right?.kind !== 'set' || left.operation !== 'set' || right.operation !== 'set' || left.when || right.when) return;
  if (left.variableId !== right.variableId || left.next !== right.next || left.value === right.value) return;
  const bridge = nodes.get(left.next ?? '');
  if (!isNarration(bridge)) return;
  const check = nodes.get(bridge.next ?? '');
  if (check?.kind !== 'condition' || check.textBlock || check.condition.kind !== 'compare' || check.condition.variableId !== left.variableId) return;
  const variable = project.variables.find(item => item.id === left.variableId);
  if (!variable || variable.source || variable.type !== 'boolean' && variable.type !== 'number') return;
  if ([variable.initial, left.value, right.value, check.condition.value].some(value => typeof value !== variable.type)) return;
  if (variable.type === 'boolean' && !['eq', 'ne'].includes(check.condition.operator)) return;
  const leftMatches = matches(check.condition, { [variable.id]: left.value });
  if (leftMatches === matches(check.condition, { [variable.id]: right.value })) return;

  const yes = nodes.get(check.yes ?? ''), no = nodes.get(check.no ?? '');
  if (!isNarration(yes) || !isNarration(no)) return;
  return { inner: [left, right, bridge, check, yes, no], bridge: bridge.lines[0], replies: leftMatches ? [yes, no] : [no, yes] };
}

function choiceParts(project: Project, choiceId: string) {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const choice = nodes.get(choiceId);
  if (nodes.size !== project.nodes.length || choice?.kind !== 'choice') return;
  const options = choice.choices;
  if (options.length < 2 || options.length > creatorChoiceOrdinals.length || options.some(option => !option.id || option.condition || !option.target)) return;
  if (new Set(options.map(option => option.id)).size !== options.length) return;
  const paths = options.map(option => nodes.get(option.target!));
  const branches = paths.every(isNarration) ? { inner: paths, replies: paths, bridge: undefined } : rememberedBranches(project, nodes, paths);
  if (!branches) return;
  const { inner, bridge, replies } = branches;
  const next = nodes.get(replies[0].next ?? '');
  const ids = new Set(inner.map(node => node.id));
  if (!next || next.kind === 'start' || next.id === choiceId || ids.has(next.id) || ids.size !== inner.length) return;
  if (replies.some(reply => reply.next !== next.id) || inner.some(node => node.sceneId !== choice.sceneId || node.storyOwnerId !== choice.storyOwnerId)) return;
  const lineIds = inner.flatMap(node => isNarration(node) ? [node.lines[0].id] : []);
  if (new Set(lineIds).size !== lineIds.length) return;
  if (ids.has(project.entryId) || insideControlBlock(project, choice, ids)) return;
  let entrances = project.entryId === choiceId ? 1 : 0;
  for (const node of project.nodes) {
    if (node.storyOwnerId && ids.has(node.storyOwnerId) || node.kind === 'call' && node.callScope?.kind === 'passage' && ids.has(node.callScope.id)) return;
    if (node.id === choiceId || ids.has(node.id)) continue;
    for (const { target } of targets(node)) {
      if (target && ids.has(target)) return;
      if (!bridge && target === choiceId) {
        entrances++;
        if (node.id === next.id || entrances > 1) return;
      }
    }
  }
  if (uiStoryPlaybackEntryIds(project).some(id => ids.has(id))) return;

  const lines = replies.map(reply => reply.lines[0]);
  const content: CreatorChoice = bridge ? {
    prompt: choice.prompt, options: [options[0].text, options[1].text], bridge: bridge.text, results: [lines[0].text, lines[1].text],
  } : {
    mode: 'direct', prompt: choice.prompt, options: options.map(option => option.text), bridge: '', results: lines.map(line => line.text),
  };
  if (!contentProblem(content)) return { choice, bridge, replies: lines, content };
}

export function readCreatorChoice(project: Project, choiceId: string): CreatorChoice | undefined {
  return choiceParts(project, choiceId)?.content;
}

function updateLine(line: StoryLine, text: string) {
  if (line.text !== text) setLineText(line, text);
}

export function updateCreatorChoice(project: Project, choiceId: string, input: CreatorChoice, initial?: CreatorChoice): void {
  const parts = choiceParts(project, choiceId);
  if (!parts) throw new Error('这段选择已不是可直接编辑的简单分支，请在剧情图中修改。');
  if (initial && !sameProjectValue(initial, parts.content)) throw new Error('这段选择已发生变化，请重新打开后修改。');
  const problem = contentProblem(input);
  if (problem) throw new Error(problem);
  if ((input.mode === 'direct') !== (parts.content.mode === 'direct') || input.options.length !== parts.replies.length) {
    throw new Error('已连线的选择只能修改文字。请在剧情图中调整分支方式或选项数量。');
  }
  if (parts.choice.prompt !== input.prompt) parts.choice.prompt = input.prompt.trim();
  if (parts.bridge) updateLine(parts.bridge, input.bridge);
  for (const [position, reply] of parts.replies.entries()) {
    parts.choice.choices[position].text = input.options[position];
    updateLine(reply, input.results[position]);
  }
}
