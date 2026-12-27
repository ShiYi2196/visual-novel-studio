import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { AndroidToolDirectories } from '../core/bridge';
import { findAndroidSdk, findJavaHome } from './godot-release-android-tools';
import { atomicWrite, WriteQueue } from './project-store';

const folder = z.string().min(1).max(32767).optional();
const directories = z.strictObject({ javaHome: folder, androidSdk: folder });

export function createAndroidToolSettings(userData: string, choose: (title: string) => Promise<string | null>) {
  const file = path.join(userData, 'android-tools.json');
  const queue = new WriteQueue();
  async function read(): Promise<AndroidToolDirectories> {
    try {
      return directories.parse(JSON.parse(await fs.readFile(file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw new Error('无法读取本机 Android 工具设置。请在「本机工具」恢复自动查找。');
    }
  }

  return (action: unknown) => queue.run(async (): Promise<AndroidToolDirectories> => {
    if (action === 'read') return read();
    if (action === 'reset') {
      await atomicWrite(file, '{}');
      return {};
    }
    if (action !== 'chooseJava' && action !== 'chooseSdk') throw new Error('未知的 Android 工具设置操作。');
    const current = await read();
    const selected = await choose(action === 'chooseJava' ? '选择信任的 JDK 17 或更高版本的根目录' : '选择信任的 Android SDK 根目录');
    if (!selected) return current;
    if (action === 'chooseJava') current.javaHome = await findJavaHome(selected);
    else current.androidSdk = (await findAndroidSdk([], selected)).androidSdk;
    await atomicWrite(file, JSON.stringify(directories.parse(current)));
    return current;
  });
}
