import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BrowserWindow, MessageBoxOptions, OpenDialogOptions, SaveDialogOptions } from 'electron';
import type { ElectronApplication } from '@playwright/test';
import type { ReviewDesktopContext } from './review-desktop-context';

type DialogChoice = { kind: 'message'; button: string; title: string; hold?: boolean } | { kind: 'open' | 'save'; path: string | null };
type DialogRecord = { kind: DialogChoice['kind']; title: string; at: number; owner: number | null; message?: string; detail?: string; buttons?: string[]; selected?: string | null; unexpected?: string };
type DialogGlobals = typeof globalThis & { reviewDialogQueue: DialogChoice[]; releaseReviewDialog?: () => void };

export async function reviewDialogs(context: Pick<ReviewDesktopContext, 'app' | 'page' | 'output' | 'fixtureDirectory'>) {
  const { app, page, output, fixtureDirectory } = context;
  const handle = await app.browserWindow(page);
  const mainId = await handle.evaluate(window => window.id).finally(() => handle.dispose());
  const log = path.join(output, 'native-dialogs.jsonl');
  await app.evaluate(({ dialog }, { log, mainId }) => {
    const queue: DialogChoice[] = [];
    (globalThis as DialogGlobals).reviewDialogQueue = queue;
    const record = (entry: DialogRecord) => process.getBuiltinModule('fs').appendFileSync(log, JSON.stringify(entry) + '\n');
    const ownerId = (args: unknown[]) => args.length > 1 ? (args[0] as BrowserWindow | undefined)?.id ?? null : null;
    dialog.showMessageBox = (async (...args: unknown[]) => {
      const options = args.at(-1) as MessageBoxOptions, buttons = options.buttons ?? ['OK'];
      const choice = queue[0]?.kind === 'message' ? queue[0] : undefined;
      const selected = choice ? buttons.indexOf(choice.button) : -1;
      const owner = ownerId(args), ok = selected >= 0 && choice?.title === options.title && owner === mainId;
      if (ok) queue.shift();
      const response = ok ? selected : options.cancelId ?? buttons.length - 1;
      record({ kind: 'message', title: options.title ?? '', message: options.message, detail: options.detail, at: Date.now(), owner, buttons, selected: buttons[response], ...(!ok && { unexpected: '未预设此窗口的问题或选项' }) });
      if (ok && choice?.hold) await new Promise<void>(resolve => { (globalThis as DialogGlobals).releaseReviewDialog = resolve; });
      return { response, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
    const choose = (kind: 'open' | 'save', args: unknown[]) => {
      const options = args.at(-1) as OpenDialogOptions | SaveDialogOptions, owner = ownerId(args), choice = queue[0]?.kind === 'message' ? undefined : queue[0];
      const ok = choice?.kind === kind && owner === mainId;
      if (ok) queue.shift();
      const selected = ok ? choice?.path ?? null : null;
      record({ kind, title: options.title ?? '', at: Date.now(), owner, selected, ...(!ok && { unexpected: '未预设此文件选择器' }) });
      return selected;
    };
    dialog.showOpenDialog = (async (...args: unknown[]) => { const selected = choose('open', args); return { canceled: !selected, filePaths: selected ? [selected] : [] }; }) as typeof dialog.showOpenDialog;
    dialog.showSaveDialog = (async (...args: unknown[]) => { const selected = choose('save', args); return { canceled: !selected, filePath: selected ?? '' }; }) as typeof dialog.showSaveDialog;
  }, { log, mainId });
  return {
    queue: async (...choices: DialogChoice[]) => {
      for (const choice of choices) if (choice.kind !== 'message' && choice.path) {
        const relative = path.relative(fixtureDirectory, choice.path);
        assert.ok(path.isAbsolute(choice.path) && relative && !relative.startsWith('..') && !path.isAbsolute(relative), '原生文件选择仅允许本组隔离夹具：' + choice.path);
      }
      await app.evaluate((_electron, choices) => { (globalThis as DialogGlobals).reviewDialogQueue.push(...choices); }, choices);
    },
    records: async (): Promise<DialogRecord[]> => {
      const data = await fs.readFile(log, 'utf8').catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return ''; throw error; });
      return data.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    },
    release: () => app.evaluate(() => {
      const state = globalThis as DialogGlobals;
      if (!state.releaseReviewDialog) throw new Error('本组没有待回答的对话框。');
      setImmediate(state.releaseReviewDialog); delete state.releaseReviewDialog;
    }),
  };
}

export async function requestReviewClose(app: ElectronApplication, mainId: number) {
  await app.evaluate(({ BrowserWindow }, id) => {
    const main = BrowserWindow.fromId(id);
    if (!main || main.webContents.getURL().includes('#')) throw new Error('未找到本轮主窗口。');
    setImmediate(() => main.close());
  }, mainId);
}
