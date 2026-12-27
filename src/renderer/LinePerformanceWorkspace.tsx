import { lazy, Suspense, useContext } from 'react';
import { X } from 'lucide-react';
import type { Project } from '../core/model';
import type { Commit } from './editor';
import type { AssetUrl } from './StageEditor';
import { IconButton } from './components';
import { WorkbenchDialog } from './WorkbenchDialog';
import { LinePerformanceContext } from './LinePerformanceContext';
import './line-performance-editor.css';

const SheetPreview = lazy(() => import('./StoryPreview').then(module => ({ default: module.TextPreview })));

export function LinePerformanceWorkspace({ project, nodeId, lineId, sheetId, commit, assetUrl, onClose }: {
  project: Project; nodeId: string; lineId: string; sheetId: string; commit: Commit; assetUrl: AssetUrl; onClose: () => void;
}) {
  const parent = useContext(LinePerformanceContext)?.selection;
  const routeChoices = parent?.nodeId === nodeId ? parent.routeChoices : undefined;
  return <WorkbenchDialog label="本句演出工作区" onCancel={onClose}>
    <div className="dialog line-sheet-dialog">
      <header><strong>本句演出</strong><IconButton title="关闭本句演出" onClick={onClose}><X size={15}/></IconButton></header>
      <Suspense fallback={<p role="status">正在打开本句演出…</p>}>
        <SheetPreview project={project} assetUrl={assetUrl} selection={{ nodeId, lineId, routeChoices }} source="" sourceMap={[]} commit={commit} openLineSheet={sheetId}/>
      </Suspense>
    </div>
  </WorkbenchDialog>;
}
