import type { Project, UiComponent } from '../core/model';
import { uiSubtreeIds } from '../core/ui-hierarchy';
import { managedListIndex } from '../core/ui-managed-list';
import type { godotConfirmations } from './godot-ui-confirmation';
import type { GodotUiEvents } from './godot-ui-events';
import type { GodotMediaRequest } from './godot-visuals';

export type GodotPanelEvents = GodotUiEvents & Partial<Pick<ReturnType<typeof godotConfirmations>, 'confirm' | 'stageConfirmations'>>;

export function prepareGodotPanel<Page>(requireMedia: GodotMediaRequest, events: GodotPanelEvents | undefined,
  prepare: (collect: GodotMediaRequest) => Page | undefined) {
  const pending = new Map<string, Parameters<GodotMediaRequest>>();
  const collect: GodotMediaRequest = (...request) => pending.set(JSON.stringify(request), request);
  const discardEvents = events?.checkpoint();
  const finishConfirmations = events?.stageConfirmations?.(collect);
  let page: Page | undefined;
  try {
    page = prepare(collect);
  } finally {
    finishConfirmations?.(!!page);
    if (!page) discardEvents?.();
  }
  if (page) for (const request of pending.values()) requireMedia(...request);
  return page;
}

export function prepareGodotNavigationPanel<Page>(project: Project, pageId: string, components: UiComponent[],
  requireMedia: GodotMediaRequest, events: GodotPanelEvents | undefined,
  prepare: (collect: GodotMediaRequest, components: UiComponent[]) => Page | undefined) {
  const rows = components.filter(item => item.repeat).map(item => item.id);
  for (const [id, part] of managedListIndex(project, components).parts) {
    if (part.row || part.role === 'template') rows.push(id);
  }
  if (!rows.length) return prepareGodotPanel(requireMedia, events, collect => prepare(collect, components));
  const omitted = uiSubtreeIds(components, rows);
  const visible = components.filter(item => !omitted.has(item.id));
  const build = () => prepareGodotPanel(requireMedia, events, collect => prepare(collect, visible));
  return events ? events.forLayout(pageId, new Set(visible.map(item => item.id)), build) : build();
}
