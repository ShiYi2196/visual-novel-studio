import { useEffect, useMemo, useState } from 'react';
import type { Project, UiComponent } from '../core/model';
import { managedListDesign } from '../core/ui-managed-list';
import type { ManagedListFocus } from './UiManagedListCard';

export function useManagedListDesign(project: Project, pageId: string | undefined, components: UiComponent[], selectedId: string | undefined, select: (id?: string) => void) {
  const [request, setRequest] = useState<ManagedListFocus>();
  useEffect(() => {
    const focus = (event: Event) => {
      const item = (event as CustomEvent<ManagedListFocus>).detail;
      if (!item || item.projectId !== project.id || item.pageId !== pageId) return;
      setRequest(previous => ({ ...item, sample: item.sample ?? (previous?.hostId === item.hostId ? previous.sample : undefined) }));
      if (item.componentId) select(item.componentId);
    };
    window.addEventListener('vn-managed-list-focus', focus);
    return () => window.removeEventListener('vn-managed-list-focus', focus);
  }, [pageId, project.id, select]);
  return useMemo(() => {
    const focus = request && request.pageId === pageId && request.projectId === project.id ? request : undefined;
    const selection = { selectedId, hostId: focus?.hostId, itemId: focus?.itemId, sample: focus?.sample };
    const samples = managedListDesign(project, components, selection);
    return { samples, selection: samples.size ? selection : undefined };
  }, [project, components, selectedId, pageId, request]);
}
