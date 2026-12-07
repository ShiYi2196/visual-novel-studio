import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { createUiNativePageRuntime } from '../src/runtime/ui-native-page-runtime';
import { uiStoryPlaybackRuntime } from '../src/runtime/ui-story-playback-runtime';
import { storyEntryStartFixture } from './fixtures/story-entry-start';

function nativeLeaseCheck(body: string) {
  const story = uiStoryPlaybackRuntime(storyEntryStartFixture()).split('init python:\n')[1].split('\nscreen vn_story_dispatch_clock')[0];
  const native = createUiNativePageRuntime();
  const input = `
import ast, textwrap, pickle
from types import SimpleNamespace
for source in ${JSON.stringify([story, native])}:
    parsed = ast.parse(textwrap.dedent(source))
    functions = [node for node in parsed.body if isinstance(node, ast.FunctionDef)]
    exec(compile(ast.Module(body=functions, type_ignores=[]), "generated", "exec"))
owner = SimpleNamespace()
renpy = SimpleNamespace(context=lambda: owner, game=SimpleNamespace(contexts=[SimpleNamespace(info=owner)], after_rollback=False))
vn_current_node, vn_current_line = "caller", "line_one"
session = dict(page="ui:say", token=1, owner=owner, screen=("say",), layer="screens", didShow=True)
vn_ui_native_page_sessions = {1: session}
vn_story_jobs = {"outer": dict(status="playing", task=dict(native=session), sourceLine=(vn_current_node, vn_current_line))}
vn_ui_native_page_screen = lambda value: None
${body}
`;
  const python = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(python, ['-I', '-B', '-'], { input, encoding: 'utf8', windowsHide: true, timeout: 15_000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test('前台剧情调用在原对白暂时隐藏时保留租约，保存恢复后只接回原实例', () => {
  nativeLeaseCheck(`
assert vn_ui_native_page_alive(session)
vn_ui_native_page_removed("ui:say", session)
assert not session.get("closed")
vn_ui_native_page_sessions, vn_story_jobs = pickle.loads(pickle.dumps((vn_ui_native_page_sessions, vn_story_jobs)))
session = vn_ui_native_page_sessions[1]
owner = session["owner"]
renpy.game.contexts = [SimpleNamespace(info=owner)]
assert vn_ui_native_page_alive(session)
vn_story_event_finished("outer")
screen = SimpleNamespace(screen_name=("say",), layer="screens", scope={})
vn_current_line = "other_line"
assert vn_story_restore_native_page("ui:say", screen) is None
vn_current_line = "line_one"
assert vn_story_restore_native_page("ui:say", screen) is session
assert screen.scope["_vn_native_page_tokens"] == {"ui:say": 1}
assert vn_story_jobs == {}
assert vn_story_restore_native_page("ui:say", screen) is None
`);
});

test('剧情租约不复活已关闭页面、不接管同模板另一实例，也不保留普通菜单', () => {
  nativeLeaseCheck(`
other = dict(session, token=2)
vn_ui_native_page_sessions[2] = other
assert not vn_ui_native_page_alive(other)
session["closed"] = True
assert not vn_ui_native_page_alive(session)
vn_story_event_finished("outer")
assert not vn_story_jobs
session.pop("closed")
vn_story_jobs["outer"] = dict(status="playing", task=dict(native=session), sourceLine=(vn_current_node, vn_current_line))
session["navigation"] = "leave"
assert not vn_ui_native_page_alive(session)
session.pop("navigation")
session["page"] = "ui:preferences"
assert not vn_story_native_page_held(session)
session["page"] = "ui:say"
vn_story_jobs["outer"].pop("sourceLine")
assert not vn_story_native_page_held(session)
vn_story_jobs["outer"]["sourceLine"] = (vn_current_node, vn_current_line)
renpy.game.contexts = []
assert not vn_story_native_page_held(session)
`);
});

test('嵌套剧情先恢复内层对白，点击步骤取回结果不会提前失去外层租约', () => {
  nativeLeaseCheck(`
inner = dict(session, token=2)
vn_ui_native_page_sessions[2] = inner
vn_story_jobs["inner"] = dict(status="returned", task=dict(native=inner), sourceLine=("side", "side_one"))
assert vn_story_take("inner")
assert vn_ui_native_page_alive(inner) and vn_ui_native_page_alive(session)
screen = SimpleNamespace(screen_name=("say",), layer="screens", scope={})
vn_current_node, vn_current_line = "side", "side_one"
assert vn_story_restore_native_page("ui:say", screen) is inner
assert set(vn_story_jobs) == {"outer"}
assert vn_ui_native_page_alive(session)
vn_story_event_finished("outer")
assert vn_story_restore_native_page("ui:say", screen) is None
vn_current_node, vn_current_line = "caller", "line_one"
assert vn_story_restore_native_page("ui:say", screen) is session
assert screen.scope["_vn_native_page_tokens"]["ui:say"] == 1
assert vn_story_jobs == {}
vn_story_jobs["step"] = dict(status="returned", task=dict(native=session), sourceLine=(vn_current_node, vn_current_line))
assert vn_story_restore_native_page("ui:say", screen) is session
assert vn_story_jobs["step"]["status"] == "returned"
assert not vn_story_native_page_held(session)
assert vn_story_take("step")
assert not vn_story_jobs
`);
});
