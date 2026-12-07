import { gamePresetSchema, type GamePreset } from './game-preset-schema';
import { makeId, variableValueType, type PageValue, type Project, type StoryNode, type UiPageParameter, type VariableValue } from './model';
import { pageAndBindingFormat, requireProjectFormat } from './project-format';
import { uiPageInputValues, uiPageInterface, uiPageInterfaceKnown, uiPageParameterDefault, validUiPageParameterValue } from './ui-page-interface';
import { uiPage } from './ui-pages';
import type { GamePresetCanvasHotspot, GamePresetFieldWidget, GamePresetTableColumn } from './game-preset-layout';
import { investigationSceneOutputIds } from './investigation-scene-schema';

export type { GamePreset, GamePresetInputs, GamePresetOutputs } from './game-preset-schema';
export type GamePresetStoryNode = Extract<StoryNode, { kind: 'minigame' }>;

export type GamePresetTableRow = Record<string, VariableValue>;
const reservedTableKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function parseGamePresetTableRows(raw: unknown, columns: readonly GamePresetTableColumn[]): GamePresetTableRow[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(item => item && typeof item === 'object' && !Array.isArray(item)).map(item => {
    const row: GamePresetTableRow = Object.fromEntries(Object.entries(item).filter(([key, value]) => !reservedTableKeys.has(key)
      && (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)))) as GamePresetTableRow;
    for (const column of columns) {
      if (reservedTableKeys.has(column.key) || Object.hasOwn(row, column.key)) continue;
      row[column.key] = column.type === 'boolean' ? false : column.type === 'number' ? 0 : '';
    }
    return row;
  });
}

export function serializeGamePresetTableRows(rows: readonly GamePresetTableRow[]): string {
  const serialized = JSON.stringify(rows.map(row => Object.fromEntries(Object.entries(row).filter(([key, value]) => !reservedTableKeys.has(key)
    && (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value))))));
  if (serialized.length > 32768) throw new Error('表格内容超过 32768 个字符，请减少行数或缩短文字。');
  return serialized;
}

export function gamePresetWidgetCompatible(type: UiPageParameter['dataType'], widget?: GamePresetFieldWidget): boolean {
  if (type === 'uiTransform' || type === 'story') return widget === undefined;
  if (widget === 'slider') return type === 'number';
  if (widget === 'table' || widget === 'color' || widget === 'variable' || widget === 'multiline') return type === 'string';
  if (widget === 'select') return type === 'string' || type === 'number';
  if (widget === 'asset') return type === 'asset';
  if (widget === 'character') return type === 'character';
  return true;
}

export function gamePresetScalarDefault(parameter: UiPageParameter): VariableValue | undefined {
  if (parameter.dataType === 'uiTransform') return undefined;
  const value = uiPageParameterDefault(parameter);
  return typeof value === 'object' ? undefined : value;
}

export function gamePresetHotspotRect(hotspot: GamePresetCanvasHotspot, mode: 'point' | 'rect', values: Readonly<Record<string, VariableValue>>) {
  const numberValue = (inputId: string | undefined, fallback: number) => {
    const value = inputId ? values[inputId] : undefined;
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  };
  const limited = (value: number, minimum: number, maximum: number) => Math.round(Math.min(maximum, Math.max(minimum, value)) * 1000) / 1000;
  const width = mode === 'rect' ? limited(numberValue(hotspot.widthInputId, .2), .04, 1) : 0;
  const height = mode === 'rect' ? limited(numberValue(hotspot.heightInputId, .2), .04, 1) : 0;
  return { x: limited(numberValue(hotspot.xInputId, .1), 0, 1 - width), y: limited(numberValue(hotspot.yInputId, .1), 0, 1 - height), width, height };
}

function inputProblem(project: Project, pageId: string, parameter: UiPageParameter, value: PageValue): string | undefined {
  if (!validUiPageParameterValue(parameter.dataType, value)) return `页面输入「${parameter.name}」类型不匹配。`;
  if (typeof value !== 'string' || !value) return;
  const kind = parameter.dataType;
  const exists = kind === 'asset' ? project.assets.some(item => item.id === value) : kind === 'scene' ? project.scenes.some(item => item.id === value)
    : kind === 'character' ? project.characters.some(item => item.id === value) : kind === 'ui' ? !!uiPage(project, value)
    : kind === 'story' ? project.nodes.some(item => item.id === value && item.kind === 'passage')
    : kind === 'component' ? project.ui.customPages.find(page => page.id === pageId)?.components.some(item => item.id === value) : true;
  if (!exists) return `页面输入「${parameter.name}」引用的内容不存在或不属于该页面。`;
}

export function gamePresetEditorPageProblem(project: Project, preset: GamePreset): string | undefined {
  if (preset.editorPageId && !project.editorPages?.some(page => page.id === preset.editorPageId)) return `归属的编辑页“${preset.editorPageId}”不存在。`;
}

export function gamePresetProblem(project: Project, preset: GamePreset): string | undefined {
  if (!project.ui.customPages.some(page => page.id === preset.pageId)) return '玩法预设需要选择一个自定义游戏页面。';
  const definition = uiPageInterface(project, preset.pageId);
  if (!uiPageInterfaceKnown(definition) || definition?.recovery !== undefined) return '游戏页接口暂不兼容，请先恢复接口。';
  if (preset.scene && Object.values(investigationSceneOutputIds).some(id => !definition?.outputs.some(output => output.id === id && output.dataType === 'string'))) return '互动场景需要保留文字类型的返回内容和互动点编号输出。';
  const requiredTransform = definition?.inputs.find(input => input.dataType === 'uiTransform' && input.required && input.defaultValue === undefined);
  if (requiredTransform) return `玩法预设不能填写界面变换，请为必填输入「${requiredTransform.name}」设置页面默认值。`;
  for (const field of preset.editorLayout?.sections.flatMap(section => section.fields) ?? []) {
    const parameter = definition?.inputs.find(item => item.id === field.inputId);
    if (!parameter) return `填写页编排的页面输入已不存在：${field.inputId}。`;
    if (field.multiline && parameter.dataType !== 'string') return `填写页输入「${parameter.name}」不是文字，不能使用多行输入。`;
    if (!gamePresetWidgetCompatible(parameter.dataType, field.widget)) return `填写页输入「${parameter.name}」的控件与页面输入类型不兼容。`;
    if (field.visibleWhen) {
      const condition = definition?.inputs.find(input => input.id === field.visibleWhen?.inputId);
      if (!condition) return `填写页输入「${parameter.name}」的显隐条件引用了不存在的页面输入。`;
      if (condition.dataType === 'uiTransform') return `填写页输入「${parameter.name}」的显隐条件不能比较界面变换。`;
    }
    if (field.widget === 'select' && parameter.dataType === 'number' && field.options?.some(option => !option.value.trim() || !Number.isFinite(Number(option.value)))) return `填写页输入「${parameter.name}」的下拉选项必须填写有效数字。`;
    if (field.widget === 'table' && field.columns?.some(column => column.type === 'select' && !column.options?.length)) return `填写页输入「${parameter.name}」的表格下拉列至少需要一个选项。`;
  }
  for (const section of preset.editorLayout?.sections ?? []) {
    const canvas = section.canvas;
    if (!canvas) continue;
    if (canvas.backgroundInputId && !definition?.inputs.some(input => input.id === canvas.backgroundInputId && input.dataType === 'asset')) return `分区「${section.title}」的画布底图必须绑定素材类型的页面输入。`;
    for (const hotspot of canvas.hotspots) {
      for (const inputId of [hotspot.xInputId, hotspot.yInputId, hotspot.widthInputId, hotspot.heightInputId]) {
        if (inputId !== undefined && !definition?.inputs.some(input => input.id === inputId && input.dataType === 'number')) return `画布标点「${hotspot.label}」的坐标与尺寸必须绑定数值类型的页面输入。`;
      }
      if (hotspot.labelInputId && !definition?.inputs.some(input => input.id === hotspot.labelInputId && input.dataType === 'string')) return `画布标点「${hotspot.label}」的名称必须绑定文字类型的页面输入。`;
    }
  }
  for (const [id, value] of Object.entries(preset.inputs ?? {})) {
    const parameter = definition?.inputs.find(item => item.id === id);
    if (!parameter) return `预设使用的页面输入已不存在：${id}。`;
    const problem = inputProblem(project, preset.pageId, parameter, value);
    if (problem) return problem;
  }
}

export function gamePresetCall(project: Project, node: GamePresetStoryNode) {
  const preset = project.gamePresets?.find(item => item.id === node.presetId);
  if (!preset) throw new Error('请为剧情节点选择一个有效的玩法预设。');
  const problem = gamePresetProblem(project, preset);
  if (problem) throw new Error(problem);
  const definition = uiPageInterface(project, preset.pageId);
  if (!definition && Object.keys(node.presetInputs ?? {}).length) throw new Error('游戏页未声明这些输入。');
  const inputs = uiPageInputValues(project, preset.pageId, { ...preset.inputs, ...node.presetInputs });
  for (const parameter of definition?.inputs ?? []) {
    const mismatch = inputProblem(project, preset.pageId, parameter, inputs[parameter.id]);
    if (mismatch) throw new Error(mismatch);
  }
  const outputs = Object.entries(node.presetOutputs ?? {}).map(([id, variableId]) => {
    const parameter = definition?.outputs.find(item => item.id === id), variable = project.variables.find(item => item.id === variableId);
    if (!parameter) throw new Error(`页面结果「${id}」已不存在。`);
    if (!variable || variable.source || !['number', 'boolean', 'string'].includes(parameter.dataType) || variable.type === 'asset' || variableValueType(variable) !== parameter.dataType) {
      throw new Error(`页面结果「${parameter.name}」需要同类型且可写的作品参数。`);
    }
    const fallback = gamePresetScalarDefault(parameter);
    if (!validUiPageParameterValue(parameter.dataType, fallback)) throw new Error(`页面结果「${parameter.name}」的默认值类型不匹配。`);
    return { id, variable, fallback };
  });
  if (new Set(outputs.map(output => output.variable.id)).size !== outputs.length) throw new Error('同一个作品参数只能接收一项页面结果。');
  return { preset, pageId: preset.pageId, inputs, outputs };
}

export function gamePresetCalls(project: Project, presetId: string): GamePresetStoryNode[] {
  return project.nodes.filter((node): node is GamePresetStoryNode => node.kind === 'minigame' && node.template === 'preset' && node.presetId === presetId);
}

export function makeGamePreset(pageId: string, name = '玩法预设'): GamePreset {
  return { id: makeId('preset'), name, pageId };
}

export function saveGamePreset(project: Project, next: GamePreset): void {
  const preset = gamePresetSchema.parse(next), presets = project.gamePresets ?? [];
  const previous = presets.find(item => item.id === preset.id);
  if (!previous && presets.length >= 128) throw new Error('玩法预设数量已达上限。');
  if (!previous && (project.nodes.some(item => item.id === preset.id) || project.ui.customPages.some(item => item.id === preset.id) || project.editorPages?.some(item => item.id === preset.id))) throw new Error('玩法预设标识与已有页面或剧情节点重复。');
  if (project.extensions?.installed.some(record => record.resources.some(resource => resource.kind === 'gamePreset' && resource.projectId === preset.id))) throw new Error('这是扩展提供的玩法预设。请新建预设或解除扩展关联后再编辑。');
  const problem = gamePresetEditorPageProblem(project, preset) ?? gamePresetProblem(project, preset);
  if (problem) throw new Error(problem);
  const used = gamePresetCalls(project, preset.id);
  if (used.length && previous?.pageId !== preset.pageId) throw new Error(`玩法预设仍被「${used[0].name}」引用，不能更换目标页面。`);
  const gamePresets = previous ? presets.map(item => item.id === preset.id ? preset : item) : [...presets, preset];
  for (const node of used) gamePresetCall({ ...project, gamePresets }, node);
  project.gamePresets = gamePresets;
  requireProjectFormat(project, pageAndBindingFormat(project));
}

export function removeGamePreset(project: Project, presetId: string): void {
  if (project.extensions?.installed.some(record => record.resources.some(resource => resource.kind === 'gamePreset' && resource.projectId === presetId))) throw new Error('这是扩展提供的玩法预设，请从扩展管理中移除或解除关联。');
  const editorPage = project.editorPages?.find(page => page.presetIds.includes(presetId));
  if (editorPage) throw new Error(`玩法预设仍被编辑页“${editorPage.name}”引用，请先调整该页的模板。`);
  const use = gamePresetCalls(project, presetId)[0];
  if (use) throw new Error(`玩法预设仍被「${use.name}」引用，请先更换该剧情节点的预设。`);
  const scene = project.gamePresets?.find(item => item.id === presetId)?.scene;
  if (scene?.version === 2 && scene.bindings.points.some(point => point.operationsNodeId)) throw new Error('此场景仍管理互动点的点击操作。请先在编辑页移除对应互动点，再删除场景；页面和事件图不会被隐式删除。');
  const kept = project.gamePresets?.filter(item => item.id !== presetId);
  if (kept?.length) project.gamePresets = kept;
  else delete project.gamePresets;
}
