import { commandSignature } from './command-parameters';
import { resolveBlueprintCall } from './blueprint-names';
import { availablePerformanceBlueprints } from './builtin-performances';
import { scanTextComments } from './text-comments';
import { argumentTokens, bindArguments } from './text-arguments';
import { textHeading, type TextHeadingKind } from './text-headings';
import { choiceFields, type ChoiceHints } from './text-choice';
import { parameterOperandRanges } from './parameter-references';
import { resolveTextGamePreset } from './text-script';
import { uiPageInterface } from './ui-page-interface';
import type { Project } from './model';
import { inlineStoryCommands } from './text-control-flow';

export interface TextReferenceSpan {
  from: number;
  to: number;
  nameFrom: number;
  nameTo: number;
  keepNameEdits: boolean;
  heading?: TextHeadingKind;
  preset?: true;
  storyTarget?: true;
  explorationTrigger?: true;
  transitionOwner?: string;
  actorResource?: { kind: 'preset' | 'framing' | 'motion'; character: string };
}

const definitions = new Set(['效果定义']);
const references = new Set(['入口', '调用', '实例', '场景基础', '场景模板', '场景蓝图', '界面实例', 'ui实例', '复用节点', '节点实例', '互动实例', '小游戏实例', '背景', '切换背景', '背景音乐', '音乐', '播放音乐', '音效', '播放音效', '配音', '效果', '蓝图', '通用蓝图', '隐藏', '隐藏角色', '章节背景', '章节题图', '章节音效']);

/** Recognize reference fields, never bracketed text in dialogue or UI labels. */
export function textReferenceSpans(line: string, choiceHints?: ChoiceHints, project?: Project): TextReferenceSpan[] {
  line = scanTextComments(line).masked;
  const spans: TextReferenceSpan[] = inlineStoryCommands(line).flatMap(row => textReferenceSpans(row.text, choiceHints, project).map(span => ({ ...span, from: span.from + row.offset, to: span.to + row.offset, nameFrom: span.nameFrom + row.offset, nameTo: span.nameTo + row.offset })));
  const field = (from: number, to: number, keepNameEdits = false, heading?: TextHeadingKind) => {
    while (from < to && /\s/.test(line[from])) from++;
    while (to > from && /\s/.test(line[to - 1])) to--;
    if ((line[from] === '"' || line[from] === "'") && line[to - 1] === line[from]) { from++; to--; }
    const value = line.slice(from, to);
    const match = value.match(/【[a-z][a-z0-9_]{0,63}】\s*$/);
    if (!match || match.index === undefined) return;
    const nameFrom = from + (value.match(/^\s*/)?.[0].length ?? 0);
    const nameTo = from + match.index;
    if (spans.some(span => span.from === nameTo && span.to === nameTo + match[0].trimEnd().length)) return;
    spans.push({ from: nameTo, to: nameTo + match[0].trimEnd().length, nameFrom, nameTo, keepNameEdits, heading });
    spans.sort((first, second) => first.from - second.from);
  };
  if (/^\s*(?:}\s*)?(?:(?:else\s+)?if|switch)\s*[(（]/.test(line)) {
    for (const range of parameterOperandRanges(line)) field(range.from, range.to);
    return spans;
  }
  const heading = textHeading(line, true);
  if (heading) {
    if (heading.parameters) for (const token of argumentTokens(line.slice(heading.parameters.start, heading.parameters.end), true)) {
      if (token.name === '样式') field(heading.parameters.start + token.valueStart, heading.parameters.start + token.end);
    }
    if (heading.nameFrom !== undefined) field(heading.nameFrom, line.length, true, heading.kind);
    return spans;
  }
  const spacedExit = line.match(/^(\s*[@／/]\s*(探索出口)\s+)([^\s:：].*)$/);
  const direct = spacedExit ? null : line.match(/^(\s*[@／/]\s*)([^:：]*【[a-z][a-z0-9_]{0,63}】)\s*(?:[:：]|$)/);
  if (direct) field(direct[1].length, direct[1].length + direct[2].length);
  // Like commandParts, a bare stable reference includes the full graph name.
  // Splitting it again at a space would record the same ID twice and replace
  // only the name's suffix when refreshing references after a visible edit.
  const command = spacedExit ?? line.match(/^(\s*[@／/]\s*([^:：]+?)\s*[:：]\s*)(.*)$/) ?? (direct ? null : line.match(/^(\s*[@／/]\s*([^\s:：]+)\s+)(.*)$/));
  if (!command) return spans;
  const name = ({ 剧本跳转: '跳转', 剧本调用: '调用', 剧本调用返回: '返回' } as Record<string, string>)[command[2]] ?? command[2].toLowerCase(), start = command[1].length, value = command[3];
  if (name === '动作') {
    const prefix = /^[@／/]/.test(value) ? '' : '@';
    const offset = start - prefix.length;
    return textReferenceSpans(prefix + value, choiceHints, project).map(span => ({ ...span, from: span.from + offset, to: span.to + offset, nameFrom: span.nameFrom + offset, nameTo: span.nameTo + offset }));
  }
  if (name === '演出实例') {
    const snapshot = value.match(/\s+使用【[a-z][a-z0-9_]{0,63}】\s*$/);
    const end = snapshot?.index === undefined ? line.length : start + snapshot.index;
    field(start, end, true);
    if (snapshot && spans[0]) spans.push({ ...spans[0], from: end, to: end + snapshot[0].trimEnd().length });
  } else if (name === '玩法预设' || name === '场景交互') {
    let ports: NonNullable<ReturnType<typeof uiPageInterface>>['inputs'] | undefined;
    if (project && name === '场景交互') try {
      const preset = resolveTextGamePreset(project, value, name);
      ports = preset && uiPageInterface(project, preset.pageId)?.inputs;
    } catch { /* An incomplete selector has no known input contract yet. */ }
    const specs = [...commandSignature(name)!.parameters, ...(ports ?? [])];
    for (const { token, index } of bindArguments(value, specs, true).bindings) {
      if (token.name !== undefined) field(start + token.start, start + token.start + token.name.length);
      if (index === 0 || ports?.[index - 1]?.dataType === 'story') {
        const count = spans.length;
        field(start + token.valueStart, start + token.end);
        if (index === 0 && spans.length > count) spans.at(-1)!.preset = true;
      }
    }
  } else if (direct || name === '蓝图' || name === '通用蓝图' || name === 'blueprint' || name === '玩法结果' || name === '传入参数' || name === '接收结果'
    || project && value.includes('【') && !commandSignature(name) && resolveBlueprintCall(availablePerformanceBlueprints(project), name)) {
    for (const token of argumentTokens(value, true)) {
      if (token.name !== undefined) field(start + token.start, start + token.start + token.name.length);
      field(start + token.valueStart, start + token.end);
    }
    if (name === '传入参数' || name === '接收结果') {
      for (const span of spans) {
        const quote = line[span.nameFrom];
        if ((quote === '"' || quote === "'") && line[span.nameTo - 1] === quote) {
          span.nameFrom++;
          span.nameTo--;
        }
      }
    }
  } else if (name === '选项') {
    const { targetStart } = choiceFields(value, choiceHints);
    if (targetStart !== undefined) field(start + targetStart, line.length);
  } else if (['设置', '变量', '如果', '条件', '分支', '匹配'].includes(name)) {
    for (const operand of parameterOperandRanges(line)) if (operand.format === 'reference') field(operand.from, operand.to);
  } else if (definitions.has(name)) field(start, line.length, true);
  else {
    const signature = commandSignature(name);
    if (signature) {
      const referenceKinds = new Set(['character', 'expression', 'preset', 'feature', 'target', 'node', 'effect', 'blueprint', 'sceneAsset', 'image', 'video', 'asset', 'bgm', 'sound', 'voice', 'variable']);
      const binding = bindArguments(value, signature.parameters, true);
      const character = binding.values[signature.parameters.findIndex(parameter => parameter.kind === 'character')] ?? '';
      for (const { token, index } of binding.bindings) {
        const parameter = signature.parameters[index];
        const actorResource = parameter?.kind === 'preset' ? 'preset' : signature.name === '显示角色' && parameter?.name === '立绘构图' ? 'framing'
          : ['显示角色', '隐藏角色', '播放角色动画'].includes(signature.name) && ['动画', '入场动画', '离场动画'].includes(parameter?.name) ? 'motion' : undefined;
        const transitionPort = signature.name === '连线过渡' && parameter?.name === '出口';
        const exitName = signature.name === '探索出口' && parameter?.name === '名称';
        const trigger = signature.name === '探索出口' && parameter?.name === '触发区';
        if (!actorResource && !referenceKinds.has(parameter?.kind) && !transitionPort && !exitName && !trigger) continue;
        const loop = signature.name === '背景音乐' && index === 0 ? token.raw.match(/\s+(?:循环|不循环)\s*$/) : undefined;
        const count = spans.length;
        field(start + token.valueStart, loop?.index === undefined ? start + token.end : start + token.valueStart + loop.index, exitName);
        if (transitionPort && spans.length > count) spans.at(-1)!.transitionOwner = binding.values[0] ?? '';
        if (trigger && spans.length > count) spans.at(-1)!.explorationTrigger = true;
        if (actorResource && spans.length > count) spans.at(-1)!.actorResource = { kind: actorResource, character };
        if (parameter?.kind === 'target' && spans.length > count) spans.at(-1)!.storyTarget = true;
      }
    } else if (references.has(name)) field(start, line.length);
  }
  return spans;
}
