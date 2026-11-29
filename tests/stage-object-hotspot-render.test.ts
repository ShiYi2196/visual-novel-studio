import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createStageObjectScreens } from '../src/runtime/minigame-runtime';

function runHotspotDisplayable(body: string) {
  const generated = createStageObjectScreens();
  const classes = generated.split('init python:\n')[1].split('\nscreen vn_minigame_stage_objects')[0];
  const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'resources/runtime');
  const input = `
import copy, sys, textwrap
from types import SimpleNamespace
sys.path.insert(0, ${JSON.stringify(sdk)})
import renpy
import renpy.pygame
renpy.pygame.import_as_pygame()
renpy.import_all()
renpy.Displayable = renpy.display.displayable.Displayable
context = SimpleNamespace(init_phase=True, scene_lists=SimpleNamespace(focused=None))
renpy.game.contexts.append(context)
redraws, rendered, sounds, events = [], [], [], []
renpy.redraw = lambda displayable, delay: redraws.append((displayable, delay))
renpy.display.render.redraw = renpy.redraw
renpy.display.render.invalidate = lambda displayable: None
renpy.exports.play = lambda sound: sounds.append(sound)
renpy.display.behavior.map_event = lambda event, name: getattr(event, 'select', False) and name == 'button_select'

class Surface:
    def __init__(self, width, height):
        self.width, self.height = width, height
        self.polygons, self.focuses = [], []
    def canvas(self): return self
    def polygon(self, color, points): self.polygons.append((color, list(points)))
    def add_focus(self, *values): self.focuses.append(values)
    def get_size(self): return (self.width, self.height)

def render(displayable, width, height, st, at):
    rendered.append((displayable, width, height, st, at))
    return displayable.render(width, height, st, at)

renpy.Render, renpy.render = Surface, render
vn_minigame_stage_size = (1000, 600)
frame = dict(index=0, visible=True)
sampled = dict(index=None)
state = dict(instances={'one': {'remaining': 3}}, stageViewCurrent={'serial': 7})

class StageSource(renpy.Displayable):
    def __init__(self, name):
        super(StageSource, self).__init__(style=None)
        self.name, self.bound = name, False
    def per_interact(self): self.bound = True
    def render(self, width, height, st, at):
        assert self.bound
        assert (width, height) == vn_minigame_stage_size
        events.append(('surface', frame['index']))
        sampled['index'] = frame['index']
        return Surface(width, height)

layers, outlets = [], []
def Layer(name):
    source = StageSource(name)
    layers.append(source)
    return source

def vn_stage_display_source(identity):
    source = StageSource(identity)
    outlets.append(source)
    return source

def expected_row():
    index = frame['index']
    return dict(id='stage:marker', x=110 + index * 11, y=230 - index * 3,
        width=100 + index * 2, height=80 + index,
        polygon=[(.5, .25), (100 + index * 2, 2), (98 + index * 2, 80 + index), (0, 78 + index)])

def vn_stage_object_hotspots(minigame_id):
    assert minigame_id == 'pilot'
    assert sampled['index'] == frame['index'], 'projection used the previous rendered frame'
    events.append(('projection', frame['index']))
    return [expected_row()] if frame['visible'] else []

def make_button():
    source = VnStageObjectSource()
    button = VnStageObjectButton('pilot', 'stage:marker', source, style=None,
        action=lambda: 'activated', hover_sound='hover.ogg', activate_sound='click.ogg')
    button.visit_all(lambda displayable: displayable.per_interact())
    return button, source

exec(textwrap.dedent(${JSON.stringify(classes)}))
${body}
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.join(sdk, 'lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('stage hotspot buttons sample the stage before each projection and keep native placement focus and mask on that frame', () => {
  runHotspotDisplayable(`
button, source = make_button()
assert isinstance(button, renpy.display.behavior.Button)
context.scene_lists.focused = button
before = copy.deepcopy(state)
for index in range(5):
    frame['index'] = index
    events.clear()
    result = button.render(1000, 600, index * .016, index * .016)
    row = expected_row()
    assert events == [('surface', index), ('projection', index)], events
    assert button.get_placement() == (row['x'], row['y'], 0, 0, 0, 0, False)
    assert button.place(None, 0, 0, 1000, 600, result) == (row['x'], row['y'])
    assert result.get_size() == (row['width'], row['height']) == button.window_size
    assert len(result.focuses) == 1
    focus = result.focuses[0]
    assert focus[:8] == (button, None, 0, 0, row['width'], row['height'], 0, 0)
    mask = focus[8]
    assert mask.get_size() == result.get_size()
    assert mask.polygons == [('#ffffffff', row['polygon'])]
    assert result.polygons == [('#ffffff42', row['polygon'])]
assert state == before
assert sum(displayable is button and delay == 0 for displayable, delay in redraws) >= 5
assert sum(displayable is source and delay == 0 for displayable, delay in redraws) >= 5
`);
});

test('stage hotspot source traversal binds the active outlet before rendering without creating another focus subtree', () => {
  runHotspotDisplayable(`
vn_stage_display_owner = lambda: (object(), {'id': 'outlet'})
button, source = make_button()
assert source.source is outlets[0] and not layers
assert source.source.bound
assert source in button.visit() and source.visit() == [outlets[0]]
focused = []
source.find_focusable(lambda displayable, name: focused.append(displayable), 'stage')
assert focused == []
surface = source.render(20, 30, 1.25, 3.5)
assert surface.get_size() == (0, 0) and not surface.focuses
assert rendered[-1] == (outlets[0], 1000, 600, 1.25, 3.5)
vn_stage_display_owner = lambda: (None, None)
fallback = VnStageObjectSource()
assert fallback.source is layers[0] and fallback.source.name == 'master'
`);
});

test('offscreen hotspots disappear and return on the same button while locked transition copies stay frozen', () => {
  runHotspotDisplayable(`
button, source = make_button()
context.scene_lists.focused = button
frame['visible'] = False
result = button.render(1000, 600, 0, 0)
assert result.get_size() == (0, 0) and not result.focuses
assert button.event(SimpleNamespace(type=renpy.pygame.MOUSEBUTTONUP, select=True), 2, 2, 0) is None
assert not sounds
frame['visible'] = True
frame['index'] = 1
result = button.render(1000, 600, .016, .016)
assert result.focuses[0][0] is button
previous = button.get_placement()
button.locked = True
frame['index'] = 2
events.clear()
frozen = button.render(1000, 600, .032, .032)
assert not events and button.get_placement() == previous
assert frozen.get_size() == result.get_size() and not frozen.focuses
assert button.event(SimpleNamespace(type=renpy.pygame.MOUSEBUTTONUP, select=True), 2, 2, .032) is None
`);
});

test('stage hotspot buttons retain native focus gating sensitivity hover sound and action sound', () => {
  runHotspotDisplayable(`
button, source = make_button()
result = button.render(1000, 600, 0, 0)
event = SimpleNamespace(type=renpy.pygame.MOUSEBUTTONUP, select=True)
context.scene_lists.focused = object()
assert button.event(event, result.width * .97, result.height * .9, 0) is None
assert not sounds
context.scene_lists.focused = button
button.focus()
assert sounds == ['hover.ogg']
assert button.event(event, result.width * .97, result.height * .9, 0) == 'activated'
assert sounds == ['hover.ogg', 'click.ogg']
button.sensitive = False
button.per_interact()
assert not button.render(1000, 600, .016, .016).focuses
assert button.event(event, 3, 3, .016) is None
assert sounds == ['hover.ogg', 'click.ogg']
`);
});

test('screen widget ids point directly to native stage buttons and mount enumeration allows offscreen entry', () => {
  const screen = createStageObjectScreens().split('screen vn_minigame_stage_objects(minigame_id):')[1];
  assert.match(screen, /for _vn_stage_item in vn_minigame_stage_object_mounts\.get\(minigame_id, \(\)\):/);
  assert.match(screen, /add VnStageObjectButton\([^\n]+\) id \("vn_stage_object_" \+ _vn_stage_item\["id"\]\)/);
  assert.match(screen, /action=Function\(vn_stage_object_click, _vn_stage_item\["id"\]\)/);
  assert.match(screen, /hover_sound=vn_ui_page_sound_path\(/);
  assert.match(screen, /activate_sound=vn_ui_page_sound_path\(/);
  assert.doesNotMatch(screen, /vn_stage_object_hotspots\(minigame_id\)/);
});
