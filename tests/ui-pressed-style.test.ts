import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createProject } from '../src/core/model';
import { createUiRuntime } from '../src/runtime/ui-runtime';
import { createUiImageRuntime } from '../src/runtime/ui-image-runtime';

test('real SDK styles render authored pressed values without changing ordinary or inherited state', () => {
  const runtime = createUiRuntime(createProject());
  const styleSource = runtime.match(/    def vn_ui_skin_style\(displayable, prefix\):[\s\S]*?(?=\n    class VnSkinButton)/);
  const buttonSource = runtime.match(/    class VnSkinButton\(renpy\.display\.behavior\.Button\):[\s\S]*?(?=\n    renpy\.register_sl_displayable\("vn_skin_button")/);
  const frameSource = runtime.match(/    class VnUiStateFrame\(renpy\.display\.layout\.Window\):[\s\S]*?(?=\n    renpy\.register_sl_displayable\("vn_state_frame")/);
  const surfaceSource = runtime.match(/    class VnUiStateSurface\(renpy\.Displayable\):[\s\S]*?(?=\n    def vn_ui_uncolored)/);
  const imageSource = createUiImageRuntime(createProject()).match(/    class VnUiImageSurface\(renpy\.Displayable\):[\s\S]*/);
  assert.ok(styleSource && buttonSource && frameSource && surfaceSource && imageSource);
  const sdk = path.resolve(process.env.VNS_RENPY_SDK ?? 'resources/runtime');
  const source = `
import sys
import textwrap
from types import SimpleNamespace
sys.path.insert(0, ${JSON.stringify(sdk)})
import renpy
import renpy.pygame
renpy.pygame.import_as_pygame()
renpy.import_all()
renpy.Displayable = renpy.display.displayable.Displayable
renpy.game.contexts.append(SimpleNamespace(init_phase=True))
renpy.redraw = lambda displayable, delay: None
renpy.display.render.redraw = renpy.redraw
renpy.display.render.invalidate = lambda displayable: None
exec(textwrap.dedent(${JSON.stringify(styleSource[0])}))
exec(textwrap.dedent(${JSON.stringify(buttonSource[0])}))
exec(textwrap.dedent(${JSON.stringify(frameSource[0])}))
exec(textwrap.dedent(${JSON.stringify(surfaceSource[0])}))
exec(textwrap.dedent(${JSON.stringify(imageSource[0])}))

Solid = renpy.display.imagelike.Solid
Style = renpy.style.Style
vn_bp_task_alive = lambda task: True
vn_ui_pointer_unfocus = lambda button, default=False: None
vn_ui_image_revision = lambda component_id: 0
vn_ui_image_live = lambda: {}
def color(displayable):
    return tuple(displayable.style.background.color)

idle = Solid("#243647")
hover = Solid("#38684a")
pressed = Solid("#9b593d")
selected = Solid("#605080")
selected_pressed = Solid("#bb7766")
disabled = Solid("#333333")
def button_properties():
    return dict(background=idle, hover_background=hover, activate_background=pressed,
        selected_background=selected, selected_activate_background=selected_pressed, insensitive_background=disabled, selected_insensitive_background=disabled,
        activate_sound="confirm.ogg")

button = VnSkinButton(style=None, sensitive=True, **button_properties())
decoration = VnUiStateFrame(style=None, background=idle, hover_background=hover, activate_background=pressed, insensitive_background=disabled, vn_inherit_state=True)
fixed = VnUiStateFrame(style=None, background=idle, hover_background=hover, activate_background=pressed, insensitive_background=disabled)
decoration.add(fixed)
button.add(decoration)
button.set_style_prefix("hover_", True)
original = button.style
assert color(button) == tuple(hover.color) and color(decoration) == tuple(hover.color)
assert color(fixed) == tuple(idle.color)
button.vn_held = button.vn_inside = True
button.focus(default=True)
assert button.style.prefix == decoration.style.prefix == "activate_"
assert color(button) == color(decoration) == tuple(pressed.color)
assert color(fixed) == tuple(idle.color) and not hasattr(fixed, "vn_skin_styles")
assert button.style.activate_sound == "confirm.ogg"
cached = button.vn_skin_styles
for repetition in range(20):
    button.set_style_prefix("hover_", True)
    assert button.style is original and color(button) == tuple(hover.color)
    button.set_style_prefix("activate_", True)
    assert button.vn_skin_styles is cached and button.style is cached[1]
    assert color(button) == color(decoration) == tuple(pressed.color)
button.vn_inside = False
button.focus(default=True)
assert button.style is original and color(button) == tuple(idle.color)
button.vn_inside = True
button.role = "selected_"
button.focus(default=True)
assert button.style.prefix == "selected_activate_"
assert color(button) == tuple(selected_pressed.color)
assert color(decoration) == tuple(pressed.color)
button.vn_release(False)
button.focus(default=True)
assert button.style is original and color(button) == tuple(selected.color)
button.vn_held = True
button.sensitive = False
button.focus(default=True)
assert button.style is original and button.style.prefix == "selected_insensitive_"
assert color(button) == color(decoration) == color(fixed) == tuple(disabled.color)

sibling = VnSkinButton(style=None, sensitive=True, **button_properties())
sibling.set_style_prefix("hover_", True)
assert color(sibling) == tuple(hover.color) and not hasattr(sibling, "vn_skin_styles")
for before in ("idle_", "hover_", "selected_hover_"):
    sibling.set_style_prefix(before, True)
    sibling.set_style_prefix("activate_", True)
    assert color(sibling) == tuple(pressed.color)

fallback = VnSkinButton(style=None, background=idle, hover_background=hover, selected_background=selected, sensitive=True)
for prefix, expected in (("activate_", hover), ("selected_activate_", selected), ("idle_", idle)):
    fallback.set_style_prefix(prefix, True)
    assert color(fallback) == tuple(expected.color)

parent = renpy.style.get_or_create_style("vn_pressed_test_parent")
parent.set_parent(None)
parent.background = idle
parent.hover_background = hover
parent.activate_background = pressed
inherited = VnSkinButton(style="vn_pressed_test_parent", sensitive=True)
inherited.set_style_prefix("activate_", True)
assert color(inherited) == tuple(pressed.color)
inherited.set_style_prefix("hover_", True)
assert color(inherited) == tuple(hover.color)
parent.set_prefix("hover_")
assert tuple(parent.background.color) == tuple(hover.color)

outer = VnSkinButton(style=None, sensitive=True, **button_properties())
children = renpy.display.layout.Container(style=None)
text = renpy.text.text.Text("Label", style=None, substitute=False, color="#eeeeee", hover_color="#ffff00", selected_color="#ff00ff", insensitive_color="#808080", selected_insensitive_color="#808080")
surface = VnUiStateSurface({}, 10, 10, inherit=True, style=None)
image = VnUiImageSurface("image", {}, 10, 10, inherit=True, style=None)
nested = VnSkinButton(style=None, sensitive=True, **button_properties())
for child in (text, surface, image, nested):
    children.add(child)
outer.add(children)
nested.set_style_prefix("idle_", True)
for prefix, expected_color in (("activate_", "#ffff00"), ("selected_activate_", "#ff00ff"), ("selected_insensitive_", "#808080")):
    outer.set_style_prefix("idle_", True)
    outer.set_style_prefix(prefix, True)
    assert tuple(text.style.color) == tuple(renpy.color.Color(expected_color)), (prefix, text.style.color)
    assert surface.state == image.state == ("disabled" if "insensitive" in prefix else "pressed")
    assert color(nested) == tuple(idle.color) and nested.style.prefix == "idle_"
    assert not hasattr(nested, "vn_skin_styles")
outer.set_style_prefix("activate_", True)
surface.surface = image.surface = object()
rendered_surface = surface.surface
for repetition in range(20):
    outer.set_style_prefix("activate_", True)
    assert surface.surface is image.surface is rendered_surface

replacement = VnSkinButton(replaces=outer, style=None, sensitive=True, **button_properties())
replacement.add(text)
replacement.vn_held = replacement.vn_inside = True
replacement.focus(default=True)
assert replacement.vn_skin_styles is not outer.vn_skin_styles
assert color(replacement) == tuple(pressed.color)
assert tuple(text.style.color) == tuple(renpy.color.Color("#ffff00"))
replaced_style = replacement.style = Style(None, dict(background=idle, hover_background=hover, activate_background=selected_pressed))
replacement.set_style_prefix("activate_", True)
assert replacement.vn_skin_styles[0] is replaced_style and color(replacement) == tuple(selected_pressed.color)
replacement.set_style_prefix("idle_", True)
assert replacement.style is replaced_style and color(replacement) == tuple(idle.color)
assert renpy.style.prefix_alts["activate_"] == [] and renpy.style.prefix_alts["selected_activate_"] == []
print("real SDK pressed styles passed")
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.join(sdk, 'lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input: source, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr || String(result.error));
  assert.match(result.stdout, /real SDK pressed styles passed/);
});
