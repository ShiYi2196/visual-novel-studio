import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { exportSettings } from '../src/core/export-settings';
import { projectSchema } from '../src/core/model';

export async function inspectWindowsRelease(directory: string, fileName: string) {
  const files = [];
  for (const [extension, signature] of [['exe', 'MZ'], ['pck', 'GDPC']]) {
    const file = path.join(directory, fileName + '.' + extension);
    const stat = await fs.lstat(file);
    assert.ok(stat.isFile() && stat.size > 128, '发布文件无效：' + file);
    const handle = await fs.open(file, 'r');
    try {
      const header = Buffer.alloc(signature.length);
      await handle.read(header, 0, header.length, 0);
      assert.equal(header.toString('ascii'), signature, file);
      files.push({ file: path.basename(file), size: stat.size });
    } finally { await handle.close(); }
  }
  return files;
}

async function verifyStandalone(fixture: string) {
  const distribution = path.join(fixture, 'distribution');
  const project = projectSchema.parse(JSON.parse(await fs.readFile(path.join(fixture, 'project/project.vns.json'), 'utf8')));
  const { fileName } = exportSettings(project);
  assert.equal(project.width, 1600);
  const picture = project.assets.find(asset => asset.name.includes('input-art'));
  assert.ok(picture);
  assert.deepEqual(await fs.readFile(path.join(fixture, 'project', picture.path)), await fs.readFile(path.join(fixture, 'input-art.png')));
  const entries = await fs.readdir(distribution);
  let directory = path.join(distribution, fileName);
  let unpacked: string | undefined;
  let archiveHash: string | undefined;
  try {
    if (!entries.includes(fileName)) {
      const archives = entries.filter(name => name.toLowerCase().endsWith('.zip'));
      assert.equal(archives.length, 1, '请提供一个 Windows 发布目录或一份 ZIP。');
      const archive = path.join(distribution, archives[0]);
      const digest = async () => createHash('sha256').update(await fs.readFile(archive)).digest('hex');
      archiveHash = await digest();
      unpacked = await fs.mkdtemp(path.join(fixture, 'standalone-'));
      const powershell = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
      await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:VNS_ARCHIVE, $env:VNS_DESTINATION)"],
        { windowsHide: true, env: { ...process.env, VNS_ARCHIVE: archive, VNS_DESTINATION: unpacked } });
      assert.equal(await digest(), archiveHash);
      directory = (await fs.readdir(unpacked)).includes(fileName + '.exe') ? unpacked : path.join(unpacked, fileName);
    }
    const files = await inspectWindowsRelease(directory, fileName);
    const checks = ['已保存工程宽度为 1600', '工程导入图片字节一致', 'Windows 程序及同名 Godot 资源包文件头有效'];
    if (archiveHash) checks.push('解压前后 ZIP 哈希一致');
    await fs.writeFile(path.join(fixture, 'standalone-report.json'), JSON.stringify({ status: 'passed', files, archiveHash, checks }, null, 2));
    console.log(fixture);
  } finally {
    if (unpacked) await fs.rm(unpacked, { recursive: true, maxRetries: 3 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await verifyStandalone(path.resolve(process.argv[2]));
