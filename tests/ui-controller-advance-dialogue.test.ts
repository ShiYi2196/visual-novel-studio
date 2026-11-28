import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, uiComponentSchema, type UiComponent } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { uiActionGroups } from '../src/core/ui-action-authoring';
import { prepareUiComponentsForPaste } from '../src/core/ui-component-page';
import { resolveUiControllerPage, uiControllerChoices } from '../src/core/ui-controller-routes';
import { previewUiLogic } from '../src/core/ui-logic-preview';
import { uiPageNames } from '../src/core/ui-names';
import { createScreens } from '../src/runtime/screens';

function part(id: string, kind: UiComponent['kind'], page: UiComponent['page'] = 'say'): UiComponent {
  return { id, kind, page, text: '', x: .1, y: .15, width: .4, height: .2 };
}

function fixture() {
  const project = createProject(), words = { ...part('words', 'text'), text: '作者占位' }, button = part('continue_button', 'button');
  const owner: UiComponent = { ...part('dialogue_presenter', 'panel'), objectRoot: true, controller: { version: 1, routes: [
    { kind: 'text', binding: 'dialogue', targetId: words.id }, { kind: 'action', action: 'advanceDialogue', targetId: button.id },
  ] } };
  project.ui.components = [owner, words, button];
  return { project, words, button, owner };
}

test('continue dialogue is offered only on the say page, for both controller slots and legacy buttons', () => {
  const { project, button } = fixture();
  for (const page of Object.keys(uiPageNames) as UiComponent['page'][]) {
    const choices = uiControllerChoices(project, page).filter(choice => choice.key === 'action:advanceDialogue');
    const groups = uiActionGroups(project, { ...button, page });
    assert.equal(choices.length, page === 'say' ? 1 : 0, page);
    if (choices.length) assert.equal(choices[0].label, '继续当前对白');
    assert.equal(groups.some(group => group.actions.includes('advanceDialogue')), page === 'say', page);
    assert.equal(uiComponentSchema.safeParse({ ...button, page, action: 'advanceDialogue' }).success, page === 'say', page);
  }
});

test('cross-page paste rejects direct buttons, wired and unconnected controller slots before mutating targets', () => {
  const { project, owner, button, words } = fixture();
  const before = structuredClone(project);
  const direct: UiComponent = { ...button, action: 'advanceDialogue' };
  for (const item of [direct, owner, { ...owner, controller: { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'advanceDialogue' }] } } satisfies UiComponent]) {
    assert.throws(() => prepareUiComponentsForPaste([item], 'choice'), /继续当前对白.*对话页/);
    assert.equal(prepareUiComponentsForPaste([item], 'say')[0].page, 'say');
  }
  const wrong = resolveUiControllerPage(project, [{ ...owner, page: 'choice' }, { ...words, page: 'choice' }, { ...button, page: 'choice' }]);
  assert.ok(wrong.problems.some(problem => /继续当前对白.*对话页/.test(problem.message)));
  assert.equal(wrong.components.at(-1)?.action, undefined);
  assert.deepEqual(project, before);
});

test('controller buttons project a native operation without rewriting authored text, adding controls or enabling auto-forward', () => {
  const legacy = createProject();
  assert.doesNotMatch(createScreens(legacy), /VnAdvanceDialogue/);
  const { project, words, owner, button } = fixture(), before = structuredClone(project);
  const page = resolveUiControllerPage(project, project.ui.components);
  assert.deepEqual(page.problems, []);
  assert.equal(page.components.find(component => component.id === button.id)?.action, 'advanceDialogue');
  assert.equal(page.components.find(component => component.id === words.id)?.binding, 'dialogue');
  assert.equal(page.components.length, 3);
  assert.equal(pageAndBindingFormat(project), 15);
  const source = createScreens(project);
  assert.ok(source.includes('action VnUiActions("ui:say", [Function(vn_ui_play_click, "continue_button"), VnUiRoutedAction("dialogue_presenter", VnAdvanceDialogue(), NullAction())], component_id="continue_button")'));
  const implementation = source.slice(source.indexOf('    def vn_current_dialogue_entry()'), source.indexOf('    def vn_keep_dialogue()'));
  assert.match(implementation, /renpy\.get_displayable\("say", "what"\)[\s\S]*text\.event\(event,[\s\S]*entry\.displayable\.event\(event,/);
  assert.doesNotMatch(implementation, /Jump\(|Return\(|queue_event|end_interaction|afm_enable\s*=/);
  assert.deepEqual(project, before);
  project.ui.components = [{ ...button, action: 'advanceDialogue' }];
  assert.equal(pageAndBindingFormat(project), 15);
  assert.match(createScreens(project), /class VnAdvanceDialogue/);
  project.ui.components = [{ ...owner, controller: { version: 1, routes: [], openSlots: [{ kind: 'action', action: 'advanceDialogue' }] } }];
  assert.equal(pageAndBindingFormat(project), 15);
  assert.doesNotMatch(createScreens(project), /VnAdvanceDialogue/);
});

test('page preview acknowledges the sample without advancing story, enabling auto, navigating or accepting a title-host click', () => {
  const { project, button } = fixture();
  const baseline = previewUiLogic(project, project.ui.components, 'ui:say');
  const clicked = previewUiLogic(project, project.ui.components, 'ui:say', {}, [{ kind: 'click', componentId: button.id }]);
  assert.match(clicked.dialogueAdvanceNotice ?? '', /继续当前对白.*试玩/);
  assert.equal(clicked.pageId, 'ui:say'); assert.equal(clicked.closed, false); assert.deepEqual(clicked.pageResults, []);
  assert.deepEqual(clicked.storyData, baseline.storyData); assert.deepEqual(clicked.preferences, baseline.preferences); assert.deepEqual(clicked.variables, baseline.variables);
  const title = previewUiLogic(project, project.ui.components, 'ui:say', {}, [{ kind: 'click', componentId: button.id }], { host: 'title' });
  assert.equal(title.dialogueAdvanceNotice, undefined); assert.deepEqual(title.clickFeedback, []);
});
