import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import { chapterPresentation } from '../core/chapter';
import type { CustomUiPage, Project, UiButtonState, UiComponent } from '../core/model';
import { expandPreviewActions, previewActionContext } from '../core/preview-actions';
import { isStandaloneNode, standaloneChapter } from '../core/standalone-performance';
import { uiStateNames } from '../core/ui';
import { uiPreviewStorySample } from '../core/ui-preview-game-data';
import { uiConfirmationSamples, uiOverlayReferencePages, type UiOverlayReferencePage } from './UiOverlayReference';
import { UiToolbarPopover } from './UiToolbarPopover';

interface PreviewOptions {
  project: Project;
  page: UiComponent['page'];
  customPage?: CustomUiPage;
  persistent: boolean;
  initialSaveMode?: 'save' | 'load';
}

function useChapterPreview(project: Project, page: UiComponent['page']) {
  const [chapterId, setChapterId] = useState('');
  const [replay, setReplay] = useState(0);
  const [playing, setPlaying] = useState(false);
  const finish = useCallback(() => setPlaying(false), []);
  const nodes = useMemo(() => page !== 'chapterTitle' ? [] : project.nodes.flatMap(node => {
    const action = standaloneChapter(node) ?? (isStandaloneNode(node)
      ? expandPreviewActions(project, node.lines[0].actions, previewActionContext(project)).find(action => action.kind === 'chapter')
      : undefined);
    return action?.kind === 'chapter' ? [{ ...action, id: node.id }] : [];
  }), [page, project]);
  const current = nodes.find(node => node.id === chapterId) ?? nodes[0];
  useEffect(() => setPlaying(false), [page, chapterId, project.ui.activeInstanceId]);
  const play = () => {
    setReplay(previous => previous + 1);
    setPlaying(true);
  };
  return { nodes, current, select: setChapterId, presentation: chapterPresentation(project, current), playing, replay, play, finish };
}

export function useUiDesignerPreview({ project, page, customPage, persistent, initialSaveMode }: PreviewOptions) {
  const [state, setState] = useState<UiButtonState>('idle');
  const [saveMode, setSaveMode] = useState<'save' | 'load'>(initialSaveMode ?? 'save');
  const [saveFilled, setSaveFilled] = useState(false);
  const [reference, setReference] = useState<UiOverlayReferencePage>(persistent ? 'transparent' : 'say');
  const [sample, setSample] = useState<keyof typeof uiConfirmationSamples>('short');
  const overlay = persistent || page === 'messageBox' || page === 'custom' && customPage?.opening?.presentation === 'overlay';
  const confirmation = overlay && !persistent ? uiConfirmationSamples[sample].text : undefined;
  const chapter = useChapterPreview(project, page);
  const { speaker, dialogue } = useMemo(() => uiPreviewStorySample(project), [project.nodes, project.characters]);
  const bindings = useMemo(() => ({
    speaker, dialogue, confirmation,
    chapterTitle: chapter.current?.title,
    chapterSubtitle: chapter.current?.subtitle,
    chapterTitleImageId: chapter.current?.titleImageId,
  }), [speaker, dialogue, confirmation, chapter.current]);
  return {
    page, state, setState, saveMode, setSaveMode, saveFilled, setSaveFilled, chapter, bindings,
    overlay, persistent, reference, setReference, sample, setSample,
  };
}

export type UiDesignerPreview = ReturnType<typeof useUiDesignerPreview>;

export function UiDesignerPreviewTools({ preview, clearSelection }: { preview: UiDesignerPreview; clearSelection: () => void }) {
  const { page, state, setState, saveMode, setSaveMode, saveFilled, setSaveFilled, chapter } = preview;
  return <UiToolbarPopover label="画布预览" title="画布预览：按钮状态与示例内容（不会保存到游戏）" icon={<Eye size={16} />}>
    <p>只影响设计画布，不修改游戏数据。</p>
    <label><span>按钮状态</span>
      <select aria-label="按钮预览状态" value={state} onChange={event => setState(event.target.value as UiButtonState)}>
        {Object.entries(uiStateNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
    {page === 'save' && <>
      <label><span>预览页面</span>
        <select aria-label="存读档预览页面" value={saveMode} onChange={event => {
          setSaveMode(event.target.value as 'save' | 'load');
          clearSelection();
        }}><option value="save">存档</option><option value="load">读档</option></select>
      </label>
      <label><span>预览内容</span>
        <select aria-label="存档预览内容" value={saveFilled ? 'filled' : 'empty'} onChange={event => setSaveFilled(event.target.value === 'filled')}>
          <option value="empty">空存档</option><option value="filled">示例存档</option>
        </select>
      </label>
    </>}
    {page === 'chapterTitle' && <>
      <label><span>预览章节</span>
        <select aria-label="预览章节" value={chapter.current?.id ?? ''} onChange={event => chapter.select(event.target.value)}>
          {chapter.nodes.length ? chapter.nodes.map(node => <option key={node.id} value={node.id}>{node.title}</option>) : <option value="">示例章节</option>}
        </select>
      </label>
      <button className="small-button" onClick={chapter.play}>播放进场</button>
    </>}
  </UiToolbarPopover>;
}

export function UiDesignerOverlayControls({ preview }: { preview: UiDesignerPreview }) {
  const { persistent, reference, setReference, sample, setSample } = preview;
  return <div className="ui-overlay-reference-controls" role="group" aria-label={persistent ? '常驻画布叠层预览' : '弹窗叠层预览'}>
    <label><span>底层参考画面</span>
      <select aria-label="底层参考画面" value={reference} onChange={event => setReference(event.target.value as UiOverlayReferencePage)}>
        {Object.entries(uiOverlayReferencePages).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </label>
    {!persistent && <label><span>样例文案</span>
      <select aria-label="样例文案" value={sample} onChange={event => setSample(event.target.value as keyof typeof uiConfirmationSamples)}>
        {Object.entries(uiConfirmationSamples).map(([value, item]) => <option key={value} value={value}>{item.name}</option>)}
      </select>
    </label>}
    <small>仅供预览，不保存到作品</small>
  </div>;
}
