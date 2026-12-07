import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, List, PencilLine } from 'lucide-react';
import { isDraft, original } from 'immer';
import { makeId, type Project, type StoryLine, type StoryNode } from '../core/model';
import { createPassageTextDraft, editPassageText, passageTextRowAt, passageTextWithSpeaker, type PassageTextDraft, type PassageTextSelection } from '../core/story-passage-text';
import { relocatePassageTextSelection, type PassageTextRange } from '../core/story-passage-selection';
import type { Commit } from './editor';
import './story-passage-text.css';

type PassageNode = Extract<StoryNode, { kind: 'passage' }>;
type PassageSession = { projectId: string; nodeId: string; characters: Project['characters']; lines: readonly StoryLine[]; draft: PassageTextDraft };
type PendingSelection = PassageTextSelection & { source: string };
const passageMoveData = 'application/x-vns-story-passage-move';

export function StoryPassageText({ project, node, commit, selected, selectedLineId, onSelect, onOpenDetails }: {
  project: Project;
  node: PassageNode;
  commit: Commit;
  selected: boolean;
  selectedLineId?: string;
  onSelect: (lineId?: string) => void;
  onOpenDetails?: () => void;
}) {
  const [draft, setDraft] = useState<PassageTextDraft>();
  const [editing, setEditing] = useState(false);
  const [currentRow, setCurrentRow] = useState(0);
  const [compositionText, setCompositionText] = useState<string>();
  const [rejected, setRejected] = useState(false);
  const editorId = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const active = useRef<PassageSession>(undefined);
  const pendingSelection = useRef<PendingSelection>(undefined);
  const selectionRestore = useRef<{ draft: PassageTextDraft; selection: PassageTextRange }>(undefined);
  const composition = useRef<PendingSelection & PassageTextRange & { draft: PassageTextDraft }>(undefined);
  const clipboardCaret = useRef<number>(undefined);
  const lastSelected = useRef<{ lineId?: string }>(undefined);
  const endAfterComposition = useRef(false);
  const label = `编辑段落台词 ${node.id}`;
  const visibleCount = useMemo(() => node.lines.reduce((count, line) => count + Number(!line.silent), 0), [node.lines]);
  const hiddenCount = node.lines.length - visibleCount;
  const source = useMemo(() => {
    const current = active.current;
    return current && current.projectId === project.id && current.nodeId === node.id && current.lines === node.lines && current.characters === project.characters
      ? current.draft : createPassageTextDraft(project, node.lines);
  }, [project.id, project.characters, node.id, node.lines]);
  const speakerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const character of project.characters) counts.set(character.name, (counts.get(character.name) ?? 0) + 1);
    return counts;
  }, [project.characters]);

  useLayoutEffect(() => {
    const current = active.current;
    if (!current) return;
    if (current.projectId !== project.id || current.nodeId !== node.id) {
      active.current = undefined;
      pendingSelection.current = undefined;
      selectionRestore.current = undefined;
      composition.current = undefined;
      setDraft(undefined);
      setCompositionText(undefined);
      setEditing(false);
      return;
    }
    if (current.lines !== node.lines || current.characters !== project.characters) {
      const next = source;
      const input = textarea.current;
      if (!composition.current && input?.value === current.draft.text) {
        const caret = clipboardCaret.current, restore = selectionRestore.current;
        const selection: PassageTextRange = caret !== undefined ? { start: caret, end: caret, direction: 'none' }
          : restore?.draft === current.draft ? restore.selection
          : { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
        selectionRestore.current = { draft: next, selection: relocatePassageTextSelection(current.draft, next, selection) };
      }
      active.current = { ...current, lines: node.lines, characters: project.characters, draft: next };
      if (!composition.current) { setDraft(next); setRejected(false); }
    }
  }, [project.id, project.characters, node.id, node.lines, source]);

  useLayoutEffect(() => {
    lastSelected.current = selected ? { lineId: selectedLineId } : undefined;
  }, [selected, selectedLineId]);

  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input) return;
    const capture = (event: InputEvent) => {
      if (composition.current || event.isComposing) return;
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        input.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', ctrlKey: true, shiftKey: event.inputType === 'historyRedo' }));
        return;
      }
      pendingSelection.current = { source: input.value, start: input.selectionStart, end: input.selectionEnd, inputType: event.inputType };
    };
    input.addEventListener('beforeinput', capture);
    return () => input.removeEventListener('beforeinput', capture);
  }, []);

  const begin = () => {
    setEditing(true);
    endAfterComposition.current = false;
    if (active.current) return;
    active.current = { projectId: project.id, nodeId: node.id, lines: node.lines, characters: project.characters, draft: source };
    pendingSelection.current = undefined;
    selectionRestore.current = undefined;
    setRejected(false);
    setDraft(source);
  };
  const finish = (returnFocus = false) => {
    if (composition.current) return;
    pendingSelection.current = undefined;
    setCompositionText(undefined);
    setEditing(false);
    if (returnFocus) editButton.current?.focus({ preventScroll: true });
  };
  const selectAt = (input: HTMLTextAreaElement) => {
    const current = active.current;
    if (!current || composition.current || selectionRestore.current || current.draft.text !== input.value) return;
    const index = passageTextRowAt(current.draft.rows, input.selectionStart);
    const id = current.draft.rows[index]?.lineId;
    setCurrentRow(index);
    if (lastSelected.current?.lineId !== id || !lastSelected.current) {
      lastSelected.current = { lineId: id };
      if (!selected || id !== undefined && id !== selectedLineId) onSelect(id);
    }
  };
  const focusSelectedText = () => {
    const input = textarea.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const rows = (active.current?.draft ?? source).rows;
    const row = rows.find(item => item.lineId === selectedLineId) ?? rows[0];
    input.setSelectionRange(row.end, row.end);
    selectAt(input);
  };
  const write = (source: string, selection?: PendingSelection) => {
    const current = active.current;
    if (!current) return false;
    const next = editPassageText(current, current.lines, current.draft, source, selection?.source === current.draft.text ? selection : undefined);
    if (next.draft === current.draft) {
      setDraft(current.draft);
      return true;
    }
    let lines = next.lines;
    if (next.lines !== current.lines) {
      let applied = false;
      const position = project.nodes.findIndex(item => item.id === current.nodeId);
      const accepted = commit(label, working => {
        const candidate = working.nodes[position];
        const target = candidate?.id === current.nodeId ? candidate : working.nodes.find(item => item.id === current.nodeId);
        if (target?.kind !== 'passage' || working.id !== current.projectId || (isDraft(target) ? original(target)?.lines : target.lines) !== current.lines) return;
        target.lines = [...next.lines];
        applied = true;
      }, next.structural ? { separate: true } : undefined);
      if (accepted === false || !applied) {
        setRejected(true);
        setDraft(current.draft);
        return false;
      }
      if (accepted) {
        const target = accepted.nodes.find((item): item is PassageNode => item.id === current.nodeId && item.kind === 'passage');
        if (target) lines = target.lines;
      }
    }
    active.current = { ...current, draft: next.draft, lines };
    setRejected(false);
    setDraft(next.draft);
    return true;
  };
  useLayoutEffect(() => {
    const input = textarea.current, offset = clipboardCaret.current;
    clipboardCaret.current = undefined;
    const restore = selectionRestore.current;
    if (input && draft && restore && restore.draft === draft && input.value === draft.text && !composition.current) {
      selectionRestore.current = undefined;
      input.setSelectionRange(restore.selection.start, restore.selection.end, restore.selection.direction);
      selectAt(input);
    } else if (input && offset !== undefined) { input.setSelectionRange(offset, offset); selectAt(input); }
  });
  const finishComposition = (input: HTMLTextAreaElement) => {
    const selection = composition.current, current = active.current;
    composition.current = undefined;
    pendingSelection.current = undefined;
    setCompositionText(undefined);
    if (!selection) return;
    if (current?.draft === selection.draft && current.draft.text === selection.source) {
      write(input.value, selection);
      selectAt(input);
    } else {
      if (current) selectionRestore.current = { draft: current.draft, selection: relocatePassageTextSelection(selection.draft, current.draft, selection) };
      setDraft(current?.draft);
      setRejected(true);
    }
    if (endAfterComposition.current) setEditing(false);
  };
  const interruptedComposition = useRef(false);
  const finishInterrupted = useRef(finishComposition);
  finishInterrupted.current = finishComposition;
  useLayoutEffect(() => {
    const input = textarea.current, view = input?.ownerDocument.defaultView;
    if (!input || !view) return;
    const blur = () => { interruptedComposition.current = !!composition.current; };
    const focus = () => {
      if (interruptedComposition.current && composition.current) finishInterrupted.current(input);
      interruptedComposition.current = false;
    };
    view.addEventListener('blur', blur);
    view.addEventListener('focus', focus);
    return () => { view.removeEventListener('blur', blur); view.removeEventListener('focus', focus); };
  }, []);
  const editKeys = (event: KeyboardEvent<HTMLElement>) => {
    if (composition.current || event.nativeEvent.isComposing || event.keyCode === 229) { event.stopPropagation(); return; }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish(true);
      return;
    }
    const shared = ((event.ctrlKey || event.metaKey) && !event.altKey && ['s', 'z', 'y'].includes(event.key.toLowerCase())) || ['F5', 'F6'].includes(event.key);
    if (!shared) event.stopPropagation();
  };

  const currentLine = node.lines.find(line => line.id === draft?.rows[currentRow]?.lineId);
  const currentNotice = draft?.notices.find(notice => notice.row === currentRow) ?? draft?.notices[0];
  const missingSpeaker = currentLine?.speakerId && !project.characters.some(character => character.id === currentLine.speakerId);
  const summary = [visibleCount ? editing ? `第 ${currentRow + 1} 句 · 共 ${visibleCount} 句` : `${visibleCount} 句` : '无台词', hiddenCount ? `${hiddenCount} 段独立演出` : ''].filter(Boolean).join(' · ');
  return <div className={`story-passage-text nodrag nopan nokey${editing ? ' is-editing' : ''}`} onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}
    onBlur={event => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      if (composition.current) endAfterComposition.current = true;
      else setEditing(false);
    }}>
    <div className="story-passage-toolbar">
      <span>{summary}</span>
      {editing && !!project.characters.length && <select aria-label="当前行发言人" title="当前行发言人" value={currentLine?.speakerId ?? ''} onKeyDown={editKeys} onChange={event => {
        const current = active.current;
        const row = current?.draft.rows[currentRow];
        if (!current || !row || composition.current) return;
        const next = passageTextWithSpeaker(project, current.draft, currentRow, event.target.value || undefined);
        write(next, { source: current.draft.text, start: row.start, end: row.end });
      }}>
        <option value="">旁白</option>
        {missingSpeaker && <option value={currentLine.speakerId}>未找到角色</option>}
        {project.characters.map(character => <option key={character.id} value={character.id}>{character.name}{(speakerCounts.get(character.name) ?? 0) > 1 && `【${character.id}】`}</option>)}
      </select>}
      {onOpenDetails && <button type="button" className="story-passage-tool" aria-label="打开段落详情" title="打开段落详情" onKeyDown={editing ? editKeys : undefined} onClick={onOpenDetails}><List size={14} /></button>}
      <button type="button" className="story-passage-tool" ref={editButton} aria-label={editing ? '结束编辑段落台词' : '编辑段落台词'} title={editing ? '结束编辑段落台词（Esc）' : '编辑段落台词'} aria-controls={editorId} onKeyDown={editing ? editKeys : undefined}
        onClick={() => editing ? finish(true) : focusSelectedText()}>{editing ? <Check size={14} /> : <PencilLine size={14} />}</button>
    </div>
      <textarea ref={textarea} id={editorId} className="story-passage-input nowheel nokey" aria-label="段落台词" aria-describedby={currentNotice || rejected ? `${editorId}-notice` : undefined}
        data-active-line-id={selectedLineId}
        data-project-history="true" spellCheck={false} rows={5} value={compositionText ?? draft?.text ?? source.text} placeholder="旁白：故事从这里开始。"
        title={'每行一句，格式为“发言人：台词”。句中换行使用 \\n，反斜杠使用 \\\\。'}
        onFocus={event => {
          if (interruptedComposition.current && composition.current) finishComposition(event.currentTarget);
          interruptedComposition.current = false;
          begin();
        }} onBlur={event => {
          const input = event.currentTarget, interrupted = composition.current;
          interruptedComposition.current = !!interrupted;
          if (interrupted) queueMicrotask(() => {
            if (textarea.current === input && input.isConnected && input.ownerDocument.activeElement !== input && composition.current === interrupted) {
              finishInterrupted.current(input);
              interruptedComposition.current = false;
            }
          });
        }} onKeyDown={editKeys} onKeyUp={event => selectAt(event.currentTarget)} onSelect={event => selectAt(event.currentTarget)} onClick={event => selectAt(event.currentTarget)}
        onCut={event => {
          const input = event.currentTarget, { selectionStart: start, selectionEnd: end, value: source } = input;
          if (composition.current || start === end) return;
          const moveToken = makeId('move');
          event.clipboardData.setData('text/plain', source.slice(start, end));
          event.clipboardData.setData(passageMoveData, moveToken);
          event.preventDefault();
          clipboardCaret.current = start;
          if (!write(source.slice(0, start) + source.slice(end), { start, end, source, inputType: 'deleteByCut', moveToken })) clipboardCaret.current = undefined;
        }} onPaste={event => {
          const moveToken = event.clipboardData.getData(passageMoveData);
          if (composition.current || !moveToken || active.current?.draft.cut?.token !== moveToken) return;
          const { selectionStart: start, selectionEnd: end, value: source } = event.currentTarget;
          const inserted = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
          event.preventDefault();
          clipboardCaret.current = start + inserted.length;
          if (!write(source.slice(0, start) + inserted + source.slice(end), { start, end, source, inputType: 'insertFromPaste', moveToken })) clipboardCaret.current = undefined;
        }}
        onCompositionStart={event => {
          const input = event.currentTarget, current = active.current;
          if (!current) return;
          interruptedComposition.current = false;
          composition.current = { draft: current.draft, source: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection };
          pendingSelection.current = undefined;
          setCompositionText(input.value);
        }} onCompositionEnd={event => {
          interruptedComposition.current = false;
          finishComposition(event.currentTarget);
        }} onChange={event => {
          const input = event.currentTarget;
          if (composition.current || (event.nativeEvent as InputEvent).isComposing) { setCompositionText(input.value); return; }
          if (selectionRestore.current) return;
          const selection = pendingSelection.current;
          pendingSelection.current = undefined;
          write(input.value, selection);
          selectAt(input);
        }} />
      {(currentNotice || rejected) && <p id={`${editorId}-notice`} className="story-passage-notice" role="status">{rejected ? '修改未写入工程。'
        : `第 ${currentNotice!.row + 1} 行「${currentNotice!.speaker}」${currentNotice!.reason === 'ambiguous' ? '对应多名角色' : '无对应角色'}，原文已保留为旁白。`}</p>}
  </div>;
}
