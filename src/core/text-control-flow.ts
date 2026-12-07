export type TextControlEvent =
  | { kind: 'begin'; block: number; mode: 'if' | 'switch'; syntax: 'chinese' | 'code'; expression: string }
  | { kind: 'branch'; block: number; expression?: string; value?: string }
  | { kind: 'tail'; block: number }
  | { kind: 'end'; block: number }
  | { kind: 'break'; block: number };
export interface TextControlRow { text: string; sourceLine: number; sourceOffset?: number; control?: TextControlEvent }
export interface TextControlProblem { sourceLine: number; message: string }

export function expandTextControlFlow(source: string): { rows: TextControlRow[]; problems: TextControlProblem[]; used: boolean } {
  const rows: TextControlRow[] = [], problems: TextControlProblem[] = [];
  let offset = 0, line = 1, serial = 0, depth = 0, used = false;
  const advance = (end: number) => { while (offset < end) { if (source[offset] === '\n') line++; offset++; } };
  const space = () => { while (offset < source.length && /\s/.test(source[offset])) advance(offset + 1); };
  const rest = () => source.slice(offset, source.indexOf('\n', offset) < 0 ? source.length : source.indexOf('\n', offset));
  const event = (control: TextControlEvent, sourceLine = line) => rows.push({ text: '', sourceLine, control });
  const fail = (message: string, sourceLine = line) => { problems.push({ message, sourceLine }); };
  const keyword = (pattern: RegExp) => source.slice(offset).match(pattern);
  const plain = (inside: boolean) => {
    const start = offset, sourceLine = line;
    let quote = '', escaped = false, braces = 0;
    while (offset < source.length && source[offset] !== '\n') {
      const character = source[offset];
      if (quote) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === quote) quote = '';
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '{') braces++;
      else if (character === '}') { if (inside && braces === 0) break; braces--; }
      advance(offset + 1);
    }
    const text = source.slice(start, offset);
    if (inside && /^\s*#/.test(text)) fail('章节、小章节和段落标题请放在分支块外；块内可写台词、指令或继续嵌套分支。', sourceLine);
    rows.push({ text: inside && /^\s*[@／/]/.test(text) ? text.replace(/;\s*$/, '') : text, sourceLine, sourceOffset: start });
  };
  const readParentheses = () => {
    space();
    if (source[offset] !== '(' && source[offset] !== '（') { fail('条件需要写在括号中，例如 if (好感度 >= 50)。'); return ''; }
    const closing = source[offset] === '(' ? ')' : '）';
    advance(offset + 1);
    const start = offset;
    let level = 1, quote = '', escaped = false;
    while (offset < source.length) {
      const character = source[offset];
      if (quote) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === quote) quote = '';
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '(' || character === '（') level++;
      else if (character === ')' || character === '）') {
        if (--level === 0) { const value = source.slice(start, offset); if (character !== closing) fail('条件括号不匹配。'); advance(offset + 1); return value.trim(); }
      }
      advance(offset + 1);
    }
    fail('条件括号尚未闭合。');
    return source.slice(start, offset).trim();
  };
  const readHeaderValue = (caseValue = false) => {
    const start = offset;
    let quote = '', escaped = false, parentheses = 0, braces = 0;
    const json = source.slice(offset).trimStart().startsWith('{');
    while (offset < source.length && source[offset] !== '\n') {
      const character = source[offset];
      if (quote) {
        if (escaped) escaped = false;
        else if (character === '\\') escaped = true;
        else if (character === quote) quote = '';
      } else if (character === '"' || character === "'") quote = character;
      else if (character === '(' || character === '（') parentheses++;
      else if (character === ')' || character === '）') parentheses--;
      else if (character === '{') { if (!json || braces === 0 && source.slice(start, offset).trim()) break; braces++; }
      else if (character === '}') { if (!braces) break; braces--; }
      else if (caseValue && !parentheses && !braces && /[:：]/.test(character)) break;
      advance(offset + 1);
    }
    return source.slice(start, offset).trim();
  };
  const consumeBranchHead = (yes: boolean) => {
    const match = keyword(yes ? /^[@／/]\s*满足\s*[:：]\s*/ : /^[@／/]\s*不满足\s*[:：]\s*/);
    if (match) advance(offset + match[0].length);
    return !!match;
  };
  const body = (switchBlock?: number, allowTarget = false) => {
    space();
    if (source[offset] === '{') {
      const opened = line; advance(offset + 1);
      sequence(true, switchBlock);
      if (source[offset] === '}') advance(offset + 1); else fail('分支块尚未结束，请添加 }。', opened);
    } else if (keyword(/^if\s*[(（]/i) || keyword(/^[@／/]\s*条件\s*[:：]/)) statement(true, switchBlock);
    else if (/^[@／/]/.test(source.slice(offset))) plain(true);
    else if (allowTarget && rest().trim()) { const sourceLine = line, text = rest().trim(); advance(offset + rest().length); rows.push({ text: '@剧本跳转：' + text, sourceLine }); }
    else { fail('分支后请填写一条 @ 指令，或使用 { … } 包住台词和指令。'); if (offset < source.length && source[offset] !== '}') plain(true); }
  };
  const conditional = (syntax: 'chinese' | 'code', switchBlock?: number) => {
    used = true;
    const sourceLine = line, block = ++serial;
    const head = keyword(syntax === 'code' ? /^if\s*/i : /^[@／/]\s*条件\s*[:：]\s*/)!;
    advance(offset + head[0].length);
    const expression = syntax === 'code' ? readParentheses() : readHeaderValue();
    event({ kind: 'begin', block, mode: 'if', syntax, expression }, sourceLine);
    space();
    if (syntax === 'chinese') consumeBranchHead(true);
    event({ kind: 'branch', block, expression }, sourceLine);
    body(switchBlock, syntax === 'chinese');
    event({ kind: 'tail', block });
    space();
    const other = syntax === 'code' ? keyword(/^else\b\s*/i) : keyword(/^[@／/]\s*不满足\s*[:：]\s*/);
    if (other) {
      const branchLine = line; advance(offset + other[0].length);
      event({ kind: 'branch', block }, branchLine); body(switchBlock, syntax === 'chinese'); event({ kind: 'tail', block });
    }
    event({ kind: 'end', block });
  };
  const selection = (syntax: 'chinese' | 'code') => {
    used = true;
    const sourceLine = line, block = ++serial;
    const head = keyword(syntax === 'code' ? /^(?:@\s*)?switch\s*/i : /^[@／/]\s*(?:分支|匹配|switch)\s*[:：]\s*/i)!;
    advance(offset + head[0].length);
    const expression = syntax === 'code' ? readParentheses() : readHeaderValue();
    event({ kind: 'begin', block, mode: 'switch', syntax, expression }, sourceLine);
    space();
    if (source[offset] !== '{') { fail('Switch 需要用 { … } 包住各个情况。', sourceLine); event({ kind: 'end', block }); return; }
    advance(offset + 1);
    let branches = 0, cases = 0, hasDefault = false, closed = false;
    while (offset < source.length) {
      space(); if (source[offset] === '}') { advance(offset + 1); closed = true; break; }
      const caseHead = keyword(/^(?:case\s+|[@／/]\s*(?:情况|当)\s*[:：]\s*)/i);
      const defaultHead = keyword(/^(?:default\s*[:：]\s*|[@／/]\s*(?:其他|默认)\s*[:：]\s*)/i);
      if (!caseHead && !defaultHead) { fail('Switch 中请使用 case／@情况，或 default／@其他。'); plain(true); if (source[offset] !== '}') space(); continue; }
      if (hasDefault) fail('其他情况只能有一项，并应放在最后。');
      const branchLine = line;
      advance(offset + (caseHead ?? defaultHead)![0].length);
      const value = caseHead ? readHeaderValue(/^case/i.test(caseHead[0])) : undefined;
      if (caseHead && /^case/i.test(caseHead[0])) { if (/[:：]/.test(source[offset] ?? '')) advance(offset + 1); else fail('case 值后需要冒号。', branchLine); }
      if (caseHead && !value) fail('请填写这一情况的匹配值。', branchLine);
      if (caseHead) cases++;
      if (defaultHead) hasDefault = true;
      event({ kind: 'branch', block, ...(value === undefined ? {} : { value }) }, branchLine); branches++;
      space();
      if (source[offset] === '{') body(block);
      else sequence(true, block, true);
      space();
      const stop = keyword(/^break\s*;?\s*(?=\n|}|$)/i);
      if (stop) advance(offset + stop[0].length);
      event({ kind: 'tail', block });
    }
    if (!branches || !cases) fail('Switch 至少需要一个有匹配值的情况。', sourceLine);
    if (!closed) fail('Switch 尚未结束，请添加 }。', sourceLine);
    event({ kind: 'end', block });
  };
  const isStructuredChinese = () => {
    const at = offset, atLine = line;
    const head = keyword(/^[@／/]\s*条件\s*[:：]\s*/);
    if (!head) return false;
    advance(offset + head[0].length); readHeaderValue(); space();
    let result = source[offset] === '{';
    if (consumeBranchHead(true)) {
      result ||= /^[{@／/]/.test(source.slice(offset).trimStart());
      if (!result) { advance(offset + rest().length); space(); if (consumeBranchHead(false)) result = /^[{@／/]/.test(source.slice(offset).trimStart()); }
    }
    offset = at; line = atLine; return result;
  };
  const statement = (inside: boolean, switchBlock?: number) => {
    if (depth++ >= 64) { fail('分支嵌套最多支持 64 层。'); plain(inside); depth--; return; }
    if (keyword(/^if\s*[(（]/i)) conditional('code', switchBlock);
    else if (isStructuredChinese()) conditional('chinese', switchBlock);
    else if (keyword(/^(?:@\s*)?switch\s*[(（]/i)) selection('code');
    else if (keyword(/^[@／/]\s*(?:分支|匹配|switch)\s*[:：]/i)) selection('chinese');
    else if (switchBlock !== undefined && keyword(/^break\s*;?\s*(?=\n|}|$)/i)) {
      event({ kind: 'break', block: switchBlock }); advance(offset + keyword(/^break\s*;?\s*(?=\n|}|$)/i)![0].length);
    } else plain(inside);
    depth--;
  };
  const sequence = (inside: boolean, switchBlock?: number, untilCase = false) => {
    while (offset < source.length) {
      const before = offset;
      while (source[offset] === ' ' || source[offset] === '\t' || source[offset] === '\r') advance(offset + 1);
      if (source[offset] === '\n') { rows.push({ text: '', sourceLine: line }); advance(offset + 1); continue; }
      if (inside && source[offset] === '}') return;
      if (untilCase && keyword(/^(?:case\s+|default\s*[:：]|[@／/]\s*(?:情况|当|其他|默认)\s*[:：])/i)) return;
      statement(inside, switchBlock);
      if (offset === before) { fail('无法识别这段分支结构。'); advance(offset + 1); }
    }
  };
  sequence(false);
  return { rows: used ? rows : source.split('\n').map((text, index) => ({ text, sourceLine: index + 1 })), problems, used };
}

export function inlineStoryCommands(line: string): { text: string; offset: number }[] {
  const branch = line.match(/^(\s*[@／/]\s*(?:满足|不满足)\s*[:：]\s*|\s*}\s*else\s*|\s*(?:case\s+[^:：]+|default)\s*[:：]\s*)/i);
  const prefix = branch ? 'if (占位) ' : '';
  const content = branch ? line.slice(branch[0].length) : line;
  if (!branch && !/^\s*(?:if\s*[(（]|(?:@\s*)?switch\s*[(（]|[@／/]\s*(?:条件|分支|匹配|switch)\s*[:：])/i.test(line)) return [];
  const direct = branch && content.match(/^[@／/]/);
  if (direct) return [{ text: content, offset: branch[0].length }];
  const expanded = expandTextControlFlow(prefix + content);
  return expanded.used ? expanded.rows.flatMap(row => row.sourceOffset !== undefined && /^\s*[@／/]/.test(row.text)
    ? [{ text: row.text, offset: row.sourceOffset - prefix.length + (branch?.[0].length ?? 0) }] : []) : [];
}
