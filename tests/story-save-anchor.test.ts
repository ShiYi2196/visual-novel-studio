import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { createProject } from '../src/core/model';
import { compileProject } from '../src/runtime/compiler';
import { storySaveAnchorRuntime } from '../src/runtime/story-save-anchor-runtime';

test('compile keeps the translated say and original soft checkpoint after identity-preserving edits', () => {
  const producer = createProject('当前存档锚点');
  const passage = producer.nodes.find(node => node.kind === 'passage')!;
  passage.lines[0].id = 'checkpoint';
  passage.lines[0].text = '原始台词';
  const consumer = structuredClone(producer);
  const changed = consumer.nodes.find(node => node.id === passage.id);
  assert.ok(changed?.kind === 'passage');
  changed.lines[0].text = '修改后的台词';
  const say = `vn_say_${passage.id}_checkpoint`;
  for (const project of [producer, consumer]) {
    const compiled = compileProject(project);
    assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
    assert.equal(compiled.files['game/00-vn-story-save-anchors.rpy'], storySaveAnchorRuntime);
    assert.match(compiled.files['game/story.rpy'], new RegExp(`    \\$ renpy\\.checkpoint\\(hard=False\\)\\n    "[^"]+" id ${say}\\n`));
  }
});

test('save anchors claim old names by identity before text-based merging and never alias removed dialogue', () => {
  const body = storySaveAnchorRuntime.split('\n').slice(1).map(line => line.slice(4)).join('\n');
  const source = `
from difflib import SequenceMatcher
from types import SimpleNamespace

class Python:
    def __init__(self, code, name=None):
        self.code = SimpleNamespace(source=code)
        self.filename, self.name = "game/story.rpy", name
    def diff_info(self):
        return (Python, self.code.source)

class Say:
    def __init__(self, identity, text, name=None):
        self.identifier, self.explicit_identifier, self.what = identity, identity is not None, text
        self.filename, self.name = "game/story.rpy", name
    def diff_info(self):
        return (Say, self.what)

class Script:
    def merge_names(self, old, new, used):
        matcher = SequenceMatcher(None, [node.diff_info() for node in old], [node.diff_info() for node in new])
        for start_old, start_new, count in matcher.get_matching_blocks():
            for offset in range(count):
                previous, current = old[start_old + offset], new[start_new + offset]
                if current.name is None and previous.name not in used:
                    current.name = previous.name
                    used.add(current.name)
    def assign_names(self, statements, filename):
        for index, node in enumerate(statements):
            if node.name is None:
                node.name = (filename, 30, index)

script = Script()
renpy = SimpleNamespace(game=SimpleNamespace(script=script), script=SimpleNamespace(collapse_stmts=lambda rows: rows), ast=SimpleNamespace(Python=Python, Say=Say))
${body}

def line(identity, text, names=(None, None)):
    return [Python("renpy.checkpoint(hard=False)", names[0]), Say("vn_say_" + identity, text, names[1])]

legacy = [Python("other()", ("game/story.rpy", 10, 0))]
legacy += line("target", "same", (("game/story.rpy", 10, 1), ("game/story.rpy", 10, 2)))
legacy += line("deleted", "shared wording", (("game/story.rpy", 10, 3), ("game/story.rpy", 10, 4)))
legacy += [Python("shared()", ("game/story.rpy", 10, 5))]
previous = line("previous", "same")
target = line("target", "rewritten")
next_line = line("next", "same")
replacement = line("replacement", "shared wording")
ordinary = [Python("other()"), Say(None, "shared wording"), Python("shared()")]
revised = [ordinary[0], *previous, *target, *next_line, *replacement, *ordinary[1:]]
script.merge_names(legacy, revised, set())
script.assign_names(revised, "game/story.rpy")
assert [node.name for node in target] == [node.name for node in legacy[1:3]]
assert ordinary[0].name == legacy[0].name and ordinary[-1].name == legacy[-1].name
assert all(node.name not in [item.name for item in revised] for node in legacy[3:5])
assert len({node.name for node in revised}) == len(revised)

fresh = [*line("target", "Same words"), *line("next", "Same words")]
script.assign_names(fresh, "game/story.rpy")
fresh_names = [node.name for node in fresh]
expected = [("vns.story.anchor", "vn_say_" + identity, kind) for identity in ("target", "next") for kind in ("checkpoint", "say")]
assert fresh_names == expected
later = [*line("inserted", "Same words"), *line("next", "New wording"), *line("target", "New wording")]
script.assign_names(later, "game/story.rpy")
assert [node.name for node in later[2:]] == fresh_names[2:] + fresh_names[:2]

older = [Say("vn_say_very_old", "old", ("game/story.rpy", 5, 11))]
upgraded = line("very_old", "new")
script.merge_names(older, upgraded, set())
assert upgraded[0].name == ("vns.story.anchor", "vn_say_very_old", "checkpoint")
assert upgraded[1].name == older[0].name

external = line("external", "untouched")
for node in external:
    node.filename = "game/extension.rpy"
script.assign_names(external, "game/extension.rpy")
assert [node.name for node in external] == [("game/extension.rpy", 30, 0), ("game/extension.rpy", 30, 1)]
`;
  const executable = process.env.VNS_TEST_PYTHON ?? (process.platform === 'win32' ? path.resolve('resources/runtime/lib/py3-windows-x86_64/python.exe') : 'python3');
  const result = spawnSync(executable, ['-I', '-B', '-'], { input: source, encoding: 'utf8', timeout: 15_000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
