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
  const host = await createGodotPlayer('canvas');
  const server = createServer();
  const disconnected = new AbortController();
  const signal = AbortSignal.any([cancelled, disconnected.signal]);
  let child: GodotPreviewProcess | undefined;
  let connection: Socket | undefined;
  const disconnect = (error: Error) => disconnected.abort(error);
  const close = async () => {
    server.close();
    connection?.destroy();
    try { await child?.stop(); }
    finally { await host.dispose(); }
  };
  try {
    await host.preparePlayer(resources);
    for (const script of ['canvas.gd', 'canvas_story.gd']) {
      await fs.copyFile(path.join(resources, 'godot/tools', script), path.join(host.player, script));
    }
    signal.throwIfAborted();
    const startup = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
    server.on('error', disconnect);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening', { signal: startup });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('无法连接 Godot 画布。');
    const sessionId = randomUUID();
    // 主窗口只负责驱动事件，作品始终在原分辨率的 SubViewport 中绘制。
    const args = ['--path', host.player, '--script', 'res://canvas.gd', '--audio-driver', 'Dummy', '--position', '-32000,-32000',
      '--resolution', '64x64', '--disable-vsync',
      '--disable-render-loop', '--max-fps', '240', '--', String(address.port), sessionId];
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
    // 同一进程可先后服务不同视图。连接序号始终递增，视图的修订号各自从头开始。
    let sequence = 0;
    async function draw(stamp: GodotCanvasStamp, payload: object, width: number, height: number): Promise<GodotCanvasFrame> {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
      deadline.throwIfAborted();
      const target = stamp.kind === 'story'
        ? { kind: stamp.kind, targetId: stamp.targetId, lineId: stamp.lineId, time: stamp.time }
        : { pageId: stamp.pageId };
      const wireStamp = { ...stamp, revision: ++sequence };
      const request = Buffer.from(JSON.stringify({ ...payload, ...target, sessionId, revision: wireStamp.revision }));
      const size = Buffer.alloc(4);
      size.writeUInt32LE(request.length);
      try {
        socket.write(Buffer.concat([size, request]));
        const frame = await readCanvasFrame(socket, sessionId, wireStamp, width, height, processId, deadline);
        return { ...frame, revision: stamp.revision };
      } catch (error) {
        if (error instanceof GodotCanvasStoryError) throw error;
        // 帧头或像素读取失败后，当前 TCP 流无法确定下一帧的边界。
        const reason = error instanceof Error ? error : new Error(String(error));
        disconnect(reason);
        socket.destroy();
        throw reason;
      }
    }
    return { root: host.root, host, draw, close, get disconnected() { return disconnected.signal.aborted; } };
  } catch (error) {
    await close();
    throw signal.reason ?? error;
  }
}

export class GodotCanvasStoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GodotCanvasStoryError';
  }
}

export async function readCanvasFrame(socket: Socket, sessionId: string, stamp: GodotCanvasStamp, width: number, height: number,
  processId: number, signal: AbortSignal): Promise<GodotCanvasFrame> {
  // Godot 的 put_utf8_string 使用小端字节长度。像素保持 RGBA，避免逐帧文件与 PNG 编码。
  const headerSize = (await readBytes(socket, 4, signal)).readUInt32LE();
  if (!headerSize || headerSize > 4096) throw new Error('Godot 画布帧头无效。');
  const header: Record<string, unknown> | null = JSON.parse((await readBytes(socket, headerSize, signal)).toString());
  const matches = stamp.kind === 'story'
    ? header?.kind === 'story' && header.targetId === stamp.targetId && header.lineId === stamp.lineId
    : (header?.kind === undefined || header.kind === 'page') && header?.pageId === stamp.pageId;
  if (!header || !matches || header.sessionId !== sessionId || header.revision !== stamp.revision) {
    throw new Error('Godot 画布返回了过期或尺寸不符的画面。');
  }
  if (stamp.kind === 'story') {
    if (typeof header.time !== 'number' || !Number.isFinite(header.time) || Math.abs(header.time - stamp.time) > 0.001) {
      throw new Error('Godot 剧情画布返回了不匹配的时间。');
    }
  }
  if (typeof header.error === 'string' && header.error.length) throw new GodotCanvasStoryError(header.error);
  if (stamp.kind === 'story') {
    if (header.reachedNode !== stamp.targetId || stamp.lineId !== undefined && header.reachedLine !== stamp.lineId) {
      throw new Error('Godot 剧情画布未到达请求的节点或台词。');
    }
  }
  if (header.width !== width || header.height !== height) throw new Error('Godot 画布返回了过期或尺寸不符的画面。');
  const pixels = await readBytes(socket, width * height * 4, signal);
  return { ...stamp, width, height, processId, pixels, mounted: header.mounted === true,
    updated: typeof header.updated === 'number' && Number.isSafeInteger(header.updated) ? Math.max(0, header.updated) : 0,
    animated: header.animated === true };
}
