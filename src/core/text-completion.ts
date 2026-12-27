import { graphResourceKey, isTimelineResource, projectGraphs, withProjectGraphs } from './project-resources';
import { scanTextComments, textCommentAt } from './text-comments';
import { characterDisplayPresets, characterFramingPresets } from './character-presets';
import { characterActorMotions } from './actor-motion';
import { actorInstanceIds, actorInstanceLabel, actorLifetimes } from './actor-instance';
import { pinyin } from 'pinyin-pro';
import { effectiveCharacter, type Project, type Asset, type AssetCategory, type BlueprintPin } from './model';
import { categoryAssets, assetCategories } from './asset-library';
import { textReference, serializeParameterValue, resolveTextGamePreset, presetArgumentReference, presetInputResources, presetPortReference, storyTargetArgument, textBranchPorts, explorationTextTriggers } from './text-script';
import { blueprintActorInstanceTargets, blueprintGroup, blueprintInputTarget } from './blueprint-authoring';
import { availablePerformanceBlueprints, commandPerformanceBlueprints } from './builtin-performances';
import { blueprintCallName, blueprintCallTarget, resolveBlueprintCall } from './blueprint-names';
import { blueprintAssetFilter } from './blueprint-assets';
import { validBlueprintInput } from './blueprint-input';
import { blueprintBindingName, blueprintTextReference } from './parameter-references';
import { textHeading, type TextHeading } from './text-headings';
import { choiceFields, choiceFieldText, projectChoiceHints } from './text-choice';

import { commandSignature, commandSignatures, parameter, type CommandParameter, type CommandSignature } from './command-parameters';
import { argumentTokens, argumentText, argumentName, bindArguments } from './text-arguments';
import { matchesTextPreset, presetCommandSuggestions, presetResultIndex, presetResultVariables, textPresetCall, type TextCommandContext } from './text-preset-completion';
import { parameterDisplayValue, parameterTypeName } from './parameter-sets';
import { storyTransitionPorts } from './flow-transitions';
import { uiPageInterface } from './ui-page-interface';
import { commandParameterChoices, commandParameterGroups, type CommandParameterGroup } from './command-parameter-layout';
import { changeTextParameterChoice } from './text-command-choices';
import { commandParameterBundles, parameterBundleBindings, type TextParameterBundle } from './text-parameter-bundles';
import { actorTransformFields, parseTransformText, videoTransformFields } from './stage-transform-text';
import { parseImageTransform } from './image-transform';
import { headingParameterNameSchema, legacyHeadingParameters, storyHeadingParameterHints } from './story-heading-parameters';
import { storyControlAssistance, storyControlSnippet } from './text-control-authoring';
export { commandSignatures, type CommandSignature, type CommandParameter } from './command-parameters';

const searchCache = new Map<string, string[]>();
function searchForms(value: string) {
  let forms = searchCache.get(value);
  if (!forms) {
    const syllables = pinyin(value, { toneType: 'none', type: 'array', nonZh: 'consecutive' });
    forms = [value.toLocaleLowerCase(), syllables.join('').toLocaleLowerCase(), syllables.map(part => /^[a-z]+$/i.test(part) ? part[0] : part).join('').toLocaleLowerCase()];
    if (searchCache.size > 10000) searchCache.clear();
    searchCache.set(value, forms);
  }
  return forms;
}
export function completionScore(label: string, query: string, aliases: string[] = []) {
  const needle = query.trim().normalize('NFKC').toLocaleLowerCase();
  if (!needle) return 1;
  let score = 0;
  for (const [index, form] of [label, ...aliases].flatMap(searchForms).entries()) {
    if (form === needle) score = Math.max(score, index === 0 ? 100 : 85);
    else if (form.startsWith(needle)) score = Math.max(score, index === 0 ? 80 : 65);
    else if (form.includes(needle)) score = Math.max(score, index === 0 ? 50 : 35);
  }
  return score;
}
export interface TextCompletion { id: string; label: string; detail: string; insertText: string; kind: string; assetId?: string; aliases?: string[]; group?: string; replaceStart?: number; replaceEnd?: number; caretOffset?: number; openParameters?: boolean; problem?: string }
function actorNumberItems(project: Project, characterId?: string): TextCompletion[] {
  return [...new Set(['1', '2', '3', ...actorInstanceIds(project, characterId)])].map(id => ({
    id, label: actorInstanceLabel(id), insertText: id, aliases: [id], kind: '第几个',
    detail: /^\d+$/.test(id) ? '同一角色的固定编号；相同编号更新同一个副本。' : '兼容工程中已有的命名实例。',
  }));
}
export interface CompletionResource { kind: Asset['kind'] | 'all'; category: AssetCategory | 'all' }
const presetCommands = new Set(commandSignatures.filter(spec => spec.presetRole).map(spec => spec.name));
export const commandGroup = (name: string) => presetCommands.has(name) ? '作品玩法' : '基础';

function commandItem(spec: CommandSignature): TextCompletion {
  return {
    id: `command:${spec.name}`, label: spec.name, detail: spec.detail, aliases: spec.aliases,
    insertText: `@${spec.name}${spec.parameters.length ? '：' : ''}`, kind: '指令', group: commandGroup(spec.name),
  };
}

export function presetCommandItems(project: Project, context: TextCommandContext) {
  return presetCommandSuggestions(project, context).map(commandItem);
}

function blueprintParameter(project: Project, pin: BlueprintPin): CommandParameter {
  const kind = pin.dataType === 'boolean' ? 'keyword'
    : pin.dataType === 'character' || pin.dataType === 'asset' || pin.dataType === 'number' ? pin.dataType : 'text';
  const requiresValue = pin.required && !validBlueprintInput(project, pin, pin.defaultValue);
  const defaultValue = pin.dataType === 'asset' ? project.assets.find(asset => asset.id === pin.defaultValue)?.name ?? '无' : pin.defaultValue;
  const detail = requiresValue ? '「' + pin.name + '」必填，无可用默认值。' : '默认：' + String(defaultValue ?? '未设置');
  return { id: pin.id, name: pin.name, kind, detail, requiresValue };
}

export interface TextTransformField { name: string; value: number; key: string; axis?: number; min?: number; max?: number }
export interface TextTransformEditor { value: Record<string, unknown>; fields: TextTransformField[]; start: number; end: number }
export interface TextParameterChoice { id: string; group: string; selector?: string; alternatives: { id: string; name: string; fields: string[]; selected: boolean; change?: TextCompletion; problem?: string }[] }
export interface TextAssistance { start: number; end: number; query: string; items: TextCompletion[]; columns?: 2; signature?: CommandSignature; syntax?: 'heading' | 'control'; parameterIndex?: number; parameterEdits?: TextCompletion[]; parameterGroups?: CommandParameterGroup[]; parameterChoices?: TextParameterChoice[]; parameterValues?: Record<string, string>; parameterBundles?: TextParameterBundle[]; transform?: TextTransformEditor; placement?: { mode: 'preset' | 'manual'; change?: TextCompletion; problem?: string }; resource?: CompletionResource }

export function textTransformEdit(editor: TextTransformEditor, field: TextTransformField, value: number): TextCompletion {
  const next = { ...editor.value };
  if (field.axis === undefined) next[field.key] = value;
  else {
    const vector = editor.fields.filter(item => item.key === field.key).map(item => item.value);
    vector[field.axis] = value;
    next[field.key] = vector;
  }
  const insertText = JSON.stringify(next);
  return { id: 'transform-edit', label: field.name, detail: '', kind: '变换', insertText, replaceStart: editor.start, replaceEnd: editor.end, caretOffset: insertText.length, openParameters: true };
}

/** Directory destinations share the same references in pickers and completion. */
export function storyTargetItems(project: Project): TextCompletion[] {
  const chapterName = (id: string) => project.chapters.find(chapter => chapter.id === id)?.name ?? '';
  const scenePath = (id: string) => {
    const scene = project.scenes.find(scene => scene.id === id);
    return scene ? `${chapterName(scene.chapterId)} / ${scene.name}` : '';
  };
  return [
    ...project.chapters.map(chapter => ({ id: chapter.id, label: chapter.name, detail: '章节入口', kind: '章节', insertText: textReference(chapter.name, chapter.id) })),
    ...project.scenes.map(scene => ({ id: scene.id, label: scene.name, detail: `${chapterName(scene.chapterId)} / ${scene.name}`, aliases: [`${chapterName(scene.chapterId)}/${scene.name}`], kind: '小章节', insertText: textReference(scene.name, scene.id) })),
    ...project.nodes.filter(node => node.textHeading !== false).map(node => ({ id: node.id, label: node.name, detail: `${scenePath(node.sceneId)} / ${node.name}`, aliases: [`${scenePath(node.sceneId).replaceAll(' / ', '/')}/${node.name}`], kind: '段落', insertText: textReference(node.name, node.id) })),
  ];
}

function explorationTriggerItems(project: Project, context: TextCommandContext): TextCompletion[] {
  let chapterId: string | undefined = project.chapters[0]?.id;
  let sceneName = '开场', sceneId: string | undefined;
  let definition = false;
  for (const line of scanTextComments(context.source).masked.slice(0, context.start).split(/\r\n?|\n/)) {
    if (/^\s*[@／/]?效果定义(?:\s*[:：]|\s)/.test(line)) definition = true;
    if (/^\s*[@／/]?效果结束\s*$/.test(line)) definition = false;
    if (definition || !line.trimStart().startsWith('#')) continue;
    const heading = textHeading(line);
    if (heading?.nameFrom === undefined || heading.kind === '段落') continue;
    const name = line.slice(heading.nameFrom).trim();
    const id = name.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
    if (heading.kind === '章节') {
      chapterId = id ?? project.chapters.find(chapter => chapter.name === name)?.id;
      sceneName = '开场';
      sceneId = undefined;
    } else {
      sceneName = name;
      sceneId = id;
    }
  }
  const scene = project.scenes.find(item => sceneId ? item.id === sceneId : item.chapterId === chapterId && item.name === sceneName);
  if (!scene) return [];
  return explorationTextTriggers(project, scene.id).map(item => ({
    id: item.id, label: item.name, detail: `${scene.name} · ${item.id}`, kind: '触发区', insertText: storyTargetArgument(`${item.name}【${item.id}】`),
  }));
}

function argumentItems(project: Project, spec: CommandSignature, index: number, values: string[], speakerId: string | undefined, context: TextCommandContext): TextCompletion[] {
  const field = spec.parameters[index];
  if (!field) return [];
  const { menu } = context;
  if (spec.name === '探索出口' && field.name === '触发区') return explorationTriggerItems(project, context);
  const item = (id: string, name: string, detail: string, reference = true): TextCompletion => ({ id, label: name, detail, kind: field.name, insertText: serializeParameterValue(reference ? textReference(name, id) : name) });
  if (spec.name === '连线过渡' && field.name === '出口') {
    const ownerValue = values[0] ?? '', ownerId = ownerValue.match(/【([a-z][a-z0-9_]{0,63})】$/)?.[1];
    const matches = project.nodes.filter(node => ownerId ? node.id === ownerId : node.id === ownerValue || node.name === ownerValue);
    if (matches.length !== 1) return [];
    const node = matches[0], labels: Record<string, string> = { next: node.kind === 'call' ? '返回后' : '继续', target: node.kind === 'call' ? '调用' : '跳转', yes: '满足', no: '不满足', success: '成功', failure: '失败', cancel: '取消', timeout: '超时' };
    const branches = textBranchPorts(node);
    return storyTransitionPorts(node, project).map(({ port, target }) => {
      const name = branches.find(branch => branch.id === port)?.name ?? labels[port] ?? port;
      const detail = target ? `前往 ${project.nodes.find(node => node.id === target)?.name ?? '缺失模块'}` : '尚未连接，设置将保留';
      return { id: port, label: name, detail, kind: field.name, insertText: storyTargetArgument(textReference(name, port)) };
    });
  }
  const selectedCharacter = effectiveCharacter(project, project.characters.find(c => c.name === argumentName(values[0] ?? '') || c.id === values[0]?.trim() || values[0]?.endsWith('【' + c.id + '】'))?.id ?? (spec.name === '显示角色' && !values[0] ? speakerId : '') ?? '');
  if (spec.name === '显示角色' && field.name === '立绘构图') return [item('default', '角色默认', '跟随角色的默认立绘构图', false), ...characterFramingPresets(project, selectedCharacter?.id ?? '').map(frame => item(frame.id, frame.name, `顶部 ${+(frame.top * 100).toFixed(2)}% · 底部 ${+(frame.bottom * 100).toFixed(2)}%`))];
  if (field.name === '第几个' && commandSignatures.includes(spec) && ['显示角色', '隐藏角色', '播放角色动画'].includes(spec.name)) return actorNumberItems(project, selectedCharacter?.id);
  if (field.name === '动画' && spec.name === '播放角色动画') return characterActorMotions(project, selectedCharacter?.id ?? '').map(motion => item(motion.id, motion.name, `${motion.duration} 秒`));
  if ((field.name === '入场动画' || field.name === '离场动画') && (spec.name === '显示角色' || spec.name === '隐藏角色')) return [item('none', '无', '本次只使用原有角色过渡', false), ...characterActorMotions(project, selectedCharacter?.id ?? '', field.name === '入场动画' ? 'enter' : 'exit').map(motion => item(motion.id, motion.name, `${motion.duration} 秒 · 幅度 ${motion.amount}`))];
  switch (field.kind) {
    case 'gamePreset': case 'scenePreset': {
      const kind = field.kind;
      return (project.gamePresets ?? []).filter(preset => matchesTextPreset(project, preset, kind, menu)).map(preset => ({
        ...item(preset.id, preset.name, preset.description ?? (kind === 'scenePreset' ? '打开此场景' : '调用此玩法')),
        insertText: presetArgumentReference(preset.name, preset.id),
      }));
    }
    case 'character': return project.characters.map(c => ({ ...item(c.id, c.name, ''), assetId: effectiveCharacter(project, c.id)?.expressions[0]?.assetId }));
    case 'preset': return [item('default', '角色默认', '跟随角色默认预设', false), ...characterDisplayPresets(project, selectedCharacter?.id ?? '').map(p => item(p.id, p.name, '关联站位预设', true)), item('manual', '手动', '本次使用坐标和缩放', false)];
    case 'expression': return (selectedCharacter?.expressions ?? []).map(e => ({ ...item(e.id, e.name, selectedCharacter!.name, false), assetId: e.assetId }));
    case 'feature': return (selectedCharacter?.features ?? []).map(f => item(f.id, f.name, `${selectedCharacter!.name}的功能`, false));
    case 'target': return storyTargetItems(project).map(item => ({ ...item, insertText: storyTargetArgument(item.insertText) }));
    case 'node': return project.nodes.filter(n => spec.name !== '互动实例' || n.kind === 'interaction').filter(n => spec.name !== '小游戏实例' || n.kind === 'minigame').map(n => item(n.id, n.name, project.scenes.find(s => s.id === n.sceneId)?.name ?? '剧情节点'));
    case 'effect': return [...project.effects.map(e => item(e.id, e.name, '工程效果')), ...['纵向震动', '横向震动', '镜头推进', '镜头复位'].map(name => item(name, name, '内置效果', false))];
    case 'blueprint': {
      const authored = projectGraphs(project);
      const ids = new Set(authored.map(graph => graph.id));
      const builtins = commandPerformanceBlueprints(project).filter(graph => !ids.has(graph.id));
      return [...authored, ...builtins].filter(graph => graph.kind !== 'ui' && (!menu || menu.canAddNode(graph.id))).map(graph => {
        const group = blueprintGroup(project, graph.id);
        return { ...item(graph.id, graph.name, group || (isTimelineResource(graph) ? '时间轴预设' : '蓝图')), aliases: [blueprintCallName(graph), group] };
      });
    }
    case 'variable': return project.variables.map(v => item(v.id, v.name, `${parameterTypeName(v)} · 初始值：${parameterDisplayValue(project, v)}`));
    case 'image': case 'asset': return project.assets.filter(asset => field.kind === 'asset' || asset.kind === 'image').map(asset => ({ ...item(asset.id, asset.name, asset.path), assetId: asset.kind === 'image' ? asset.id : undefined }));
    case 'video': return project.assets.filter(asset => asset.kind === 'video').map(asset => item(asset.id, asset.name, asset.path));
    case 'visualId': return [...new Set(['image', 'video', 'text', ...project.nodes.flatMap(node => node.kind === 'passage' ? node.lines.flatMap(line => line.actions.flatMap(action => action.kind === 'visual' || action.kind === 'hideVisual' ? [action.instanceId] : [])) : [])])].map(id => item(id, id, '', false));
    case 'sceneAsset': case 'bgm': case 'sound': case 'voice': return categoryAssets(project, field.kind === 'sceneAsset' ? 'image' : 'audio', field.kind === 'sceneAsset' ? 'scene' : field.kind).map(a => ({ ...item(a.id, a.name, a.sourcePath ?? a.path), assetId: a.kind === 'image' ? a.id : undefined, aliases: [a.path, a.sourcePath ?? ''] }));
    default: return (field.values ?? []).map(value => ({ ...item(value, value, field.detail, false), insertText: value }));
  }
}

function headingParameterAssistance(project: Project, heading: TextHeading, line: string, lineStart: number, column: number, explicit: boolean): TextAssistance {
  const insertion = line.match(/^\s*#{1,3}\s*(章节|小章节|段落)/)![0].length;
  const parameters = heading.parameters ?? { start: insertion, end: insertion, closed: true };
  const overview = !heading.parameters || column < parameters.start || column > parameters.end;
  const args = heading.parameters ? line.slice(parameters.start, parameters.end) : '', base = lineStart + parameters.start;
  const remembered = storyHeadingParameterHints(project, heading.kind);
  const custom = new Map(remembered.map(field => [field.name, field]));
  for (const token of argumentTokens(args, true)) if (token.name && !(legacyHeadingParameters as readonly string[]).includes(token.name) && headingParameterNameSchema.safeParse(token.name).success && !custom.has(token.name)) custom.set(token.name, { name: token.name, values: [] });
  const signature: CommandSignature = { name: heading.kind, detail: '目录参数写在括号内，确认后添加。', parameters: [
    parameter('流程图', 'keyword', `是否在游戏流程图中显示此${heading.kind}；默认${heading.kind === '章节' ? '是' : '否'}。`, ['是', '否']),
    parameter('显示名称', 'text', '游戏流程图中的名称；省略时使用目录标题。用 ｜ 分段后，每段可以用不同的字体和大小，例如 记 第一回｜醉梦。最多 120 个字，包含逗号时用引号包住。'),
    parameter('样式', 'text', '选择玩家剧情图“节点样式 → 节点外观预设”中的预设；省略时使用基础外观。'),
    ...[...custom.values()].filter(field => !['流程图', '显示名称', '样式'].includes(field.name)).map(field => parameter(field.name, 'text', '当前作品使用的目录参数，可填写新值。')),
  ] };
  const binding = { bindings: argumentTokens(args, true).map(token => ({ token, index: token.name === undefined ? 0 : signature.parameters.findIndex(field => field.name === token.name) })) }, relativeCaret = overview ? args.length : column - parameters.start;
  const current = binding.bindings.find(item => relativeCaret <= item.token.end) ?? binding.bindings.at(-1)!;
  const { token, index: parameterIndex } = current;
  const naming = token.name === undefined || relativeCaret < token.valueStart;
  const from = naming ? token.start : token.valueStart;
  const to = naming && token.name !== undefined ? token.valueStart : token.end;
  const query = args.slice(from, Math.max(from, relativeCaret)).trim().replace(/^["']/, '').replace(/["']$/, '');
  const used = new Set(binding.bindings.filter(item => item !== current && item.token.name !== undefined).map(item => item.index));
  const field = signature.parameters[parameterIndex];
  const items: TextCompletion[] = overview ? [] : naming ? signature.parameters.flatMap((field, index) => used.has(index) ? [] : [{
    id: 'name:' + index, label: field.name, detail: field.detail, insertText: field.name + '=', kind: '参数名', openParameters: true,
  }]) : field?.name === '样式' ? (project.ui.flowStyles ?? []).map(style => ({ id: style.id, label: style.name, detail: '节点外观预设', insertText: serializeParameterValue(textReference(style.name, style.id)), kind: '样式', assetId: style.skin?.idle })) : custom.has(field?.name) ? custom.get(field.name)!.values.map((value, index) => ({ id: `heading-value:${index}`, label: typeof value === 'boolean' ? value ? '是' : '否' : String(value) || '空文字', detail: typeof value === 'string' ? '用过的文字' : typeof value === 'number' ? '用过的数值' : '用过的开关', insertText: typeof value === 'string' ? JSON.stringify(value) : serializeParameterValue(value), kind: field.name })) : (field?.values ?? []).map(value => ({ id: value, label: value, detail: field.detail, insertText: value, kind: field.name }));
  const edits = signature.parameters.map((field, index): TextCompletion => {
    if (!heading.parameters) return { id: 'parameter:' + index, label: field.name, detail: field.detail, kind: '参数', insertText: '(' + field.name + '=)' + (heading.nameFrom === undefined ? '：' : ''), replaceStart: lineStart + insertion, replaceEnd: lineStart + insertion, caretOffset: field.name.length + 2, openParameters: true };
    const existing = binding.bindings.find(item => item.index === index && item.token.name !== undefined);
    const partial = !overview && naming && token.name === undefined && completionScore(field.name, query) > 0 ? token : undefined;
    const target = existing?.token ?? partial;
    if (target) return {
      id: 'parameter:' + index, label: field.name, detail: field.detail, kind: '参数',
      insertText: field.name + '=' + (existing ? target.raw : ''), replaceStart: base + target.start, replaceEnd: base + target.end,
      caretOffset: field.name.length + 1, openParameters: true,
    };
    const prefix = args.trim() && !/[，,;；]\s*$/.test(args) ? '，' : '';
    return { id: 'parameter:' + index, label: field.name, detail: field.detail, kind: '参数', insertText: prefix + field.name + '=', replaceStart: lineStart + parameters.end, replaceEnd: lineStart + parameters.end, openParameters: true };
  });
  const parameterValues = Object.fromEntries(binding.bindings.flatMap(({ token, index }) => token.raw && signature.parameters[index] ? [[signature.parameters[index].name, token.raw]] : []));
  return { start: base + from, end: base + to, query: overview ? '' : query, items: !explicit && !naming && items.some(item => item.label === query) ? [] : rank(items, overview ? '' : query), signature, syntax: 'heading', parameterIndex: overview ? -1 : parameterIndex, parameterEdits: edits, parameterValues };
}

/** Completion edits are offsets in the visible document, never its hidden IDs. */
export function textAssistance(project: Project, source: string, offset: number, explicit = false, referenceLine?: string, context?: TextCommandContext): TextAssistance | undefined {
  if (textCommentAt(source, offset)) return;
  source = scanTextComments(source).masked;
  if (referenceLine !== undefined) referenceLine = scanTextComments(referenceLine).masked;
  const caret = Math.max(0, Math.min(offset, source.length));
  const lineStart = caret === 0 ? 0 : source.lastIndexOf('\n', caret - 1) + 1;
  const lineEnd = source.indexOf('\n', caret);
  const line = source.slice(lineStart, lineEnd < 0 ? source.length : lineEnd);
  const commandContext = context ?? { source, start: lineStart, end: lineStart + line.length };
  const column = caret - lineStart;
  const before = line.slice(0, column);
  const colon = line.search(/[:：]/);
  const spacedCommand = line.match(/^\s*[@／/]\s*([^\s:：]+)(\s)/);
  if (colon < 0 && spacedCommand && column >= spacedCommand[0].length && commandSignature(spacedCommand[1])) {
    const separator = lineStart + spacedCommand[0].length - 1;
    const reference = referenceLine?.replace(/^(\s*[@／/]\s*[^\s:：]+)\s/, '$1：');
    return textAssistance(project, source.slice(0, separator) + '：' + source.slice(separator + 1), offset, explicit, reference, context);
  }
  const control = storyControlAssistance(project, source, caret);
  if (control) return { ...control, syntax: 'control', items: rank(control.items, control.query) };
  const inlineCommand = before.match(/^\s*(?:[@／/]\s*(?:满足|不满足)\s*[:：]\s*|(?:}\s*)?else\s+|(?:(?:}\s*)?else\s+)?if\s*[(（].*[)）]\s*)([@／/])/);
  if (inlineCommand) {
    const nestedStart = inlineCommand[0].length - 1;
    const nestedLine = line.slice(nestedStart);
    const nested = textAssistance(project, nestedLine, column - nestedStart, explicit, undefined, { source: nestedLine, start: 0, end: nestedLine.length, menu: context?.menu });
    if (nested) {
      const shift = lineStart + nestedStart;
      const shiftItem = (item: TextCompletion) => ({ ...item, replaceStart: item.replaceStart === undefined ? undefined : item.replaceStart + shift, replaceEnd: item.replaceEnd === undefined ? undefined : item.replaceEnd + shift });
      return { ...nested, start: nested.start + shift, end: nested.end + shift, items: nested.items.map(shiftItem), parameterEdits: nested.parameterEdits?.map(shiftItem),
        parameterBundles: nested.parameterBundles?.map(bundle => ({ ...bundle, start: bundle.start + shift, end: bundle.end + shift })),
        parameterChoices: nested.parameterChoices?.map(choice => ({ ...choice, alternatives: choice.alternatives.map(alternative => ({ ...alternative, change: alternative.change && shiftItem(alternative.change) })) })),
        transform: nested.transform && { ...nested.transform, start: nested.transform.start + shift, end: nested.transform.end + shift },
        placement: nested.placement && { ...nested.placement, change: nested.placement.change && shiftItem(nested.placement.change) } };
    }
  }
  const heading = line.match(/^\s*#{1,3}\s*/);
  if (heading) {
    const declaration = textHeading(line, true), parameters = declaration?.parameters;
    if (declaration && explicit && (!parameters || column < parameters.start || column > parameters.end)) return headingParameterAssistance(project, declaration, line, lineStart, column, true);
    if (parameters && column >= parameters.start) {
      if (column > parameters.end) return;
      return headingParameterAssistance(project, declaration, line, lineStart, column, explicit);
    }
    if (colon >= 0 && column > colon) return;
    const query = before.slice(heading[0].length).trim();
    const items = ['章节', '小章节', '段落'].map(name => ({ id: `heading:${name}`, label: name, detail: '整理剧情目录，不触发演出或跳转。', insertText: `# ${name}${parameters ? '' : '：'}`, kind: '目录' }));
    return { start: lineStart + (line.match(/^\s*/)?.[0].length ?? 0), end: lineStart + (parameters ? parameters.start - 1 : colon < 0 ? line.length : colon + 1), query, items: rank(items, query) };
  }
  const prefix = line.match(/^\s*[@/／]?/u)![0];
  const marked = /[@/／]/.test(prefix);
  const nameStart = prefix.length;
  if (!before.trim() && !explicit) return;
  if (colon < 0 || column <= colon) {
    const typed = before.slice(nameStart).trim();
    if ((!typed && !marked && !explicit) || !/^[\p{Letter}\p{Number}_\s-]*$/u.test(typed)) return;
    const indentation = line.match(/^\s*/)?.[0] ?? '';
    const choices: TextCompletion[] = commandSignatures.filter(spec => !spec.legacy && !spec.presetRole).map(spec => ({ ...commandItem(spec),
      ...(['条件', '分支'].includes(spec.name) ? storyControlSnippet(spec.name as '条件' | '分支', indentation) : {}) }));
    choices.push(...presetCommandItems(project, commandContext));
    if (!marked && /^(?:if|else|switch|case|default)/i.test(typed)) choices.push(...(['if', 'switch'] as const).map(kind => ({ id: `code:${kind}`, label: kind === 'if' ? 'if / else' : 'switch', detail: kind === 'if' ? '条件成立与不成立的台词块' : '按参数值执行一个分支', kind: '代码结构', ...storyControlSnippet(kind, indentation) })));
    choices.push(...commandPerformanceBlueprints(project).filter(graph => !context?.menu || context.menu.canAddNode(graph.id)).map(graph => ({
      id: graphResourceKey(graph), label: blueprintCallName(graph), detail: `${graph.exposedInputs.length} 个参数`, aliases: [graph.name, blueprintGroup(project, graph.id)],
      insertText: `@${textReference(blueprintCallName(graph), graph.id)}${graph.exposedInputs.length ? '：' : ''}`, kind: isTimelineResource(graph) ? '时间轴预设' : '蓝图',
      group: blueprintGroup(project, graph.id) || (projectGraphs(project).some(item => item.id === graph.id) ? '项目演出' : '内置演出'),
    })));
    if (!marked) choices.push(...[{ id: '', name: '旁白' }, ...project.characters].map(c => ({ id: `speaker:${c.id}`, label: c.name, detail: '填写这位角色的台词', insertText: `${c.name}：`, kind: '说话人' })));
    return { start: lineStart + (line.match(/^\s*/)?.[0].length ?? 0), end: lineStart + (colon < 0 ? line.length : colon + 1), query: typed, items: rank(choices, typed), ...(marked ? { columns: 2 as const } : {}) };
  }
  if (!marked) return;
  const rawColon = referenceLine?.search(/[:：]/) ?? -1;
  const rawName = rawColon >= 0 ? referenceLine?.slice(nameStart, rawColon) : undefined;
  const name = (rawName ?? line.slice(nameStart, colon)).trim().toLocaleLowerCase();
  const baseSignature = commandSignature(name);
  const directGraph = baseSignature?.presetRole || name === '自由探索' || name === '探索出口' ? undefined : resolveBlueprintCall(availablePerformanceBlueprints(project), name);
  let signature: CommandSignature | undefined = directGraph ? { name: blueprintCallName(directGraph), detail: '按顺序或参数名填写，省略项使用有效的默认值。', parameters: [] } : baseSignature;
  if (!signature) return;
  const args = line.slice(colon + 1);
  const referenceArgs = rawColon >= 0 ? referenceLine?.slice(rawColon + 1) : undefined;
  let preset: ReturnType<typeof resolveTextGamePreset>;
  if (signature.presetRole === 'gamePreset' || signature.presetRole === 'scenePreset') try {
    preset = resolveTextGamePreset(project, referenceArgs ?? args, signature.name);
  } catch { preset = undefined; }
  const presetInputs = preset && uiPageInterface(project, preset.pageId)?.inputs;
  if (presetInputs) signature = { ...signature, parameters: [...signature.parameters, ...presetInputs.map(port => ({ ...parameter(port.name, port.dataType === 'number' ? 'number' : port.dataType === 'boolean' ? 'keyword' : port.dataType === 'asset' ? 'asset' : 'text', '默认：' + String(preset?.inputs?.[port.id] ?? port.defaultValue ?? '未设置'), port.dataType === 'boolean' ? ['是', '否'] : undefined), id: port.id }))] };
  const resultCall = signature.presetRole === 'result' ? textPresetCall(project, commandContext) : undefined;
  if (signature.presetRole === 'result') {
    if (!resultCall?.outputs.length) return { start: caret, end: caret, items: [], query: '', signature, parameterIndex: 0, parameterEdits: [] };
    signature = { ...signature, parameters: resultCall.outputs.map(port => ({
      ...parameter(port.name, 'variable', `选择接收“${port.name}”的同类型可写作品参数。`), id: port.id,
    })) };
  }
  const presetPorts = presetInputs ?? resultCall?.outputs;
  const target = signature.name === '蓝图' ? blueprintCallTarget((referenceArgs ?? args).trimStart()) : undefined;
  const graph = directGraph ?? (target ? resolveBlueprintCall(availablePerformanceBlueprints(project), blueprintBindingName(target.trim())) : undefined);
  const parameterOffset = directGraph ? 0 : 1;
  if (graph) signature = { ...signature, parameters: [...signature.parameters.slice(0, parameterOffset), ...graph.exposedInputs.map(pin => blueprintParameter(project, pin))] };
  if (signature.name === '选项') {
    const { targetStart, ambiguous } = choiceFields(args, projectChoiceHints(project));
    const from = targetStart !== undefined ? colon + 1 + targetStart : undefined;
    if (ambiguous || from === undefined || column < from) return { start: offset, end: offset, query: '', items: [], signature, parameterIndex: 0 };
    const query = line.slice(from, column).trim().replace(/^"|"$/g, '');
    return { start: lineStart + from, end: lineStart + Math.max(from, line.trimEnd().length), query,
      items: rank(storyTargetItems(project), query).map(item => ({ ...item, insertText: choiceFieldText(item.insertText) })), signature, parameterIndex: 0 };
  }
  const binding = bindArguments(args, signature.parameters, true);
  const referenceBinding = referenceArgs !== undefined ? bindArguments(referenceArgs, signature.parameters, true) : undefined;
  if (presetPorts || graph && referenceBinding) {
    binding.bindings.forEach((entry, index) => {
      const original = referenceBinding?.bindings[index] ?? entry;
      if (!graph && !original.token.name) return;
      if (resultCall && original.token.name) original.index = presetResultIndex(resultCall.outputs, original.token.name);
      entry.index = original.index;
    });
  }
  const relativeCaret = column - colon - 1;
  const current = [...binding.bindings].reverse().find(item => item.token.start <= relativeCaret) ?? binding.bindings[0];
  const token = current.token;
  const parameterIndex = current.index;
  const naming = token.name !== undefined && relativeCaret < token.valueStart;
  const from = naming ? token.start : token.valueStart;
  const to = naming ? token.valueStart : token.end;
  const rawQuery = args.slice(from, Math.max(from, relativeCaret)).trim();
  const query = rawQuery.replace(/^["']/, '').replace(/["']$/, '');
  const field = signature.parameters[parameterIndex];
  const values = (referenceBinding ?? binding).values.map(value => { try { return argumentText(value); } catch { return value ?? ''; } });
  const specified = (name: string) => values[signature.parameters.findIndex(field => field.name === name)];
  const manualTransform = binding.bindings.some(item => {
    if (signature.parameters[item.index]?.name !== '变换' || item.token.name === undefined && !item.token.raw) return false;
    if (signature.name !== '显示角色' || !specified('站位预设') && !specified('立绘构图') || !item.token.raw) return true;
    try { const transform = parseTransformText(item.token.raw, actorTransformFields); return transform.x !== undefined || transform.y !== undefined || transform.scale !== undefined; }
    catch { return true; }
  });
  const manualPlacement = manualTransform || ['横向位置', '纵向位置', '缩放'].some(name => !!specified(name)) && !specified('站位预设') && !specified('立绘构图') || /^(手动|手动位置|manual)$/i.test(specified('站位预设') ?? '');
  const visibleParameter = (name: string) => {
    if (directGraph) return true;
    if (specified(name)) return true;
    if (['显示角色', '显示视频', '显示文字'].includes(signature.name) && ['横向位置', '纵向位置', ...(signature.name === '显示角色' ? ['缩放'] : ['宽度', '高度'])].includes(name)) return !!specified(name);
    return true;
  };
  const parameterKey = (field: CommandParameter) => {
    if (field.kind === 'blueprint') return '';
    if (graph && field.id) return blueprintTextReference(field.name, field.id) + '=';
    if (presetPorts && field.id) return presetPortReference(field.name, field.id) + '=';
    return argumentName(field.name) + '=';
  };
  const edits = signature.parameters.map((field, index): TextCompletion => {
    const existing = binding.bindings.find(item => item.index === index);
    const label = argumentName(field.name);
    const key = parameterKey(field);
    if (existing) {
      const value = referenceBinding?.bindings.find(item => item.index === index)?.token.raw ?? existing.token.raw;
      return { id: 'parameter:' + index, label, detail: field.detail, kind: '参数', insertText: key + value, replaceStart: lineStart + colon + 1 + existing.token.start, replaceEnd: lineStart + colon + 1 + existing.token.end, caretOffset: key.length, openParameters: true };
    }
    const trailing = args.match(/[，,]\s*$/);
    const prefix = args.trim() && !trailing ? '，' : '';
    return { id: 'parameter:' + index, label, detail: field.detail, kind: '参数', insertText: prefix + key, replaceStart: lineStart + line.length, replaceEnd: lineStart + line.length, openParameters: true };
  }).filter(item => visibleParameter(item.label));
  const nextSpeaker = source.slice(source.indexOf('\n', caret) < 0 ? source.length : source.indexOf('\n', caret) + 1).split('\n').map(line => line.trim()).find(line => line && !line.startsWith('@') && !line.startsWith('//'));
  const speakerId = project.characters.find(c => c.name === nextSpeaker?.split(/[：:]/)[0].trim())?.id;
  const parameterGroups = directGraph || graph || presetPorts ? undefined : commandParameterGroups(signature, edits.map(item => Number(item.id.slice('parameter:'.length))));
  const parameterValues = Object.fromEntries((referenceBinding ?? binding).bindings.flatMap(({ token, index }) => token.raw && signature.parameters[index] ? [[signature.parameters[index].name, token.raw]] : []));
  const parameterBundles = parameterGroups ? commandParameterBundles(signature).map(bundle => {
    let problem: string | undefined;
    try { parameterBundleBindings(referenceLine ?? line, signature); } catch (error) { problem = error instanceof Error ? error.message : String(error); }
    return { ...bundle, signature, line: referenceLine ?? line, start: lineStart, end: lineStart + line.length, problem, fields: bundle.fields.map(name => {
      const index = signature.parameters.findIndex(field => field.name === name);
      return { parameter: signature.parameters[index], value: parameterValues[name] ?? '', choices: argumentItems(project, signature, index, values, speakerId, commandContext) };
    }) };
  }) : undefined;
  const parameterMetadata = { parameterValues, parameterBundles };
  const choices = parameterGroups ? commandParameterChoices(signature, values, manualPlacement) : [];
  const choiceEdits = new Map<string, TextCompletion>();
  const choiceChange = (choice: typeof choices[number], alternative: typeof choice.alternatives[number], focusField?: string, targetLine = referenceLine ?? line): TextCompletion => {
    const cacheKey = JSON.stringify([choice.id, alternative.id, focusField, targetLine]);
    const cached = choiceEdits.get(cacheKey);
    if (cached) return cached;
    try {
      const result = changeTextParameterChoice(project, targetLine, signature, choice, alternative, speakerId, focusField);
      const edit = { id: `choice:${choice.id}:${alternative.id}`, label: alternative.name, detail: '', kind: '互斥选项', insertText: result.source, replaceStart: lineStart, replaceEnd: lineStart + line.length, caretOffset: result.caret, openParameters: true };
      choiceEdits.set(cacheKey, edit);
      return edit;
    } catch (error) {
      const edit = { id: `choice:${choice.id}:${alternative.id}`, label: alternative.name, detail: '', kind: '互斥选项', insertText: '', problem: error instanceof Error ? error.message : String(error) };
      choiceEdits.set(cacheKey, edit);
      return edit;
    }
  };
  const parameterChoices: TextParameterChoice[] = choices.map(choice => ({ ...choice, alternatives: choice.alternatives.map(alternative => {
    if (choice.selected === alternative.id) return { ...alternative, selected: true };
    const change = choiceChange(choice, alternative, alternative.fields[0]);
    return { ...alternative, selected: false, change: change.problem ? undefined : change, problem: change.problem };
  }) }));
  for (const edit of edits) {
    const choice = choices.find(choice => choice.alternatives.some(alternative => alternative.fields.includes(edit.label)));
    const alternative = choice?.alternatives.find(alternative => alternative.fields.includes(edit.label));
    if (!choice || !alternative) continue;
    const conflicting = choice.alternatives.some(other => other.id !== alternative.id && other.fields.some(name => specified(name) !== undefined));
    const legacyTransform = choice.id === 'placement' && edit.label === '变换' && ['横向位置', '纵向位置', '缩放'].some(name => specified(name) !== undefined);
    if (choice.selected !== alternative.id || conflicting || legacyTransform) {
      const change = choiceChange(choice, alternative, edit.label);
      Object.assign(edit, change, { id: edit.id, label: edit.label, kind: edit.kind });
    }
  }
  let placement: TextAssistance['placement'];
  if (signature.name === '显示角色' && !directGraph) {
    const alternative = parameterChoices.find(choice => choice.id === 'placement')?.alternatives.find(alternative => !alternative.selected);
    placement = { mode: manualPlacement ? 'manual' : 'preset', change: alternative?.change, problem: alternative?.problem };
  }
  let items = field && !resultCall ? argumentItems(project, signature, parameterIndex, values, speakerId, commandContext) : [];
  const output = resultCall?.outputs[parameterIndex];
  if (resultCall && output && token.name && !naming) {
    const currentIndex = binding.bindings.indexOf(current);
    const otherBindings = (referenceBinding ?? binding).bindings.filter((entry, index) => index !== currentIndex).map(entry => entry.token);
    items = presetResultVariables(project, output, [...resultCall.bindings, ...otherBindings]).map(variable => ({
      id: variable.id, label: variable.name, detail: parameterTypeName(variable), kind: '作品参数',
      insertText: presetArgumentReference(variable.name, variable.id),
    }));
  }
  if (!naming) {
    const choice = choices.find(choice => choice.selector === field?.name);
    if (choice) items = items.map(item => {
      const alternative = choice.alternatives.find(alternative => alternative.set?.[choice.selector!] === item.insertText);
      return alternative ? { ...item, ...choiceChange(choice, alternative), id: item.id, label: item.label, kind: item.kind } : item;
    });
    if (signature.name === '显示角色' && field?.name === '站位预设') items = items.filter(item => item.id !== 'manual');
  }
  if (field?.name === '变换' && !naming && !directGraph && ['显示角色', '显示图片', '显示视频', '显示文字'].includes(signature.name)) {
    let current: Record<string, unknown> = {};
    try {
      if (token.raw) {
        if (signature.name === '显示图片') { parseImageTransform(token.raw); current = JSON.parse(token.raw) as Record<string, unknown>; }
        else {
          const fields = signature.name === '显示角色' ? actorTransformFields : videoTransformFields;
          const parsed = parseTransformText(token.raw, fields);
          current = Object.fromEntries(Object.entries(fields).flatMap(([label, key]) => parsed[key] === undefined ? [] : [[label, parsed[key]]]));
        }
      }
    }
    catch { return { start: offset, end: offset, items: [], query, signature, parameterIndex, parameterEdits: edits, parameterGroups, parameterChoices, placement, ...parameterMetadata }; }
    const defaults: Record<string, unknown> = signature.name === '显示角色' ? { 横向位置: .5, 纵向位置: 1, 缩放: 1, 旋转: 0 } : signature.name === '显示图片' ? { 位置: [.5, .5], 缩放: [1, 1], 旋转: 0, 不透明度: 1 } : { 横向位置: .5, 纵向位置: .5, 宽度: signature.name === '显示文字' ? .8 : 1, 高度: signature.name === '显示文字' ? .2 : 1 };
    items = Object.entries(defaults).map(([key, fallback]) => { const text = JSON.stringify({ ...current, [key]: current[key] ?? fallback }); return { id: 'transform:' + key, label: key, kind: '变换子参数', detail: `当前 ${JSON.stringify(current[key] ?? fallback)}`, insertText: text, caretOffset: text.indexOf(JSON.stringify(key) + ':') + key.length + 3 }; });
    const fields: TextTransformField[] = Object.entries(defaults).flatMap(([key, fallback]) => Array.isArray(fallback)
      ? fallback.map((value, axis) => ({ name: `${key} ${axis ? 'Y' : 'X'}`, key, axis, value: Number((Array.isArray(current[key]) ? current[key] : fallback)[axis] ?? value) }))
      : [{ name: key, key, value: Number(current[key] ?? fallback), ...(key === '不透明度' ? { min: 0, max: 1 } : key === '宽度' || key === '高度' ? { min: .000001 } : {}) }]);
    const start = lineStart + colon + 1 + token.valueStart, end = lineStart + colon + 1 + token.end;
    return { start, end, items, query: '', signature, parameterIndex, parameterEdits: edits, parameterGroups, parameterChoices, placement, ...parameterMetadata, transform: { value: current, fields, start, end } };
  }
  const presetPort = presetInputs?.[parameterIndex - 1];
  if (preset && presetPort) {
    const resources = presetInputResources(project, preset.pageId, presetPort.dataType);
    if (resources) items = resources.map(item => ({ ...item, label: item.name, detail: presetPort.name, insertText: presetArgumentReference(item.name, item.id), kind: presetPort.name }));
  }
  let resource: CompletionResource | undefined;
  const resourceItem = (item: { id: string; name: string }, kind: string, assetId?: string): TextCompletion => ({ id: item.id, label: item.name, insertText: serializeParameterValue(textReference(item.name, item.id)), kind, detail: kind, assetId });
  if (graph && parameterIndex >= parameterOffset) {
    const pin = graph.exposedInputs[parameterIndex - parameterOffset];
    if (pin) {
      const target = blueprintInputTarget(graph, pin.id, { blueprints: availablePerformanceBlueprints(project) });
      const actorTargets = blueprintActorInstanceTargets(graph, pin.id, { blueprints: availablePerformanceBlueprints(project) });
      if (actorTargets.length) {
        const actorTarget = actorTargets.length === 1 ? actorTargets[0] : undefined;
        const characterInput = actorTarget ? graph.exposedInputs.findIndex(input => input.dataType === 'character' && blueprintInputTarget(graph, input.id, { blueprints: availablePerformanceBlueprints(project) }).node === actorTarget) : -1;
        const specified = String(characterInput >= 0 ? values[characterInput + parameterOffset] || graph.exposedInputs[characterInput].defaultValue || '' : actorTarget?.properties.characterId ?? '');
        const selected = project.characters.find(character => character.id === specified || character.name === argumentName(specified) || specified.endsWith('【' + character.id + '】'))?.id;
        items = actorNumberItems(project, selected ?? (!specified && actorTarget?.type === 'showCharacter' ? speakerId : undefined));
      }
      else if (target.pinId === 'lifetime') items = Object.entries(actorLifetimes).map(([id, name]) => ({ id, label: name, insertText: id, detail: name, kind: '显示范围' }));
      else if (target.node?.type === 'showCharacter' && (target.pinId === 'presetId' || target.pinId === 'framingId')) {
        const ownerIndex = graph.exposedInputs.findIndex(port => port.dataType === 'character' && blueprintInputTarget(graph, port.id, { blueprints: availablePerformanceBlueprints(project) }).node === target.node);
        const actor = ownerIndex < 0 ? String(target.node.properties.characterId ?? '') : values[ownerIndex + parameterOffset] || String(graph.exposedInputs[ownerIndex].defaultValue ?? '');
        const id = project.characters.find(character => character.id === actor || character.name === argumentName(actor) || actor.endsWith(`【${character.id}】`))?.id ?? speakerId ?? '';
        items = [{ id: 'default', label: '角色默认', detail: pin.name, insertText: 'default', kind: pin.name }, ...(target.pinId === 'presetId' ? characterDisplayPresets(project, id) : characterFramingPresets(project, id)).map(preset => ({ id: preset.id, label: preset.name, detail: pin.name, insertText: preset.id, kind: pin.name }))];
      }
      else if (pin.dataType === 'asset') {
        resource = blueprintAssetFilter(withProjectGraphs({ ...project }, availablePerformanceBlueprints(project)), graph, pin);
        const categories = resource.category === 'all' ? undefined : assetCategories(project);
        items = project.assets.filter(asset => (resource!.kind === 'all' || asset.kind === resource!.kind) && (!categories || categories.get(asset.id) === resource!.category)).map(asset => ({ ...resourceItem(asset, pin.name, asset.kind === 'image' ? asset.id : undefined), aliases: [asset.path, asset.sourcePath ?? ''] }));
        if (!pin.required) items.unshift({ id: 'none', label: '无', insertText: '无', detail: '不使用此素材，覆盖默认值', kind: pin.name });
      } else if (pin.dataType === 'scene') items = project.scenes.map(scene => resourceItem(scene, '小章节'));
      else if (target.pinId === 'expressionId') {
        const nextDialogue = source.slice(lineEnd < 0 ? source.length : lineEnd + 1).split('\n').find(line => /^\s*[^@#\s][^：:]*[：:]/.test(line));
        const characterInput = graph.exposedInputs.findIndex(input => input.dataType === 'character');
        const specified = characterInput >= 0 ? values[characterInput + parameterOffset] || String(graph.exposedInputs[characterInput].defaultValue ?? '') : String(target.node?.properties.characterId ?? '');
        const speaker = target.node?.type === 'showCharacter' && !specified ? project.characters.find(character => character.name === nextDialogue?.split(/[：:]/)[0].trim())?.id : project.characters.find(character => character.id === specified || character.name === argumentName(specified))?.id;
        items = (effectiveCharacter(project, speaker ?? '')?.expressions ?? []).map(expression => resourceItem(expression, '表情', expression.assetId));
      } else if (pin.dataType === 'number' || pin.dataType === 'boolean') items = (pin.dataType === 'boolean' ? [true, false] : [...new Set([typeof pin.defaultValue === 'number' ? pin.defaultValue : 0, 0, .5, 1])]).map(value => ({ id: String(value), label: serializeParameterValue(value), insertText: serializeParameterValue(value), detail: '参数值', kind: pin.name }));
    }
  } else if (field && ['sceneAsset', 'image', 'video', 'asset', 'bgm', 'sound', 'voice'].includes(field.kind)) {
    resource = { kind: field.kind === 'asset' ? 'all' : field.kind === 'video' ? 'video' : ['sceneAsset', 'image'].includes(field.kind) ? 'image' : 'audio', category: field.kind === 'sceneAsset' ? 'scene' : field.kind === 'image' || field.kind === 'asset' ? 'all' : field.kind as 'video' | 'bgm' | 'sound' | 'voice' };
  }
  const used = new Set(binding.bindings.filter(item => item !== current && item.token.raw).map(item => item.index));
  if (field?.kind !== 'blueprint' && (naming || token.name === undefined)) {
    const names = signature.parameters.flatMap((parameter, index) => parameter.kind === 'blueprint' || used.has(index) || !visibleParameter(parameter.name) ? [] : [{ id: 'name:' + index, label: argumentName(parameter.name), detail: parameter.detail, aliases: [argumentName(parameter.name)], insertText: parameterKey(parameter), kind: '参数名', openParameters: true, group: parameterGroups?.find(group => group.indices.includes(index))?.name }]);
    const safeNames = names.map(item => {
      const edit = edits.find(edit => edit.label === item.label && (edit.replaceStart === lineStart || edit.problem));
      const choice = choices.find(choice => choice.alternatives.some(alternative => alternative.fields.includes(item.label)));
      const alternative = choice?.alternatives.find(alternative => alternative.fields.includes(item.label));
      if (!edit || !choice || !alternative) return item;
      const rawLine = referenceLine ?? line, rawToken = referenceBinding?.bindings[binding.bindings.indexOf(current)]?.token ?? token;
      const rawStart = rawLine.search(/[:：]/) + 1;
      const targetLine = rawLine.slice(0, rawStart + rawToken.start) + rawLine.slice(rawStart + rawToken.end);
      return { ...item, ...choiceChange(choice, alternative, item.label, targetLine), id: item.id, label: item.label, kind: item.kind };
    });
    items = naming ? safeNames : [...items, ...safeNames];
  }
  return { start: lineStart + colon + 1 + from, end: lineStart + colon + 1 + to, query, items: !explicit && !naming && items.some(item => item.label === query) ? [] : rank(items, query), signature, parameterIndex, parameterEdits: edits, parameterGroups, parameterChoices, placement, ...parameterMetadata, resource: naming ? undefined : resource };
}
function rank(items: TextCompletion[], query: string) {
  return items.map(item => ({ item, score: completionScore(item.label, query, item.aliases) })).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, 60).map(entry => entry.item);
}
