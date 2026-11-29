import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Project } from '../core/model';
import { authorizeProjectCode, checkedRuntimePath, projectCodeRequest, readCheckedRuntimeFile, trustedReleaseBaselineDirectory } from '../desktop/runtime-extension-library';

const generated = /^(?:(?:story|screens|options)|(?:00|01)-vn-[a-z0-9-]+)\.rpyc$/;
const baselineNames = (name: string) => generated.test(name) && name !== '00-vn-native-extensions.rpyc';
type Product = { name: string; bytes: Buffer };

async function snapshot(directory: string): Promise<Product[] | undefined> {
  if (!await checkedRuntimePath(directory, 'directory', true)) return;
  const products: Product[] = [];
  let remaining = 512 * 1024 * 1024;
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (!baselineNames(entry.name)) continue;
    if (!entry.isFile() || products.length >= 128) throw new Error('存档兼容基线含链接或数量异常。');
    const bytes = await readCheckedRuntimeFile(directory, entry.name, Math.min(remaining, 128 * 1024 * 1024));
    products.push({ name: entry.name, bytes }); remaining -= bytes.length;
  }
  return products;
}

async function writeSnapshot(products: readonly Product[], directory: string) {
  if (!await checkedRuntimePath(directory, 'directory', true)) await fs.mkdir(directory, { recursive: true });
  await checkedRuntimePath(directory, 'directory');
  for (const product of products) {
    const file = path.join(directory, product.name);
    await checkedRuntimePath(file, 'file', true);
    const temporary = `${file}.${randomUUID()}.tmp`;
    const handle = await fs.open(temporary, 'wx');
    try {
      try { await handle.writeFile(product.bytes); await handle.sync(); } finally { await handle.close(); }
      await fs.rename(temporary, file);
    } finally { await fs.rm(temporary, { force: true }); }
  }
}

export async function stageReleaseBaseline(project: Project, owner: string, portable: string, oldGame: string) {
  const local = trustedReleaseBaselineDirectory(project.id, owner);
  const known = local ? await snapshot(local) : undefined;
  const products = known || await snapshot(portable);
  if (!products?.length) return;
  if (!known) await authorizeProjectCode(projectCodeRequest(project, owner, products.map(product => ({
    destination: product.name, source: path.join(portable, product.name), size: product.bytes.length, sha256: createHash('sha256').update(product.bytes).digest('hex'),
  })), 'old-game'));
  await writeSnapshot(products, oldGame);
}

export async function preserveCompiledGame(buildDir: string, baselineDir: string, local?: string): Promise<void> {
  const products = await snapshot(path.join(buildDir, 'game'));
  if (!products) throw new Error('构建产物缺失，未更新存档兼容基线。');
  if (local) await writeSnapshot(products, local);
  await writeSnapshot(products, baselineDir);
}
