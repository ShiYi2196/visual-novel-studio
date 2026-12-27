import type { Project } from './model';
import { textAssistance, type TextAssistance, type TextCompletion } from './text-completion';
import { applyTextDocumentEdit, textDocument } from './text-document';
import type { TextCommandContext } from './text-preset-completion';

export interface TextParameterDraft {
  source: string;
  lineStart: number;
  lineEnd: number;
  virtualSource: string;
  assistance: TextAssistance;
  value: string;
}

export function beginTextParameterDraft(project: Project, source: string, caret: number, assistance: TextAssistance, item: TextCompletion, referenceLine?: string, context?: TextCommandContext): TextParameterDraft | undefined {
  if (item.problem || !/^parameter:|^name:/.test(item.id)) return;
  const lineStart = caret > 0 ? source.lastIndexOf('\n', caret - 1) + 1 : 0;
  const nextBreak = source.indexOf('\n', caret), lineEnd = nextBreak < 0 ? source.length : nextBreak;
  const line = source.slice(lineStart, lineEnd);
  const document = textDocument(referenceLine ?? line, [], { project });
  if (document.text !== line) return;
  const start = (item.replaceStart ?? assistance.start) - lineStart, end = (item.replaceEnd ?? assistance.end) - lineStart;
  if (start < 0 || end > line.length || /[\r\n]/.test(item.insertText)) return;
  const edited = applyTextDocumentEdit(document, { start, end, text: item.insertText });
  if (edited.revealFolds) return;
  const offset = edited.sourceOffset(start + (item.caretOffset ?? item.insertText.length));
  const virtualSource = source.slice(0, lineStart) + edited.source + source.slice(lineEnd);
  const next = textAssistance(project, virtualSource, lineStart + offset, true, undefined, context);
  if (!next?.signature) return;
  return { source, lineStart, lineEnd, virtualSource, assistance: next, value: virtualSource.slice(next.start, next.end) };
}

export function confirmTextParameterDraft(draft: TextParameterDraft, source: string, item: TextCompletion): TextCompletion | undefined {
  if (source !== draft.source || item.problem) return;
  const start = item.replaceStart ?? draft.assistance.start, end = item.replaceEnd ?? draft.assistance.end;
  const nextBreak = draft.virtualSource.indexOf('\n', draft.lineStart), lineEnd = nextBreak < 0 ? draft.virtualSource.length : nextBreak;
  if (start < draft.lineStart || end > lineEnd || /[\r\n]/.test(item.insertText)) return;
  return { ...item, replaceStart: draft.lineStart, replaceEnd: draft.lineEnd,
    insertText: draft.virtualSource.slice(draft.lineStart, start) + item.insertText + draft.virtualSource.slice(end, lineEnd),
    caretOffset: start - draft.lineStart + (item.caretOffset ?? item.insertText.length),
  };
}
