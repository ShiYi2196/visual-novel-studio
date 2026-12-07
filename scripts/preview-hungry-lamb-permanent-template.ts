import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { projectSchema } from '../src/core/model';
import { validateProject } from '../src/core/validate';
import { MAX_PROJECT_BYTES } from '../src/desktop/project-disk-revision';
import { addHungryLambVoiceSettings } from './lib/hungry-lamb-voice-settings-layout';
import { plainDirectory, readPlain, serialized, sha256 } from './lib/game-template-files';

const [output, extra] = process.argv.slice(2);
const evidence = path.resolve('artifacts/list-components-and-templates-2026-12-02');
assert.ok(output && !extra && path.isAbsolute(output) && path.relative(evidence, path.dirname(output)) === '', '用法：preview-hungry-lamb-permanent-template.ts <本轮证据根下新的独立目录绝对路径>');
const original = path.resolve(process.env.APPDATA!, 'visual-novel-studio/templates/builtin-hungry-lamb');
await plainDirectory(original);
await plainDirectory(evidence);
const readSource = () => readPlain(original, 'project.vns.json', MAX_PROJECT_BYTES);
const bytes = await readSource(), before = projectSchema.parse(JSON.parse(bytes.toString('utf8')));
const draft = structuredClone(before);
const added = addHungryLambVoiceSettings(draft);
assert.ok(added.length, '此模板已有可编辑角色音量页。');
const ready = projectSchema.parse(draft);
const fields = new Set([...Object.keys(before), ...Object.keys(ready)].filter(key => !['ui', 'schemaVersion'].includes(key)));
for (const field of fields) assert.deepEqual(ready[field as keyof typeof ready], before[field as keyof typeof before]);
const prior = validateProject(before).filter(issue => issue.severity === 'error');
const errors = validateProject(ready).filter(issue => issue.severity === 'error');
assert.deepEqual(errors, prior);
const contents = serialized(ready);
assert.ok(Buffer.byteLength(contents) <= MAX_PROJECT_BYTES);
assert.deepEqual(await readSource(), bytes);
await fs.mkdir(output);
await fs.writeFile(path.join(output, 'candidate.vns.json'), contents, { flag: 'wx' });
await fs.writeFile(path.join(output, 'changes.json'), serialized({
  source: path.join(original, 'project.vns.json'), inputSha256: sha256(bytes), candidateSha256: sha256(contents), projectId: ready.id,
  versions: [before.schemaVersion, ready.schemaVersion], mediaRecords: ready.assets.length, keptFields: [...fields], addedVoiceParts: added, errors,
}), { flag: 'wx' });
console.log(path.join(output, 'changes.json'));
