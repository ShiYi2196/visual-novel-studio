import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { exportSettingsSchema } from '../src/core/export-settings';
import { createProject, projectSchema } from '../src/core/model';
import { androidPasswordProblem, prepareAndroidSigning } from '../src/desktop/android-signing';
import { createSigningGrants } from '../src/desktop/android-signing-session';

const fingerprint = 'a'.repeat(64);
const passphrase = 'isolated-example';
const key = { fingerprint, passphrase, bytes: Buffer.from('test'), javaHome: 'jdk', buildTools: 'sdk' };
const file = 'private.p12';
const directory = path.resolve('isolated');

function project() {
  const exportSettings = exportSettingsSchema.parse({ platform: 'android', android: {
    signing: 'fixed', certificateSha256: fingerprint, passphrase, file, alias: 'test', grantId: 'not-for-project',
  } });
  return { ...createProject('更新测试'), exportSettings };
}

test('作品只保存签名策略和公开指纹，授权不随工程或另存副本转移', () => {
  const source = project();
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(source)));
  assert.equal(saved.exportSettings?.android.certificateSha256, fingerprint);
  assert.doesNotMatch(JSON.stringify(saved.exportSettings), /passphrase|private\.p12|alias|grantId/);
  const grants = createSigningGrants();
  const grant = grants.issue(source, directory, file, key);
  assert.equal(grants.certificate(grant.id, saved, directory), fingerprint);
  assert.equal(grants.certificate(grant.id, saved, directory + '-copy'), undefined);
  assert.equal(grants.certificate(grant.id, { ...saved, id: 'another' }, directory), undefined);
  assert.equal(grants.certificate(fingerprint, saved, directory), undefined);
  for (const change of [{ packageName: 'com.example.another' }, { signing: 'temporary' as const }, { certificateSha256: 'b'.repeat(64) }]) {
    const altered = structuredClone(source);
    Object.assign(altered.exportSettings.android, change);
    assert.equal(grants.take(grant.id, altered, directory), undefined);
  }
  const next = grants.issue(source, directory, file, key);
  grants.release(grant.id);
  assert.equal(grants.take(grant.id, source, directory), undefined);
  assert.equal(grants.take(next.id, source, directory), key);
  assert.equal(grants.take(next.id, source, directory), undefined);
  assert.throws(() => exportSettingsSchema.parse({ android: { certificateSha256: 'invalid' } }));
});

test('授权在 10 分钟后到期，过期检查不能延长有效期', context => {
  const start = Date.now();
  const clock = context.mock.method(Date, 'now', () => start);
  const source = project();
  const grants = createSigningGrants();
  const grant = grants.issue(source, directory, file, key);
  try {
    clock.mock.mockImplementation(() => start + 599999);
    assert.equal(grants.certificate(grant.id, source, directory), fingerprint);
    clock.mock.mockImplementation(() => start + 600000);
    assert.equal(grants.take(grant.id, source, directory), undefined);
  } finally { grants.release(); }
});

test('签名文件只能由作者保存在工程外，不覆盖已有文件，不接受错误扩展名或越界路径', async context => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-signing-test-'));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const projectDir = path.join(root, 'work');
  const outside = path.join(root, file);
  await fs.mkdir(projectDir);
  await fs.writeFile(outside, 'existing');
  const tools = { executable: '', template: '', javaHome: '', androidSdk: '', buildTools: '' };
  const create = (target: string) => prepareAndroidSigning({ action: 'create', passphrase, projectDir, tools, file: target });
  await assert.rejects(create(path.join(projectDir, file)), /作品目录之外/);
  await assert.rejects(create(outside), /不会覆盖/);
  await assert.rejects(create(outside + '.txt'), /本机/);
  await assert.rejects(create('../' + file), /本机/);
  await assert.rejects(create('\\\\host\\share\\file.p12'), /本机/);
  assert.equal(await fs.readFile(outside, 'utf8'), 'existing');
  assert.deepEqual(await fs.readdir(projectDir), []);
  for (const bad of ['', 'short', 'new\nline-abcd', ' '.repeat(12), 'a'.repeat(257)]) {
    assert.ok(androidPasswordProblem({ action: 'create', passphrase: bad }));
  }
  assert.equal(androidPasswordProblem({ action: 'create', passphrase }), undefined);
});
