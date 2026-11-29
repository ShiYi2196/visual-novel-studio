import type { UiScriptBehavior } from './behavior-script-schema';
import type { Project, UiComponent } from './model';
import { inspectUiBehaviorBindings } from './ui-script-behaviors';

export const uiBehaviorDispatchKey = (event: UiScriptBehavior['event'], sourceId = '') => event + ':' + (['show', 'hide', 'timer', 'message'].includes(event) ? '' : sourceId);

export function uiBehaviorPageDispatch(project: Project, peers: UiComponent[]) {
  const { bindings, problems } = inspectUiBehaviorBindings(project, peers);
  const entries = new Map<string, typeof bindings>();
  for (const binding of bindings) {
    const key = uiBehaviorDispatchKey(binding.behavior.event, binding.source.id), list = entries.get(key);
    if (list) list.push(binding); else entries.set(key, [binding]);
  }
  return { entries, problems };
}
