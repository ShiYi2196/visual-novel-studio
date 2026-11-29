import { useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment, type BlueprintFragment } from '../core/blueprint-clipboard';
import { blueprintVariableMappingGroups, reviewBlueprintFragmentPaste, type BlueprintPasteApproval } from '../core/blueprint-clipboard-mapping';
import type { BlueprintGraph, Project } from '../core/model';
import { BlueprintVariableMappingFields } from './BlueprintVariableMappingFields';
import { useStableCallbacks } from './useStableCallbacks';
import './blueprint-clipboard.css';

type Point = { x: number; y: number };
type ClipboardDialog = { kind: 'copy'; text: string } | { kind: 'paste'; position: Point } | { kind: 'review'; position: Point; fragment: BlueprintFragment };
const keepReferences: ReadonlyMap<string, string> = new Map();
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '蓝图片段无效，未修改蓝图。';
const controls = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), button, summary, [role="textbox"], [role="menu"], [role="dialog"], dialog';

export function isBlueprintCanvasTarget(root: HTMLElement | null, target: EventTarget | null) {
  return target instanceof Element && !!root?.contains(target) && !root.contains(target.closest(controls));
}

function fragmentSummary(fragment: BlueprintFragment) {
  return `${fragment.nodes.length} 个节点、${fragment.links.length} 条内部连线`;
}

function boundaryNotice(fragment: BlueprintFragment) {
  return [fragment.omittedEntry && '不含“事件开始”', fragment.boundaryLinks && `${fragment.boundaryLinks} 条外部连线需自行连接`].filter(Boolean).join('，');
}

function ClipboardDialogView({ value, project, graph, close, restoreFocus, submit }: {
  value: ClipboardDialog; project: Project; graph?: BlueprintGraph; close(): void; restoreFocus(): void; submit(text: string, approval?: BlueprintPasteApproval): string | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(''), [error, setError] = useState<string>();
  const [choices, setChoices] = useState(keepReferences);
  const fragment = value.kind === 'review' ? value.fragment : undefined;
  const groups = useMemo(() => fragment && graph ? blueprintVariableMappingGroups(project, graph, fragment) : [], [project, graph, fragment]);
  const preview = useMemo(() => {
    if (!fragment || !graph) return;
    try { return { review: reviewBlueprintFragmentPaste(project, graph, fragment, choices, groups) }; }
    catch (error) { return { issue: errorMessage(error) }; }
  }, [project, graph, fragment, choices, groups]);
  const review = preview?.review, conflicts = new Set(review?.conflicts);
  const conflictTitle = fragment?.version === 7 ? '不兼容的步骤、弹窗或组件引用' : fragment?.version === 6 ? '不兼容的组件或预设引用' : '不兼容的组件引用';
  const warnings = review?.warnings.filter(warning => !conflicts.has(warning)) ?? [];
  const choose = (key: string, target: string) => {
    setError(undefined);
    setChoices(previous => { const next = new Map(previous); if (target) next.set(key, target); else next.delete(key); return next; });
  };
  const title = value.kind === 'review' ? '核对蓝图片段' : value.kind === 'copy' ? '复制分享文本' : '从文本粘贴蓝图片段';
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (value.kind === 'copy') field.current?.select();
    return () => { element.close(); restoreFocus(); };
  }, []);
  return createPortal(<dialog ref={dialog} className="dialog blueprint-clipboard-dialog" aria-label={title} onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => {
    event.stopPropagation();
    if (['F5', 'F6'].includes(event.key) || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.preventDefault();
  }}>
    <h2>{title}</h2>
    {value.kind === 'review' ? <><p>{fragmentSummary(value.fragment)}。{groups.length ? '未替换的变量保留原引用。' : ''}{value.fragment.version === 7 ? `随片段核对 ${value.fragment.interaction.clickPlans.length} 个点击步骤预设、${value.fragment.animationPresets.length} 个界面动画预设。不会导入页面、动作模块或素材。` : value.fragment.version === 6 && value.fragment.animationPresets.length ? '可随片段导入界面动画预设，不导入素材或页面。' : groups.length ? '' : '不会导入外部资源。'}</p>
      {!!conflicts.size && <section className="blueprint-review-warnings" aria-label={conflictTitle}>
        <h3>{conflictTitle}</h3><p role="alert">不能粘贴。请先调整目标声明，或在来源中重新选择节点。</p>
        <ul>{Array.from(conflicts, conflict => <li key={conflict}>{conflict}</li>)}</ul>
      </section>}
      <BlueprintVariableMappingFields groups={groups} choices={choices} onChoose={choose} />
      {!!warnings.length && <section className="blueprint-review-warnings" aria-label="待核对事项"><h3>待核对事项</h3><ul>{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></section>}
      {boundaryNotice(value.fragment) && <p>{boundaryNotice(value.fragment)}。</p>}</>
      : <><p>{value.kind === 'copy' ? '未能写入系统剪贴板。分享文本已选中，可以手动复制。' : '未能读取系统剪贴板。请在这里粘贴收到的完整分享文本。'}</p>
        <textarea ref={field} autoFocus aria-label="蓝图分享文本" spellCheck={false} readOnly={value.kind === 'copy'} value={value.kind === 'copy' ? value.text : text} onChange={event => { setText(event.target.value); setError(undefined); }} /></>}
    {(preview?.issue || error) && <p role="alert">{preview?.issue || error}</p>}
    <footer>{choices.size > 0 && <button type="button" className="text-button blueprint-mapping-reset" onClick={() => { setChoices(keepReferences); setError(undefined); }}>清除映射</button>}
      <button type="button" className="small-button" autoFocus={value.kind === 'review'} onClick={close}>{value.kind === 'copy' ? '关闭' : '取消'}</button>
      {value.kind !== 'copy' && <button type="button" className="primary" disabled={value.kind === 'paste' ? !text.trim() : !review || !!conflicts.size}
        onClick={() => setError(submit(text, review ? { choices, reviewKey: review.reviewKey } : undefined))}>{conflicts.size ? '无法粘贴' : choices.size ? '应用映射并粘贴' : review?.needsReview ? '仍然粘贴' : '粘贴'}</button>}</footer>
  </dialog>, document.body);
}

export function useBlueprintClipboard({ project, graph, canvas, selection, toFlowPosition, insert, notify }: {
  project: Project; graph?: BlueprintGraph; canvas: RefObject<HTMLDivElement | null>; selection(): string[];
  toFlowPosition(point: Point): Point; insert(fragment: BlueprintFragment, position: Point, approval: BlueprintPasteApproval): string | undefined; notify(message: string): void;
}) {
  const [dialog, setDialog] = useState<ClipboardDialog>();
  const request = useRef(0), pointer = useRef<Point>(undefined), lastPaste = useRef<{ at: Point; count: number }>(undefined);
  useLayoutEffect(() => {
    setDialog(undefined); pointer.current = undefined; lastPaste.current = undefined;
    return () => { request.current++; };
  }, [project.id, graph?.id, graph?.uiInstanceId]);
  const focus = () => canvas.current?.focus({ preventScroll: true });
  const close = () => { request.current++; setDialog(undefined); focus(); };
  const destination = () => {
    const bounds = canvas.current!.getBoundingClientRect();
    return toFlowPosition(pointer.current ?? { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
  };
  const copied = (fragment: BlueprintFragment) => notify(`已复制${fragmentSummary(fragment)}，可以粘贴到聊天中。${boundaryNotice(fragment)}`);
  const apply = (fragment: BlueprintFragment, at: Point, approval: BlueprintPasteApproval) => {
    const previous = lastPaste.current;
    const count = previous && Math.abs(previous.at.x - at.x) < 1 && Math.abs(previous.at.y - at.y) < 1 ? previous.count + 1 : 0;
    const problem = insert(fragment, { x: at.x + count * 28, y: at.y + count * 28 }, approval);
    if (problem) { notify(problem); return problem; }
    lastPaste.current = { at, count };
    close();
    notify(`已粘贴${fragmentSummary(fragment)}，可一次撤销。${boundaryNotice(fragment)}`);
  };
  const { receive } = useStableCallbacks({ receive: (text: string, position: Point, reviewVariables = false): string | undefined => {
    if (!graph) return;
    try {
      const fragment = parseBlueprintFragment(text), review = reviewBlueprintFragmentPaste(project, graph, fragment, keepReferences);
      if (review.needsReview || reviewVariables && review.groups.length) setDialog({ kind: 'review', position, fragment });
      else return apply(fragment, position, { choices: keepReferences, reviewKey: review.reviewKey });
    } catch (error) { const message = errorMessage(error); notify(message); return message; }
  } });
  const copy = async (ids = selection()) => {
    if (!graph) return;
    const serial = ++request.current;
    try {
      const fragment = captureBlueprintFragment(project, graph, ids), text = serializeBlueprintFragment(fragment);
      try { await navigator.clipboard.writeText(text); }
      catch { if (request.current === serial) setDialog({ kind: 'copy', text }); return; }
      if (request.current === serial) { focus(); copied(fragment); }
    } catch (error) { notify(errorMessage(error)); }
  };
  const paste = async (position = destination()) => {
    const serial = ++request.current;
    let text: string;
    try { text = await navigator.clipboard.readText(); }
    catch { if (request.current === serial) setDialog({ kind: 'paste', position }); return; }
    if (request.current === serial) receive(text, position, true);
  };
  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!graph || event.defaultPrevented || !isBlueprintCanvasTarget(canvas.current, event.target) || window.getSelection()?.toString()) return;
    const ids = selection();
    if (!ids.length) return;
    try {
      const fragment = captureBlueprintFragment(project, graph, ids);
      event.clipboardData.setData('text/plain', serializeBlueprintFragment(fragment));
      event.preventDefault(); event.stopPropagation(); request.current++; copied(fragment);
    } catch (error) { notify(errorMessage(error)); }
  };
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!graph || event.defaultPrevented || !isBlueprintCanvasTarget(canvas.current, event.target)) return;
    event.preventDefault(); event.stopPropagation(); request.current++;
    receive(event.clipboardData.getData('text/plain'), destination());
  };
  const onPointerDownCapture = (event: PointerEvent<HTMLDivElement>) => {
    if (isBlueprintCanvasTarget(canvas.current, event.target)) focus();
    pointer.current = { x: event.clientX, y: event.clientY };
  };
  const dialogView = dialog && <ClipboardDialogView key={dialog.kind} value={dialog} project={project} graph={graph} close={close} restoreFocus={focus} submit={(text, approval) => {
    if (dialog.kind === 'paste') return receive(text, dialog.position, true);
    if (dialog.kind === 'review' && approval && graph) return apply(dialog.fragment, dialog.position, approval);
  }} />;
  return { copy, paste, dialogView, canvasEvents: { onCopy, onPaste, onPointerDownCapture,
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => { pointer.current = { x: event.clientX, y: event.clientY }; },
    onPointerLeave: () => { pointer.current = undefined; },
  } };
}
