import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, type UiComponent } from '../src/core/model';
import { createScreens } from '../src/runtime/screens';

function screen(source: string, name: string) {
  const start = source.indexOf(`\nscreen ${name}(`);
  assert.notEqual(start, -1, name);
  return source.slice(start + 1).split(/\n(?=screen |init |style |default |define )/)[0];
}

function frameBackgrounds(body: string) {
  const lines = body.split('\n'), start = lines.findIndex(line => /^\s*(?:frame|vn_state_frame):$/.test(line));
  assert.notEqual(start, -1);
  const indent = lines[start].length - lines[start].trimStart().length + 4;
  return lines.slice(start + 1).filter(line => line.length - line.trimStart().length === indent)
    .map(line => line.trim()).filter(line => /^(?:[a-z_]+_)?background /.test(line));
}

const member = (id: string, kind: UiComponent['kind'], page: UiComponent['page']): UiComponent => ({ id, kind, page, text: '', x: 0, y: 0, width: 1, height: 1,
  style: { background: '#dcd6c3', hoverBackground: '#137184', disabledBackground: '#5c2272' } });

test('flat, parented and object-mounted choices and saves paint individual items but not the area between them', () => {
  const project = createProject(), choices = member('choices', 'choiceList', 'choice'), slots = member('slots', 'saveSlots', 'save');
  project.assets = [{ id: 'ink', kind: 'image', name: 'Ink', path: 'assets/ink.png' }];
  choices.skin = slots.skin = { idle: 'ink' };
  project.ui.components = [choices, slots];
  const flat = createScreens(project);
  for (const relation of ['parentId', 'objectId'] as const) {
    const controls = [choices, slots];
    project.ui.components = controls.flatMap(control => {
      const host: UiComponent = { ...member('owner_' + control.id, 'panel', control.page), objectRoot: true };
      return [host, { ...control, [relation]: host.id }];
    });
    const nested = createScreens(project);
    for (const control of controls) {
      const name = `vn_components_${control.page}_component_`, flatBody = screen(flat, name + control.id), nestedBody = screen(nested, name + control.id);
      for (const body of [flatBody, nestedBody, screen(nested, name + 'owner_' + control.id)]) assert.deepEqual(frameBackgrounds(body), ['background None']);
      const widget = control === choices ? 'vn_choice_items' : 'vn_skin_slots';
      const call = (body: string) => body.split('\n').map(line => line.trim()).find(line => line.startsWith(`use ${widget}(`));
      const original = call(flatBody); assert.ok(original?.includes('"#dcd6c3"') && original.includes('"assets/ink.png"'));
      assert.equal(call(nestedBody), original);
    }
    assert.match(screen(nested, 'vn_choice_items'), /action item\.action[\s\S]*background vn_ui_surface\(skin, "idle", item_width, item_height, surface\)/);
    assert.match(screen(nested, 'vn_skin_slots'), /background vn_ui_surface\(slot_skin, "idle", cell_width, [^\n]+surface\)/);
  }
});

test('buttons and progress bars draw their own surfaces while mounted history keeps its authored list background', () => {
  const project = createProject();
  const controls = [member('back', 'button', 'history'), member('meter', 'progress', 'history'), member('records', 'historyList', 'history')];
  project.ui.components = controls.flatMap(control => {
    const host: UiComponent = { ...member('owner_' + control.id, 'panel', control.page), objectRoot: true };
    return [host, { ...control, objectId: host.id }];
  });
  const source = createScreens(project), part = (id: string) => screen(source, 'vn_components_history_component_' + id);
  assert.deepEqual(frameBackgrounds(part('back')), ['background None']);
  assert.match(part('back'), /vn_skin_button:[\s\S]*hover_background vn_ui_box\(/);
  assert.deepEqual(frameBackgrounds(part('meter')), ['background None']);
  assert.match(part('meter'), /add vn_ui_progress_surface\(/);
  const history = frameBackgrounds(part('records')).join('\n');
  assert.match(history, /^background vn_ui_box\([^\n]*"#dcd6c3"/m);
  assert.match(history, /^hover_background vn_ui_box\([^\n]*"#137184"/m);
  assert.match(history, /^insensitive_background vn_ui_box\([^\n]*"#5c2272"/m);
});
