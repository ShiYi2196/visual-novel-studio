import { makeId, newNode, projectSchema, type Diagnostic, type PassageNode, type Project } from './model';
import { editorPluginResultSchema, type EditorPluginResult } from './editor-plugin-schema';
import { sameProjectValue, shareProjectBranches } from './project-history';
import { cloneData } from './project-mutation';
import { currentScriptText } from './script-text';
import { applyTextScript, projectToText } from './text-script';
import { setLineText } from './text-spans';
import { validateProject } from './validate';
import { saveGamePreset } from './game-presets';
import { preserveTextComments } from './text-comments';

type RenameChange = Extract<EditorPluginResult['changes'][number], { kind: 'renameResource' }>;
const resourceFields = { asset: 'assets', character: 'characters', chapter: 'chapters', scene: 'scenes', node: 'nodes' } as const;
const resourceLabels = { asset: '素材', character: '人物', chapter: '章节', scene: '小章节', node: '段落模块' } as const;

function uniqueItem<T extends { id: string }>(items: readonly T[], id: string, label: string): T {
  const matches = items.filter(item => item.id === id);
  if (matches.length !== 1) throw new Error(`找不到唯一的${label}：${id}。请重新运行插件。`);
  return matches[0];
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function indexedValues(value: unknown): Map<string, unknown> | undefined {
  if (!Array.isArray(value)) return;
  const entries = new Map<string, unknown>();
  for (const item of value) {
    const id = objectValue(item)?.id;
    if (typeof id !== 'string' || entries.has(id)) return;
    entries.set(id, item);
  }
  return entries;
}

function mergeTextChanges(original: unknown, before: unknown, after: unknown): unknown {
  if (sameProjectValue(before, after)) return cloneData(original);
  if (Array.isArray(after)) {
    const originalById = indexedValues(original), beforeById = indexedValues(before), afterById = indexedValues(after);
    if (originalById && beforeById && afterById) return after.map(item => originalById.has(item.id) && beforeById.has(item.id)
      ? mergeTextChanges(originalById.get(item.id), beforeById.get(item.id), item) : cloneData(item));
    return cloneData(after);
  }
  const originalObject = objectValue(original), beforeObject = objectValue(before), afterObject = objectValue(after);
  if (!originalObject || !beforeObject || !afterObject) return cloneData(after);
  const result = cloneData(originalObject);
  for (const key of new Set([...Object.keys(beforeObject), ...Object.keys(afterObject)])) {
    if (sameProjectValue(beforeObject[key], afterObject[key])) continue;
    if (!Object.hasOwn(afterObject, key)) delete result[key];
    else Object.defineProperty(result, key, { value: mergeTextChanges(originalObject[key], beforeObject[key], afterObject[key]), enumerable: true, configurable: true, writable: true });
  }
  return result;
}

export function editorPluginProjectSnapshot(project: Project): Project {
  if (!project.scriptText) return cloneData(project);
  const parsed = applyTextScript(project, project.scriptText.content);
  const error = parsed.issues.find(issue => issue.severity === 'error');
  if (error) throw new Error(`请先修正当前剧本第 ${error.sourceLine} 行：${error.message}`);
  const canonical = projectToText(project);
  if (project.scriptText.content === canonical) return cloneData(project);
  const baseline = applyTextScript(project, canonical).project;
  const current = mergeTextChanges(project, baseline, parsed.project) as Project;
  current.scriptText = cloneData(parsed.project.scriptText);
  return current;
}

function schemaErrors(project: Project) {
  const parsed = projectSchema.safeParse(project);
  return parsed.success ? [] : parsed.error.issues;
}

function assertNoAddedIssues<T>(before: readonly T[], after: readonly T[], key: (issue: T) => string, message: (issue: T) => string) {
  const remaining = new Map<string, number>();
  for (const issue of before) { const id = key(issue); remaining.set(id, (remaining.get(id) ?? 0) + 1); }
  for (const issue of after) {
    const id = key(issue), count = remaining.get(id) ?? 0;
    if (!count) throw new Error(`插件修改无法应用：${message(issue)}`);
    remaining.set(id, count - 1);
  }
}

function diagnosticKey(issue: Diagnostic): string {
  return JSON.stringify([issue.code, issue.message, issue.nodeId, issue.lineId, issue.assetId, issue.setting,
    issue.gameFlow?.phase, issue.gameFlow?.stepId, issue.ui?.page, issue.ui?.componentId, issue.ui?.instanceId, issue.ui?.customPageId]);
}

function serializedStoryProblems(project: Project, content: string): string[] {
  const parsed = applyTextScript(project, content), problems = parsed.issues.filter(issue => issue.severity === 'error').map(issue => JSON.stringify(['parse', issue.nodeId, issue.message]));
  const compare = (before: unknown, after: unknown, path: string[]) => {
    if (sameProjectValue(before, after)) return;
    if (Array.isArray(before) && Array.isArray(after)) {
      const beforeById = indexedValues(before), afterById = indexedValues(after);
      if (beforeById && afterById) {
        if (!sameProjectValue([...beforeById.keys()], [...afterById.keys()])) problems.push(JSON.stringify([path, [...beforeById.keys()], [...afterById.keys()]]));
        for (const [id, item] of beforeById) if (afterById.has(id)) compare(item, afterById.get(id), [...path, id]);
      } else if (before.length === after.length) before.forEach((item, index) => compare(item, after[index], [...path, String(index)]));
      else problems.push(JSON.stringify([path, before, after]));
      return;
    }
    const beforeObject = objectValue(before), afterObject = objectValue(after);
    if (beforeObject && afterObject) {
      for (const key of new Set([...Object.keys(beforeObject), ...Object.keys(afterObject)])) compare(beforeObject[key], afterObject[key], [...path, key]);
    } else problems.push(JSON.stringify([path, before, after]));
  };
  for (const field of ['entryId', 'chapters', 'scenes', 'nodes'] as const) compare(project[field], parsed.project[field], [field]);
  return problems;
}

function renameResource(project: Project, change: RenameChange): { before: string; changed: boolean } {
  const item = uniqueItem<{ id: string; name: string }>(project[resourceFields[change.resource]], change.id, resourceLabels[change.resource]);
  const before = item.name;
  if (before !== change.name) item.name = change.name;
  return { before, changed: before !== change.name };
}

export function planEditorPluginEdits(project: Project, result: EditorPluginResult): { project: Project; impacts: string[]; changed: boolean } {
  const parsed = editorPluginResultSchema.parse(result);
  if (!parsed.changes.length) return { project, impacts: [], changed: false };
  const before = editorPluginProjectSnapshot(project), candidate = cloneData(before), impacts: string[] = [];
  for (const change of parsed.changes) {
    if (change.kind === 'renameResource') {
      const renamed = renameResource(candidate, change);
      if (renamed.changed) impacts.push(`${resourceLabels[change.resource]}「${renamed.before}」改名为「${change.name}」。`);
    } else if (change.kind === 'setLineText') {
      const node = uniqueItem(candidate.nodes, change.nodeId, '段落模块');
      if (node.kind !== 'passage') throw new Error('插件修改的模块不是对白段落。');
      const line = uniqueItem(node.lines, change.lineId, '台词');
      if (line.silent) throw new Error('独立演出没有可替换的台词，请选择对白行。');
      if (line.text === change.text) continue;
      setLineText(line, change.text);
      impacts.push(`更新「${node.name}」第 ${node.lines.indexOf(line) + 1} 句台词。`);
    } else if (change.kind === 'saveGamePreset') {
      const previous = candidate.gamePresets?.find(preset => preset.id === change.preset.id);
      saveGamePreset(candidate, change.preset);
      const saved = candidate.gamePresets?.find(preset => preset.id === change.preset.id);
      if (!sameProjectValue(previous, saved)) impacts.push(`${previous ? '更新' : '新增'}玩法预设「${change.preset.name}」，包含页面输入与填写页布局。`);
    } else {
      for (const passage of change.passages) for (const line of passage.lines) if (line.speakerId) uniqueItem(candidate.characters, line.speakerId, '发言人物');
      const chapterId = makeId('chapter'), sceneId = makeId('scene');
      candidate.chapters.push({ id: chapterId, name: change.name });
      candidate.scenes.push({ id: sceneId, chapterId, name: '正文' });
      const nodes = change.passages.map((passage, index) => {
        const node = newNode('passage', sceneId) as PassageNode;
        node.name = passage.name;
        node.x = 80;
        node.y = 80 + index * 220;
        node.lines = passage.lines.map(line => ({ id: makeId('line'), text: line.text, actions: [], ...(line.speakerId ? { speakerId: line.speakerId } : {}) }));
        return node;
      });
      const ending = newNode('end', sceneId);
      ending.name = `${change.name}结束`;
      ending.x = 80;
      ending.y = 80 + nodes.length * 220;
      nodes.forEach((node, index) => { node.next = nodes[index + 1]?.id ?? ending.id; });
      candidate.nodes.push(...nodes, ending);
      impacts.push(`新增章节「${change.name}」，含 ${nodes.length} 个段落、${nodes.reduce((count, node) => count + node.lines.length, 0)} 句台词和章节结束节点；保留原有入口与跳转。`);
    }
  }
  if (sameProjectValue(before, candidate)) return { project, impacts: [], changed: false };
  const issueKey = (issue: ReturnType<typeof schemaErrors>[number]) => JSON.stringify([issue.code, issue.path, issue.message]);
  assertNoAddedIssues(schemaErrors(before), schemaErrors(candidate), issueKey, issue => issue.message);
  assertNoAddedIssues(validateProject(before).filter(issue => issue.severity === 'error'), validateProject(candidate).filter(issue => issue.severity === 'error'), diagnosticKey, issue => issue.message);
  const content = preserveTextComments(before.scriptText?.content ?? '', projectToText(candidate));
  assertNoAddedIssues(serializedStoryProblems(before, projectToText(before)), serializedStoryProblems(candidate, content), issue => issue, () => '修改后的剧本文本无法完整保留段落、演出或引用，请检查重名资源及台词内容。');
  if (candidate.scriptText) candidate.scriptText = { ...candidate.scriptText, ...currentScriptText(content, candidate.scriptText.sourceName) };
  return { project: shareProjectBranches(project, candidate), impacts, changed: true };
}
