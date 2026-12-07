import { createContext, useContext } from 'react';
import { ExternalLink } from 'lucide-react';
import { uiPage } from '../core/ui-pages';
import type { Project } from '../core/model';

export const UiPageNavigation = createContext<((projectId: string, pageId: string) => void) | undefined>(undefined);

export function UiPageBlueprintLink({ project, pageId }: { project: Project; pageId: string }) {
  const open = useContext(UiPageNavigation);
  if (!open || !uiPage(project, pageId)) return null;
  return <button type="button" className="text-button ui-page-blueprint-link" onClick={() => open(project.id, pageId)}><ExternalLink size={12} aria-hidden="true" />编辑界面蓝图</button>;
}
