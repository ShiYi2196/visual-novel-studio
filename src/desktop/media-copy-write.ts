import { randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';

export async function writeMediaCopy(file: string, bytes: Buffer, extension: '.png' | '.wav', messages: { invalid: string; exists: string }) {
  if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== extension || /[:<>|?*\x00-\x1f]/u.test(path.basename(file))) throw new Error(messages.invalid);
  const staging = path.join(path.dirname(file), `.vns-media-${randomUUID()}.tmp`);
  const handle = await fs.open(staging, 'wx');
  try {
    try { await handle.writeFile(bytes); } finally { await handle.close(); }
    try { await fs.copyFile(staging, file, constants.COPYFILE_EXCL); }
    catch (reason) {
      if ((reason as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(messages.exists);
      throw reason;
    }
  } finally { await fs.unlink(staging); }
}
