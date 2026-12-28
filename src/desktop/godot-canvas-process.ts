import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { GodotCanvasFrame, GodotCanvasStamp } from '../core/godot-canvas';
import { createGodotPlayer, godotExecutable } from './godot-player';
import { GodotPreviewProcess } from './godot-preview-process';

async function readBytes(socket: Socket, length: number, signal: AbortSignal): Promise<Buffer> {
  const result = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    signal.throwIfAborted();
    const data: Buffer | null = socket.read(Math.min(length - offset, socket.readableLength || 1));
    if (data) {
      offset += data.copy(result, offset);
      continue;
    }
    if (socket.destroyed || socket.readableEnded) throw new Error('Godot 画布连接已关闭。');
    await once(socket, 'readable', { signal });
  }
  return result;
}

export async function startCanvasProcess(resources: string, development: boolean, cancelled: AbortSignal) {
  const executable = await godotExecutable(resources, development);
  cancelled.throwIfAborted();
  const host = await createGodotPlayer();
  const server = createServer();
  const disconnected = new AbortController();
  const signal = AbortSignal.any([cancelled, disconnected.signal]);
  let child: GodotPreviewProcess | undefined;
  let connection: Socket | undefined;
  const disconnect = (error: Error) => disconnected.abort(error);
  const close = async () => {
    server.close();
    connection?.destroy();
    await child?.stop();
    await host.dispose();
  };
  try {
    await host.preparePlayer(resources);
    const tool = 'godot/tools/canvas.gd';
    await fs.copyFile(path.join(resources, tool), path.join(host.player, 'canvas.gd'));
    signal.throwIfAborted();
    const startup = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    server.on('error', disconnect);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening', { signal: startup });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法连接 Godot 画布。');
    const sessionId = randomUUID();
    const args = ['--path', host.player, '--script', 'res://canvas.gd', '--audio-driver', 'Dummy', '--position', '-32000,-32000',
      '--disable-render-loop', '--max-fps', '120', '--', String(address.port), sessionId];
    server.maxConnections = 1;
    child = new GodotPreviewProcess(executable, args, host.root);
    let detail = '';
    child.listen({
      line: line => { if (/ERROR|Error/.test(line)) detail = line.slice(0, 300); },
      failed: message => disconnect(new Error(message)),
      closed: () => disconnect(new Error(detail || 'Godot 画布进程已结束。')),
    });
    const [socket] = await once(server, 'connection', { signal: startup }) as [Socket];
    connection = socket;
    server.close();
    socket.setNoDelay();
    socket.on('error', disconnect);
    socket.on('close', () => disconnect(new Error(detail || 'Godot 画布连接已断开。')));
    const handshake = await readBytes(socket, sessionId.length, startup);
    if (handshake.toString() !== sessionId) throw new Error('Godot 画布会话校验失败。');
    const processId = child.pid!;
    async function draw(stamp: GodotCanvasStamp, payload: object, width: number, height: number): Promise<GodotCanvasFrame> {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
      deadline.throwIfAborted();
      const request = Buffer.from(JSON.stringify({ ...payload, ...stamp, sessionId }));
      const size = Buffer.alloc(4);
      size.writeUInt32LE(request.length);
      socket.write(Buffer.concat([size, request]));
      // Godot 的 put_utf8_string 使用小端字节长度。像素保持 RGBA，避免逐帧文件与 PNG 编码。
      const headerSize = (await readBytes(socket, 4, deadline)).readUInt32LE();
      if (!headerSize || headerSize > 4096) throw new Error('Godot 画布帧头无效。');
      const header = JSON.parse((await readBytes(socket, headerSize, deadline)).toString());
      if (header.sessionId !== sessionId || header.revision !== stamp.revision || header.pageId !== stamp.pageId
        || header.width !== width || header.height !== height) throw new Error('Godot 画布返回了过期或尺寸不符的画面。');
      const pixels = await readBytes(socket, width * height * 4, deadline);
      return { ...stamp, width, height, processId, pixels, mounted: header.mounted, updated: header.updated, animated: header.animated === true };
    }
    return { root: host.root, draw, close };
  } catch (error) {
    await close();
    throw signal.reason ?? error;
  }
}
