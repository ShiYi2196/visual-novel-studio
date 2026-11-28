import type { Project, UiComponent } from './model';
import { uiComponentPageId } from './ui-page-settings';
import { pageSoundSetting } from './ui-page-media';
import { uiButtonPropertyRemoved } from './ui-button-behavior-state';
import { uiComponentCatalog } from './ui-component-catalog';

export function uiHasInteractionSounds(component: Pick<UiComponent, 'kind'>) {
  return uiComponentCatalog[component.kind].interactionSounds;
}

function uiInteractionSound(project: Project, field: 'hoverSoundId' | 'clickSoundId', component?: UiComponent, pageId?: string): string | undefined {
  if (component && uiButtonPropertyRemoved(component, field === 'hoverSoundId' ? 'hoverSound' : 'clickSound')) return;
  const page = pageId ?? (component && uiComponentPageId(project, component));
  const own = component?.[field];
  const id = own === undefined ? (page ? pageSoundSetting(project, page)[field] : project.ui[field]) : own;
  return project.assets.find(asset => asset.id === id && asset.kind === 'audio')?.id;
}

export function uiHoverSound(project: Project, component?: UiComponent, pageId?: string): string | undefined {
  return uiInteractionSound(project, 'hoverSoundId', component, pageId);
}

export function uiClickSound(project: Project, component?: UiComponent, pageId?: string): string | undefined {
  return uiInteractionSound(project, 'clickSoundId', component, pageId);
}
