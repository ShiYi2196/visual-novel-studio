import { createHash } from 'node:crypto';
import type { ExtensionSource } from '../../src/core/extension-package';
import { renameFlowStyleReferences } from '../../src/core/flow-style';
import type { Project } from '../../src/core/model';
import type { BuiltinUiPage } from '../../src/core/ui-page-catalog';
import { renameUiPage, systemPageDisplayName } from '../../src/core/ui-pages';

export const aihongUiPageNames = [
  { page: 'main', name: '标题', sourceId: 'ai_title_background' },
  { page: 'say', name: '对话', sourceId: 'ai_dialogue_background' },
  { page: 'choice', name: '选项', sourceId: 'ai_story_choices' },
  { page: 'save', name: '存读档', sourceId: 'ai_save_background' },
  { page: 'preferences', name: '设置', sourceId: 'ai_settings_background' },
  { page: 'history', name: '对话历史', sourceId: 'ai_history_background' },
  { page: 'messageBox', name: '确认对话框', sourceId: 'ai_confirm_panel' },
  { page: 'gallery', name: '画廊', sourceId: 'ai_gallery_background' },
  { page: 'musicRoom', name: '音乐室', sourceId: 'ai_musicroom_background' },
  { page: 'voiceCollection', name: '语音收藏', sourceId: 'ai_voicecollection_background' },
  { page: 'flowchart', name: '剧情流程图', sourceId: 'ai_flowchart_background' },
  { page: 'chapterTitle', name: '章节标题', sourceId: 'ai_chapter_title_background' },
] as const satisfies readonly { page: BuiltinUiPage; name: string; sourceId: string }[];

export const aihongFlowStyleNames = [
  { id: 'ai_flow_main', name: '主线框', imageId: 'ai_ui_37adb4cb2b67d83f' },
  { id: 'ai_flow_memory', name: '回忆框', imageId: 'ai_ui_b97c86336119f069' },
  { id: 'ai_flow_ending', name: '结局框', imageId: 'ai_ui_469e3bdcacbe8fd1' },
] as const;

export interface AihongPresetNameChange { kind: 'page' | 'flowStyle' | 'prefab' | 'animationPreset' | 'theme'; id: string; before: string; after: string }
export interface AihongPresetNameSkip { kind: AihongPresetNameChange['kind']; id: string; name: string; reason: string }
export function aihongPresetName(name: string) {
  const next = name.startsWith('哀鸿') ? name : `哀鸿 · ${name}`;
  if (next.length > 120) throw new Error(`哀鸿界面资源“${name}”添加前缀后超过 120 个字符，请先缩短名称。`);
  return next;
}

function setFlowStyleName(project: Project, id: string, name: string) {
  const style = project.ui.flowStyles?.find(item => item.id === id);
  if (!style || style.name === name) return;
  if (project.scriptText) project.scriptText.content = renameFlowStyleReferences(project.scriptText.content, id, style.name, name);
  style.name = name;
}

export function renameAihongTemplatePresetNames(source: Project) {
  const project = structuredClone(source), changes: AihongPresetNameChange[] = [], skipped: AihongPresetNameSkip[] = [];
  for (const entry of aihongUiPageNames) {
    if (project.ui.disabledPages?.includes(entry.page) || !project.ui.components.some(component => component.page === entry.page
      && (component.id === entry.sourceId || component.id === `${entry.sourceId}_owner` && component.objectRoot))) continue;
    const id = `ui:${entry.page}`, before = systemPageDisplayName(project, entry.page), after = aihongPresetName(entry.name);
    if (before === after || before.startsWith('哀鸿')) continue;
    if (before !== entry.name) {
      skipped.push({ kind: 'page', id, name: before, reason: '页面已有作者自定义名称。' });
      continue;
    }
    renameUiPage(project, id, after);
    changes.push({ kind: 'page', id, before, after });
  }
  for (const entry of aihongFlowStyleNames) {
    const style = project.ui.flowStyles?.find(item => item.id === entry.id);
    if (!style || style.name.startsWith('哀鸿')) continue;
    if (style.name !== entry.name || style.skin?.idle !== entry.imageId) {
      skipped.push({ kind: 'flowStyle', id: style.id, name: style.name, reason: '名称或图片已由作者修改，不按相似名称推断来源。' });
      continue;
    }
    const after = aihongPresetName(entry.name);
    if (project.ui.flowStyles!.some(item => item.id !== style.id && (item.name === style.name || item.name === after))) {
      skipped.push({ kind: 'flowStyle', id: style.id, name: style.name, reason: '存在同名预设，需先核对文字引用。' });
      continue;
    }
    changes.push({ kind: 'flowStyle', id: style.id, before: style.name, after });
    setFlowStyleName(project, style.id, after);
  }
  return { project, changes, skipped };
}

export function renameAihongInterfaceExport(source: ExtensionSource): ExtensionSource {
  if (source.manifest.id !== 'local.aihong-interface') return source;
  const project = structuredClone(source.project), manifest = structuredClone(source.manifest);
  for (const resource of manifest.provides) {
    if (!['page', 'theme', 'flowStyle', 'prefab', 'animationPreset'].includes(resource.kind)) continue;
    const before = resource.name, after = aihongPresetName(before);
    resource.name = after;
    if (resource.kind === 'page' && !resource.scheme) renameUiPage(project, `ui:${resource.slot}`, aihongPresetName(systemPageDisplayName(project, resource.slot)));
    if (resource.kind === 'flowStyle') {
      const style = project.ui.flowStyles?.find(item => item.id === resource.id);
      if (style) setFlowStyleName(project, style.id, aihongPresetName(style.name));
    }
    if (resource.kind === 'prefab') {
      const prefab = project.ui.prefabs?.find(item => item.id === resource.id);
      if (prefab) prefab.name = aihongPresetName(prefab.name);
      for (const instance of project.ui.prefabInstances ?? []) if (instance.prefabId === resource.id && instance.baseline.id === resource.id) instance.baseline.name = aihongPresetName(instance.baseline.name);
    }
    if (resource.kind === 'animationPreset') {
      const preset = project.ui.animationPresets?.find(item => item.id === resource.id);
      if (preset) preset.name = aihongPresetName(preset.name);
    }
  }
  manifest.project = createHash('sha256').update(JSON.stringify(project, null, 2) + '\n').digest('hex');
  return { project, manifest };
}
