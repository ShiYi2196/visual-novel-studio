const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { app, webContents } = require('electron');

const root = path.resolve(__dirname, '../..'), dist = path.join(root, 'dist');
const profiles = path.join(root, 'artifacts/code-review-fixes-2026-11-29');
const profile = process.env.VNS_USER_DATA;
assert.ok(!process.env.VNS_DEV_URL && profile && path.isAbsolute(profile));
assert.equal(path.relative(profile, fs.realpathSync(profile)), '');
assert.match(path.relative(profiles, profile).split(path.sep).join('/'), /^(?:chunk-editor\/run-[^/]+|editor\/run-[^/]+\/workspaces)\/profile$/);
const output = path.dirname(profile), phasesFile = path.join(output, 'network-phases.jsonl');
fs.writeFileSync(phasesFile, '', { flag: 'wx' });
const windows = new Map(), contentsOwners = new Map(), sessions = new WeakMap(), requests = new Map(), errors = [];
let sessionCount = 0;
function phase(name, data = {}) {
  fs.appendFileSync(phasesFile, JSON.stringify({ at: Date.now(), name, ...data }) + '\n');
}
phase('hook-loaded', { pid: process.pid });

function identify(raw) {
  if (!raw?.startsWith('file:')) return null;
  const url = new URL(raw);
  if (url.host) return null;
  const file = path.relative(dist, fileURLToPath(url)).split(path.sep).join('/');
  return file === 'index.html' || /^assets\/[^/]+\.js$/.test(file) ? file : null;
}
function contentsId(details) {
  if (details.webContentsId > 0) return details.webContentsId;
  if (details.webContents?.id > 0) return details.webContents.id;
  try { return details.frame ? webContents.fromFrame(details.frame)?.id ?? null : null; }
  catch { return null; }
}
function navigationAt(state, at) {
  if (!state || (state.closedAt !== null && at > state.closedAt)) return null;
  return state.navigations.findLast(navigation => navigation.started <= at) ?? null;
}
function install(session) {
  if (sessions.has(session)) return sessions.get(session);
  const sessionId = ++sessionCount;
  sessions.set(session, sessionId);
  const filter = { urls: ['file:///*'] };
  session.webRequest.onBeforeRequest(filter, (details, callback) => {
    try {
      const file = identify(details.url);
      if (!file) return;
      const id = `${sessionId}:${details.id}`, started = Date.now(), owner = contentsId(details);
      if (requests.has(id)) throw new Error(`本地构建请求 ID 重复：${id} ${file}`);
      requests.set(id, { id, sessionId, file, type: details.resourceType, referrer: identify(details.referrer), contentsId: owner,
        started, beforeTimestamp: details.timestamp, finished: null, completedTimestamp: null, cache: null, status: null, failure: null });
    } catch (error) { errors.push(String(error)); }
    finally { callback({}); }
  });
  function finish(details, failed) {
    try {
      const file = identify(details.url);
      if (!file) return;
      const id = `${sessionId}:${details.id}`, item = requests.get(id);
      if (!item || item.file !== file || item.finished !== null) throw new Error(`终止事件缺少唯一对应开始请求：${id} ${file}`);
      const owner = contentsId(details);
      if (owner && item.contentsId && owner !== item.contentsId) throw new Error(`请求跨窗口：${id} ${item.contentsId} → ${owner}`);
      item.contentsId ??= owner;
      Object.assign(item, { finished: Date.now(), completedTimestamp: details.timestamp, cache: details.fromCache,
        status: details.statusCode ?? null, failure: failed ? details.error || '未知请求错误' : null });
    } catch (error) { errors.push(String(error)); }
  }
  session.webRequest.onCompleted(filter, details => finish(details, false));
  session.webRequest.onErrorOccurred(filter, details => finish(details, true));
  phase('webRequest-ready', { sessionId });
  return sessionId;
}

app.on('browser-window-created', (_event, window) => {
  assert.ok(!app.isPackaged && path.relative(root, app.getAppPath()) === '');
  const contents = window.webContents, windowId = window.id;
  phase('window-created', { windowId, contentsId: contents.id });
  const state = { windowId, contentsId: contents.id, sessionId: install(contents.session), closedAt: null, navigations: [] };
  windows.set(windowId, state); contentsOwners.set(contents.id, state);
  const start = hash => {
    const nav = { id: state.navigations.length + 1, hash, started: Date.now(), didStart: null, didFinish: null, probes: [] };
    state.navigations.push(nav); return nav;
  };
  const load = window.loadFile;
  window.loadFile = function (file, options) {
    if (path.relative(path.join(dist, 'index.html'), path.resolve(file)) === '') {
      const nav = start(options?.hash?.replace(/^#/, '') ?? '');
      phase('loadFile-called', { windowId, navigation: nav.id, hash: nav.hash });
    }
    return load.call(this, file, options);
  };
  contents.on('did-start-navigation', details => {
    if (!details.isMainFrame || details.isSameDocument || identify(details.url) !== 'index.html') return;
    const hash = new URL(details.url).hash.slice(1), last = state.navigations.at(-1);
    const nav = last && last.didStart === null && last.hash === hash ? last : start(hash);
    nav.didStart = Date.now(); phase('did-start-navigation', { windowId, navigation: nav.id, hash });
  });
  contents.on('did-finish-load', () => {
    const nav = state.navigations.at(-1);
    if (nav && identify(contents.getURL()) === 'index.html') { nav.didFinish = Date.now(); phase('did-finish-load', { windowId, navigation: nav.id }); }
  });
  contents.on('did-fail-load', (_event, code, reason, url, isMainFrame) => {
    if (!isMainFrame || identify(url) !== 'index.html') return;
    phase('did-fail-load', { windowId, code, reason }); errors.push(`窗口 ${windowId} 导航失败：${code} ${reason}`);
  });
  window.once('closed', () => { state.closedAt = Date.now(); phase('window-closed', { windowId }); });
});

function snapshot() {
  const rows = [...windows.values()].map(state => ({ ...state, records: [] }));
  const unowned = [];
  for (const request of requests.values()) {
    const owner = contentsOwners.get(request.contentsId), nav = navigationAt(owner, request.started);
    let row = rows.find(state => state.windowId === owner?.windowId), navigation = nav, attribution = 'webContents';
    if (!request.contentsId) {
      // A worker without a frame is attributable only when its actual Playwright target and navigation match uniquely.
      const matches = rows.filter(state => state.sessionId === request.sessionId && navigationAt(state, request.started)?.probes.some(probe => probe.workers.includes(request.file) || probe.workers.includes(request.referrer)));
      if (matches.length === 1) { row = matches[0]; navigation = navigationAt(row, request.started); attribution = 'playwright-worker'; }
    }
    if (!row || row.sessionId !== request.sessionId || !navigation) { unowned.push(request); continue; }
    const worker = navigation.probes.some(probe => probe.workers.includes(request.file) || probe.workers.includes(request.referrer));
    row.records.push({ ...request, navigation: navigation.id, attribution, target: worker ? 'worker' : 'page' });
  }
  return { version: 2, pid: process.pid, errors, unowned, windows: rows };
}
Object.defineProperty(globalThis, '__vnsReviewNetwork', { value: (windowId, id, probe) => {
  const state = windows.get(windowId), nav = state?.navigations.at(-1);
  assert.ok(nav && state.contentsId === id && nav.hash === probe.hash && nav.started <= probe.started, 'CDP 核对与窗口导航不匹配。');
  const previous = nav.probes.at(-1);
  if (previous?.started === probe.started) nav.probes[nav.probes.length - 1] = probe;
  else { nav.probes.push(probe); phase('playwright-script-check', { windowId, navigation: nav.id, scripts: probe.parsed.length, workers: probe.workers.length, errors: probe.errors }); }
  return snapshot();
} });
let persisted = false;
function saveEvidence() {
  if (persisted) return;
  phase('save-evidence');
  fs.writeFileSync(path.join(output, 'network-events.json'), JSON.stringify(snapshot(), null, 2), { flag: 'wx' }); persisted = true;
}
app.once('will-quit', saveEvidence);
process.once('exit', saveEvidence);
