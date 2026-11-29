import assert from 'node:assert/strict';
import { expect, type Locator, type Page } from '@playwright/test';
import { createProject, type Project } from '../../src/core/model';
import { currentScriptText } from '../../src/core/script-text';
import { choiceCommandText } from '../../src/core/text-choice';
import { projectToText } from '../../src/core/text-script';
import { openStoryMode } from './story-workspace';

const hidden = '藏起来的台词，不能丢。', visible = '仍可编辑。', revised = '中文输入已确认。';
const labels = ['立即前往码头', '先读 "前往 -> 码头" → 再决定', '使用 \\ 或「箭头 →」离开', '出发'];
const route = (label: string) => label === '出发' ? 'review_east_west' : 'review_ending';
const names = { meet: '# 段落：相遇', leave: '# 段落：离开' };

export function reviewTextSafetyProject(): Project {
  const project = createProject('文本安全专项'), base = { sceneId: project.scenes[0].id, x: 0, y: 0 };
  project.entryId = 'review_leave';
  project.nodes = [
    { ...base, kind: 'passage', id: 'review_meet', name: '相遇', lines: [{ id: 'review_kept', text: hidden, actions: [{ kind: 'pause', seconds: .5 }] }], next: 'review_leave' },
    { ...base, kind: 'passage', id: 'review_leave', name: '离开', lines: [{ id: 'review_visible', text: visible, actions: [] }], next: 'review_choice' },
    { ...base, kind: 'choice', id: 'review_choice', name: '选路', prompt: '去哪？', choices: labels.map((text, index) => ({ id: `review_option_${index}`, text, target: route(text) })) },
    { ...base, kind: 'end', id: 'review_dock', name: '码头' }, { ...base, kind: 'end', id: 'review_ending', name: '结局' },
    { ...base, kind: 'end', id: 'review_east_west', name: '东岸 -> 西岸' }, { ...base, kind: 'end', id: 'review_west', name: '西岸' },
  ];
  const generated = projectToText(project);
  const legacy = generated.replace(choiceCommandText(labels[0], '结局【review_ending】'), '@选项：立即前往码头 -> 码头【review_ending】')
    .replace(choiceCommandText('出发', '东岸 -> 西岸【review_east_west】'), '@选项：出发 -> 东岸 -> 西岸【review_east_west】')
    .replace(names.meet + '【review_meet】\n', names.meet + '【review_meet】\n\n');
  assert.ok(legacy.includes('@选项：出发 -> 东岸 -> 西岸【review_east_west】') && legacy.includes('@选项：立即前往码头 -> 码头【review_ending】'));
  project.scriptText = currentScriptText(legacy);
  return project;
}

async function selectText(input: Locator, start: number, end = start) {
  assert.ok(start >= 0 && end >= start);
  await input.evaluate((element, selection) => {
    const field = element as HTMLTextAreaElement;
    field.focus({ preventScroll: true }); field.setSelectionRange(selection.start, selection.end);
  }, { start, end });
}

export async function verifyReviewTextSafety(page: Page, saveAndRead: () => Promise<Project>, screenshot: (name: string) => Promise<void>) {
  await openStoryMode(page, 'text');
  const input = page.getByRole('textbox', { name: '中文文本剧本', exact: true });
  const hide = page.getByRole('button', { name: '隐藏演出', exact: true });
  if (await hide.getAttribute('aria-pressed') !== 'true') await hide.click();
  const collapse = page.getByRole('button', { name: '折叠相遇', exact: true });
  const expand = page.getByRole('button', { name: '展开相遇', exact: true });
  const caret = () => input.evaluate(element => (element as HTMLTextAreaElement).selectionStart);
  let initial = await input.inputValue(); assert.ok(initial.includes(hidden) && initial.includes(visible));
  assert.ok(!initial.includes('review_kept') && !initial.includes('【review_ending】'));
  for (const key of ['Backspace', 'Delete'] as const) {
    await collapse.click(); await expect(input).not.toHaveValue(new RegExp(hidden));
    const folded = await input.inputValue(), boundary = folded.indexOf(names.leave);
    assert.ok(boundary > 0 && folded[boundary - 1] === '\n');
    await selectText(input, key === 'Backspace' ? boundary : boundary - 1);
    await input.press(key);
    await expect(input).toHaveValue(initial); await expect(collapse).toBeVisible();
    const before = key === 'Backspace' ? initial.indexOf(names.leave) : initial.indexOf(names.meet) + names.meet.length;
    await expect.poll(caret).toBe(before);
  }
  await screenshot('text-boundary-expanded');
  await collapse.click(); await expect(expand).toBeVisible();
  const newlineAt = (await input.inputValue()).indexOf(names.leave) - 1;
  const restoredAt = initial.indexOf(names.meet) + names.meet.length;
  assert.equal(initial.slice(restoredAt, restoredAt + 2), '\n\n');
  const selected = () => input.evaluate(element => { const field = element as HTMLTextAreaElement;
    return [field.selectionStart, field.selectionEnd, field.selectionDirection, field.value.slice(field.selectionStart, field.selectionEnd)]; });
  await selectText(input, newlineAt); await input.press('Shift+ArrowRight');
  await expect.poll(selected).toEqual([newlineAt, newlineAt + 1, 'forward', '\n']);
  await input.press('Delete'); await expect(input).toHaveValue(initial);
  await expect.poll(selected).toEqual([restoredAt, restoredAt + 1, 'forward', '\n']);
  await screenshot('text-selected-newline-after-reveal');
  await input.press('Delete');
  initial = initial.slice(0, restoredAt) + initial.slice(restoredAt + 1);
  await expect(input).toHaveValue(initial);
  await collapse.click(); await expect(expand).toBeVisible();
  const collapsed = await input.inputValue(), at = collapsed.indexOf(visible);
  await selectText(input, at, at + visible.length);
  const cdp = await page.context().newCDPSession(page);
  try {
    for (const candidate of ['中文候选一', '中文候选二']) {
      await cdp.send('Input.imeSetComposition', { text: candidate, selectionStart: candidate.length, selectionEnd: candidate.length });
      await expect(input).toHaveValue(collapsed.replace(visible, candidate));
    }
    await cdp.send('Input.insertText', { text: revised });
  } finally { await cdp.detach(); }
  await expect(input).toHaveValue(collapsed.replace(visible, revised));
  await expect.poll(caret).toBe(at + revised.length);
  await expand.click(); await expect(input).toHaveValue(initial.replace(visible, revised));
  const kept = (project: Project) => project.nodes.find(node => node.id === 'review_meet');
  const draft = await saveAndRead(), draftText = draft.scriptText?.content;
  assert.ok(draftText?.includes(revised) && !draftText.includes('中文候选一') && !draftText.includes('中文候选二'));
  const unapplied = draft.nodes.find(node => node.id === 'review_leave');
  assert.ok(unapplied?.kind === 'passage'); assert.equal(unapplied.lines[0].text, visible);
  const applyAndSave = async () => {
    await page.getByRole('button', { name: '应用到项目', exact: true }).click();
    await expect(page.locator('.status-message')).toContainText('文本已应用');
    return saveAndRead();
  };
  const read = await applyAndSave(), meeting = kept(read);
  assert.ok(meeting?.kind === 'passage'); assert.deepEqual(meeting.lines, [{ id: 'review_kept', text: hidden, actions: [{ kind: 'pause', seconds: .5 }] }]);
  const leave = read.nodes.find(node => node.id === 'review_leave'); assert.ok(leave?.kind === 'passage');
  assert.equal(leave.lines[0].id, 'review_visible'); assert.equal(leave.lines[0].text, revised);
  const choice = read.nodes.find(node => node.id === 'review_choice'); assert.ok(choice?.kind === 'choice');
  assert.deepEqual(choice.choices.map(option => [option.id, option.text, option.target]), labels.map((label, index) => [`review_option_${index}`, label, route(label)]));
  await screenshot('text-choice-route-and-ime');
  await collapse.click(); await expect(expand).toBeVisible();
  const beforeDelete = await input.inputValue(), start = beforeDelete.indexOf(names.meet), end = beforeDelete.indexOf(names.leave);
  await selectText(input, start, end); await input.press('Delete');
  await expect(input).not.toHaveValue(/# 段落：相遇/);
  const removed = await applyAndSave(); assert.equal(kept(removed), undefined);
  assert.ok(!removed.scriptText!.content.includes('review_kept') && !removed.scriptText!.content.includes(hidden));
  assert.ok(removed.nodes.some(node => node.kind === 'passage' && node.lines.some(line => line.id === 'review_visible' && line.text === revised)));
  return { boundary: ['Backspace', 'Delete'], selectedNewline: { direction: 'forward', afterRevealLength: 1, secondDeleteKeptPassage: true }, imeCandidates: 2, savedImeDraft: revised, nodeBeforeApply: unapplied.lines[0].text, savedHiddenLine: meeting.lines[0].id, savedVisibleLine: leave.lines[0].id,
    targets: choice.choices.map(option => ({ id: option.id, text: option.text, target: option.target })), removedSelectedBlock: true };
}
