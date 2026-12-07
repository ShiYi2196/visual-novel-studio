import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { parseProject, saveProject } from '../src/desktop/project-store';
import { readProjectDiskRevision } from '../src/desktop/project-disk-revision';
import { readPublishedProjectSource } from '../src/desktop/published-project-source';
import { TemplateLibrary } from '../src/desktop/template-library';
import { copyTemplateDirectory, readTemplateForAudioRepair, templateMediaHashes } from './lib/template-audio-repair';
import { plainDirectory, readPlain, serialized, sha256 } from './lib/game-template-files';

const root = path.resolve('artifacts/template-audio-repair-2026-12-07');
const templates = path.join(process.env.APPDATA!, 'visual-novel-studio/templates');
const ids = ['aihong@current', 'builtin-hungry-lamb@current'] as const;
const write = (file: string, value: unknown) => fs.writeFile(path.join(root, file), serialized(value), { flag: 'wx' });
const read = async (file: string) => JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
const protectionFiles = [
  path.resolve('../我的视觉小说0/project.vns.json'), path.resolve('../我的视觉小说1/project.vns.json'),
  path.join(templates, 'aihong/project.vns.json'), path.join(templates, 'builtin-hungry-lamb/project.vns.json'),
];
const protections = async () => Object.fromEntries(await Promise.all(protectionFiles.map(async file => [file, sha256(await readPlain(path.dirname(file), path.basename(file)))])));

if (process.argv[2] === '--prepare') {
  const attempt = process.argv[3];
  assert.match(attempt ?? '', /^attempt-\d{2}$/);
  const attemptRoot = path.join(root, attempt);
  await plainDirectory(templates);
  await fs.mkdir(attemptRoot);
  await fs.mkdir(path.join(attemptRoot, 'candidates'));
  await fs.mkdir(path.join(attemptRoot, 'backups'));
  const protectedBefore = await protections();
  try { await write('protected-before.json', protectedBefore); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; assert.deepEqual(protectedBefore, await read('protected-before.json')); }
  const results = [];
  for (const id of ids) {
    const directory = path.join(templates, id), candidate = path.join(attemptRoot, 'candidates', id), backup = path.join(attemptRoot, 'backups', id);
    await plainDirectory(directory);
    assert.equal(await fs.stat(path.join(directory, 'project.vns.json.autosave')).then(() => true).catch(error => { if (error.code === 'ENOENT') return false; throw error; }), false, '模板有恢复稿，停止更新以免遗漏未保存内容。');
    const beforeRevision = await readProjectDiskRevision(path.join(directory, 'project.vns.json'));
    const repaired = await readTemplateForAudioRepair(directory);
    const media = await templateMediaHashes(repaired.original, directory);
    await copyTemplateDirectory(directory, backup);
    assert.equal(sha256(await readPlain(backup, 'project.vns.json')), repaired.sourceSha256);
    assert.deepEqual(await templateMediaHashes(repaired.original, backup), media);
    const beforeProject = path.join(attempt, id + '-before-project.json');
    await write(beforeProject, repaired.original);
    const saved = await saveProject(path.join(candidate, 'project.vns.json'), repaired.project, directory, undefined, null);
    assert.equal(saved.compatibilityNotice, undefined);
    assert.deepEqual(saved.project.nodes, repaired.original.nodes);
    assert.deepEqual(saved.project.scriptText, repaired.original.scriptText);
    assert.deepEqual(await templateMediaHashes(saved.project, candidate), media);
    await write(path.join(attempt, id + '-candidate-project.json'), saved.project);
    results.push({ id, directory, candidate, backup, beforeProject, beforeRevision, sourceSha256: repaired.sourceSha256, documents: repaired.documents, media, removed: repaired.removed, music: repaired.music, updatedRoutes: repaired.updatedRoutes, candidateSha256: sha256(await readPlain(candidate, 'project.vns.json')) });
  }
  assert.deepEqual(await protections(), await read('protected-before.json'));
  await write('prepared.json', { status: 'prepared', attempt, results });
  console.log(JSON.stringify(results.map(item => ({ id: item.id, removed: item.removed, assets: Object.keys(item.media).length, backup: item.backup }))));
} else if (process.argv[2] === '--publish') {
  const accepted = await read('accepted.json');
  assert.equal(accepted.status, 'passed');
  assert.ok(accepted.editorReport && accepted.runtimeReport && accepted.visualReview);
  const prepared = await read('prepared.json');
  assert.match(prepared.attempt, /^attempt-\d{2}$/);
  const results = [];
  for (const item of prepared.results) {
    assert.ok(ids.includes(item.id)); assert.equal(item.directory, path.join(templates, item.id));
    assert.equal(item.candidate, path.join(root, prepared.attempt, 'candidates', item.id));
    assert.equal(item.beforeProject, path.join(prepared.attempt, item.id + '-before-project.json'));
    assert.equal(sha256(await readPlain(item.candidate, 'project.vns.json')), item.candidateSha256);
    const source = await readPublishedProjectSource(path.join(item.candidate, 'project.vns.json'));
    const project = parseProject(source.value).project;
    const original = await read(item.beforeProject);
    const guard = async () => {
      assert.equal(sha256(await readPlain(item.directory, 'project.vns.json')), item.sourceSha256, '模板在验收期间已改变，停止发布。');
      for (const document of item.documents) assert.equal(sha256(await readPlain(item.directory, document.file)), document.sha256);
      assert.deepEqual(await templateMediaHashes(original, item.directory), item.media);
      assert.equal(await fs.stat(path.join(item.directory, 'project.vns.json.autosave')).then(() => true).catch(error => { if (error.code === 'ENOENT') return false; throw error; }), false, '模板出现新的恢复稿，停止发布。');
    };
    await guard();
    const saved = await saveProject(path.join(item.directory, 'project.vns.json'), project, item.candidate, guard, item.beforeRevision);
    assert.equal(saved.compatibilityNotice, undefined);
    const reopened = parseProject((await readPublishedProjectSource(saved.path!)).value).project;
    assert.deepEqual(reopened, saved.project);
    assert.deepEqual(reopened.nodes, original.nodes); assert.deepEqual(reopened.scriptText, original.scriptText);
    assert.deepEqual(await templateMediaHashes(reopened, item.directory), item.media);
    results.push({ id: item.id, file: saved.path, name: reopened.name, assets: reopened.assets.length, schemaVersion: reopened.schemaVersion, sha256: sha256(await readPlain(item.directory, 'project.vns.json')), backup: item.backup });
    await write(item.id + '-published.json', results.at(-1));
  }
  const catalog = await new TemplateLibrary(templates, path.resolve('resources/templates')).list();
  for (const id of ['aihong', 'builtin:hungry-lamb']) assert.equal(catalog.find(item => item.id === id)?.available, true);
  assert.deepEqual(await protections(), await read('protected-before.json'));
  await write('published.json', { status: 'passed', results, catalog, protectedUnchanged: true });
  console.log(JSON.stringify({ status: 'passed', results, catalog: catalog.map(item => ({ id: item.id, name: item.name, available: item.available })) }));
} else throw new Error('明确指定 --prepare 或 --publish。');
