import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

async function inspectGameFile(file: string, signature: string) {
  const stat = await fs.lstat(file);
  assert.ok(stat.isFile() && stat.size > signature.length, `缺少有效的发布文件 ${file}`);
  const handle = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(signature.length);
    await handle.read(header, 0, header.length, 0);
    assert.equal(header.toString('latin1'), signature, `发布文件格式不符 ${file}`);
    const digest = createHash('sha256');
    for await (const chunk of handle.createReadStream({ start: 0, autoClose: false })) digest.update(chunk);
    return { name: path.basename(file), size: stat.size, sha256: digest.digest('hex') };
  } finally {
    await handle.close();
  }
}

export async function verifyInstanceExport(directory: string, output: string, projectId?: string) {
  const names = (await fs.readdir(directory)).sort();
  const executableName = names.find(name => name.endsWith('.exe'));
  assert.ok(executableName, 'Godot 发布目录缺少 Windows 程序');
  const packName = path.basename(executableName, '.exe') + '.pck';
  assert.deepEqual(names, [executableName, packName], '发布目录应仅包含同名的程序和资源包');
  const executable = path.join(directory, executableName);
  const pack = path.join(directory, packName);
  const files = await Promise.all([inspectGameFile(executable, 'MZ'), inspectGameFile(pack, 'GDPC')]);
  const log = path.join(output, 'standalone-game.json');
  const report = { projectId, directory, executable, pack, files, log };
  await fs.writeFile(log, JSON.stringify(report, null, 2));
  return report;
}
