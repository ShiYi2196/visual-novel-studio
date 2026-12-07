import { useEffect, useMemo, useState } from 'react';
import type { Project, UiComponent } from '../core/model';
import { managedListIndex, managedListPresentation } from '../core/ui-managed-list';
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
    const result = new Map<string, { visible: boolean; text?: string; image?: string | null; zoom?: boolean; scrollY?: number }>();
    const index = managedListIndex(project, components), selection = selectedId && index.parts.get(selectedId), locked = new Set<string>();
    for (const id of index.disabledWidgets) result.set(id, { visible: false });
    for (const spec of index.specs.values()) {
      const current = request?.pageId === pageId && request?.projectId === project.id && request.hostId === spec.owner ? request : undefined;
      const source = !!selection && selection.owner === spec.owner && selection.role === 'template';
      const viewer = !!selection && selection.owner === spec.owner && !selection.row && ['viewerRoot','viewerImage','previousImage','nextImage','close','zoom'].includes(selection.role);
      const entryId = current?.itemId ?? (selection && selection.owner === spec.owner && selection.item);
      const position = spec.list.items.findIndex(entry => entry.id === entryId), entry = spec.list.items[Math.max(0, position)];
      const page = Math.max(0, Math.floor(position / (spec.list.rows * spec.list.columns)));
      const view = { page, detail: viewer ? entry?.id : undefined, variant: viewer ? entry?.variants?.[0] : undefined };
      const sample = current?.sample === 'locked' ? { ...spec, list: { ...spec.list, items: spec.list.items.map(item => ({ ...item, unlocked: undefined })) } } : spec;
      for (const [id, part] of index.parts) {
        if (part.owner !== spec.owner) continue;
        const value = managedListPresentation(sample, part, view, current?.sample === 'locked' ? locked : undefined);
        const visible = source ? part.role === 'template' : current?.sample === 'empty' ? !part.row && part.role === 'viewport' : viewer && !entry ? !part.row && !['viewport','template','pageLabel','previousPage','nextPage','stop'].includes(part.role) : value.visible;
        const scrollY = part.role === 'viewport' && spec.list.mode === 'scroll' && position >= spec.list.rows * spec.list.columns ? Math.floor(position / spec.list.columns) * project.height * (components.find(node => node.id === spec.owner)?.height ?? 1) * .88 / spec.list.rows : undefined;
        result.set(id, { ...value, visible, scrollY });
      }
    }
    return result;
  }, [project, components, selectedId, pageId, request]);
}
