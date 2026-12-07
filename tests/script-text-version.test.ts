import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProject } from '../src/core/model';
import { currentScriptText } from '../src/core/script-text';
import { createEndingPerformance } from '../src/core/builtin-performances';
import { applyTextScript } from '../src/core/text-script';
import { autosaveProject, loadProject, parseProject, saveProject } from '../src/desktop/project-store';

const modern = '@结局演出：文字=未完待续\n@独立演出：结局演出\n@返回标题界面';

test('current text survives repeated draft edits, autosave, save and reopen without growing endings', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-text-version-'));
  try {
    const file = path.join(root, 'project.vns.json');
    let project = applyTextScript(createProject(), modern).project;
    for (let round = 0; round < 4; round++) {
      const content = '// 编辑 ' + round + '\n' + modern;
      project = { ...project, scriptText: currentScriptText(content, '剧本.docx') };
      if (round > 0) await fs.utimes(file, new Date(0), new Date(0));
      const recovery = await autosaveProject(file, project);
      const recovered = await loadProject(file);
      const savedMtime = await fs.stat(file).then(stat => stat.mtimeMs, () => 0);
      assert.equal(recovered.recovered, true, JSON.stringify({ round, savedAt: recovery.savedAt, savedMtime }));
      assert.deepEqual(recovered.project.scriptText, project.scriptText);
      await saveProject(file, recovered.project);
      project = (await loadProject(file)).project;
      assert.equal(project.scriptText!.content, content);
      assert.equal(project.scriptText!.sourceName, '剧本.docx');
      assert.equal(project.nodes.filter(node => node.kind === 'passage' && node.lines[0]?.silent).length, 1);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('versionless explicit call plus declaration is not interpreted as two calls', () => {
  const project = createProject(); project.blueprints.push(createEndingPerformance());
  project.scriptText = { format: 'vns-text-1', content: modern };
  const loaded = parseProject(project).project;
  assert.equal(loaded.scriptText!.content, modern);
  });

test('intentional repeated current performances are preserved without deduplication', () => {
  const source = modern.replace('\n@返回标题界面', '') + '\n' + modern;
  const project = applyTextScript(createProject(), source).project;
  project.scriptText = currentScriptText(source);
  assert.equal(parseProject(project).project.scriptText!.content, source);
  assert.equal(project.nodes.filter(node => node.kind === 'passage' && node.lines[0]?.silent).length, 2);
});
