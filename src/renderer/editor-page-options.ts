import { findEditorPageForPreset } from '../core/editor-pages';
import { extensionResourceOwner, type ExtensionCapabilityRegistry } from '../core/extension-capabilities';
import type { InstalledExtension } from '../core/extension-state';
import type { GamePreset } from '../core/game-presets';
import type { Project } from '../core/model';

export type EditorPageStart = '' | 'page' | 'existing' | 'author';

export function editorPageOptions(project: Project, registry?: ExtensionCapabilityRegistry) {
  const allPresets = project.gamePresets ?? [];
  const presets = registry ? allPresets.filter(preset => registry.canAdd(preset.id)) : allPresets;
  const scenePages = new Set(allPresets.filter(preset => preset.scene?.kind === 'hotspotScene').map(preset => preset.pageId));
  const gamePages = project.ui.customPages.filter(page => page.id !== project.gameRuntime?.pageId && !scenePages.has(page.id) && (!registry || registry.canAdd(page.id)));
  const initialMode: EditorPageStart = presets.length ? 'existing' : gamePages.length ? 'page' : '';
  return { gamePages, presets, initialMode, hasScene: presets.some(preset => preset.scene?.kind === 'hotspotScene') };
}

export function presetExtension(project: Project, presetId: string) {
  return extensionResourceOwner(project.extensions, 'gamePreset', presetId);
}

export function presetRemovalProblem(project: Project, presetId: string, callCount: number) {
  if (callCount) return '剧本仍在使用此预设';
  const templatePage = project.editorPages?.find(page => page.presetIds.includes(presetId));
  if (templatePage) return `编辑页「${templatePage.name}」仍在使用此起步模板`;
}

export function resourceSource(owner?: InstalledExtension) {
  return owner ? `扩展 · ${owner.name}` : '当前作品';
}

export function presetDescription(project: Project, preset: GamePreset) {
  const page = findEditorPageForPreset(project, preset.id);
  const kind = preset.scene ? '场景交互' : '玩法表单';
  return [kind, resourceSource(presetExtension(project, preset.id)), page && `编辑页「${page.name}」`].filter(Boolean).join(' · ');
}

export function gamePageLabel(project: Project, page: Project['ui']['customPages'][number]) {
  const owner = extensionResourceOwner(project.extensions, 'gamePage', page.id);
  return owner ? `${page.name} · ${resourceSource(owner)}` : page.name;
}
