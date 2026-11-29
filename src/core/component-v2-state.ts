export const componentMessageBudget = 256;
export const componentTimerBudget = 4096;
export const componentValueDepthLimit = 8;

export type ComponentRuntimeValue = string | number | boolean | null | ComponentRuntimeValue[] | { [key: string]: ComponentRuntimeValue };
export interface ComponentRuntimeIdentity { pageId: string; pageToken: string | number; hostId: string; mountId: string }
export interface ComponentRuntimeTimer { elapsed: number; count: number; interval: number; running: boolean }
export interface ComponentRuntimeInstance {
  identity: ComponentRuntimeIdentity;
  graphId: string;
  state: Record<string, ComponentRuntimeValue>;
  timers: Record<string, ComponentRuntimeTimer>;
  epoch: number;
  active: boolean;
}
export interface ComponentRuntimeMessage {
  sequence: number;
  pageId: string;
  pageToken: string | number;
  name: string;
  payload: ComponentRuntimeValue;
  sender?: { hostId: string; mountId: string };
}
export interface ComponentRuntimeSnapshot {
  instances: Record<string, ComponentRuntimeInstance>;
  messages: ComponentRuntimeMessage[];
  messageSerial: number;
}
export interface ComponentTimerDelivery { identity: ComponentRuntimeIdentity; eventId: string; count: number; elapsed: number }
export type ComponentRuntimeLease = ComponentRuntimeIdentity & { epoch: number };

export const componentRuntimeKey = (identity: ComponentRuntimeIdentity) => JSON.stringify([identity.pageId, identity.pageToken, identity.hostId, identity.mountId]);
export const createComponentRuntimeSnapshot = (): ComponentRuntimeSnapshot => ({ instances: {}, messages: [], messageSerial: 0 });

export function validComponentRuntimeValue(value: unknown, depth = 0): value is ComponentRuntimeValue {
  if (depth > componentValueDepthLimit) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return value.length <= 32768;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 1024 && value.every(item => validComponentRuntimeValue(item, depth + 1));
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return false;
  const entries = Object.entries(value);
  return entries.length <= 128 && entries.every(([key, item]) => /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) && !['constructor', 'prototype', '__proto__'].includes(key) && validComponentRuntimeValue(item, depth + 1));
}

export function copyComponentRuntimeValue<Value extends ComponentRuntimeValue>(value: Value): Value {
  if (!validComponentRuntimeValue(value)) throw new Error('组件状态或消息包含不可保存的值。');
  return structuredClone(value);
}

export function mountComponentRuntime(snapshot: ComponentRuntimeSnapshot, identity: ComponentRuntimeIdentity, graphId: string, state: Record<string, ComponentRuntimeValue>, timers: Record<string, number> = {}, active = true): ComponentRuntimeSnapshot {
  const key = componentRuntimeKey(identity), previous = snapshot.instances[key];
  if (previous?.graphId === graphId) return snapshot;
  const initial = copyComponentRuntimeValue(state);
  const timerValues = Object.fromEntries(Object.entries(timers).map(([eventId, interval]) => {
    if (!Number.isFinite(interval) || interval < .01 || interval > 86400) throw new Error('组件定时事件间隔须为 0.01 至 86400 秒。');
    return [eventId, { elapsed: 0, count: 0, interval, running: false }];
  }));
  return { ...snapshot, instances: { ...snapshot.instances, [key]: { identity: { ...identity }, graphId, state: initial, timers: timerValues, epoch: (previous?.epoch ?? 0) + 1, active } } };
}

export function componentRuntimeLease(snapshot: ComponentRuntimeSnapshot, identity: ComponentRuntimeIdentity): ComponentRuntimeLease | undefined {
  const instance = snapshot.instances[componentRuntimeKey(identity)];
  return instance?.active ? { ...identity, epoch: instance.epoch } : undefined;
}

export function componentRuntimeLeaseAlive(snapshot: ComponentRuntimeSnapshot, lease: ComponentRuntimeLease | undefined): boolean {
  if (!lease) return false;
  const instance = snapshot.instances[componentRuntimeKey(lease)];
  return !!instance?.active && instance.epoch === lease.epoch;
}

export function setComponentRuntimeActive(snapshot: ComponentRuntimeSnapshot, identity: ComponentRuntimeIdentity, active: boolean): ComponentRuntimeSnapshot {
  const key = componentRuntimeKey(identity), instance = snapshot.instances[key];
  if (!instance || instance.active === active) return snapshot;
  const timers = Object.fromEntries(Object.entries(instance.timers).map(([eventId, timer]) => [eventId, { ...timer, running: false }]));
  return { ...snapshot, instances: { ...snapshot.instances, [key]: { ...instance, active, epoch: instance.epoch + 1, timers } } };
}

export function setComponentRuntimeState(snapshot: ComponentRuntimeSnapshot, lease: ComponentRuntimeLease, changes: Record<string, ComponentRuntimeValue>, accept: (name: string, value: ComponentRuntimeValue) => boolean): ComponentRuntimeSnapshot {
  if (!componentRuntimeLeaseAlive(snapshot, lease)) throw new Error('组件实例已停用或关闭，状态写入已取消。');
  const key = componentRuntimeKey(lease), instance = snapshot.instances[key];
  const copied = copyComponentRuntimeValue(changes);
  for (const [name, value] of Object.entries(copied)) if (!Object.hasOwn(instance.state, name) || !accept(name, value)) throw new Error('组件私有状态“' + name + '”不存在或值无效。');
  return { ...snapshot, instances: { ...snapshot.instances, [key]: { ...instance, state: { ...instance.state, ...copied } } } };
}

export function closeComponentRuntimePage(snapshot: ComponentRuntimeSnapshot, pageId: string, pageToken: string | number): ComponentRuntimeSnapshot {
  const belongs = (identity: { pageId: string; pageToken: string | number }) => identity.pageId === pageId && identity.pageToken === pageToken;
  return { ...snapshot, instances: Object.fromEntries(Object.entries(snapshot.instances).filter(([, instance]) => !belongs(instance.identity))), messages: snapshot.messages.filter(message => !belongs(message)) };
}

export function enqueueComponentRuntimeMessage(snapshot: ComponentRuntimeSnapshot, pageId: string, pageToken: string | number, name: string, payload: ComponentRuntimeValue, sender?: ComponentRuntimeLease): ComponentRuntimeSnapshot {
  if (name.length > 120 || !/^[\p{L}\p{N}_:.-]+$/u.test(name)) throw new Error('组件消息名称只能包含文字、数字、下划线、冒号、点或连字符，最长 120 个字符。');
  if (sender && (!componentRuntimeLeaseAlive(snapshot, sender) || sender.pageId !== pageId || sender.pageToken !== pageToken)) throw new Error('消息发送组件已停用或关闭。');
  if (snapshot.messages.length >= componentMessageBudget) throw new Error('组件消息队列超过 256 条，本次发布已取消。');
  const sequence = snapshot.messageSerial + 1;
  const message: ComponentRuntimeMessage = { sequence, pageId, pageToken, name, payload: copyComponentRuntimeValue(payload), ...(sender ? { sender: { hostId: sender.hostId, mountId: sender.mountId } } : {}) };
  return { ...snapshot, messageSerial: sequence, messages: [...snapshot.messages, message] };
}

export function shiftComponentRuntimeMessage(snapshot: ComponentRuntimeSnapshot): { snapshot: ComponentRuntimeSnapshot; message?: ComponentRuntimeMessage } {
  if (!snapshot.messages.length) return { snapshot };
  return { snapshot: { ...snapshot, messages: snapshot.messages.slice(1) }, message: snapshot.messages[0] };
}

export function advanceComponentRuntimeTimers(snapshot: ComponentRuntimeSnapshot, seconds: number, presented: (identity: ComponentRuntimeIdentity) => boolean): { snapshot: ComponentRuntimeSnapshot; deliveries: ComponentTimerDelivery[] } {
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error('组件计时增量必须为非负有限秒数。');
  if (seconds === 0) return { snapshot, deliveries: [] };
  const deliveries: ComponentTimerDelivery[] = [];
  let instances = snapshot.instances;
  for (const [key, instance] of Object.entries(snapshot.instances)) {
    if (!instance.active || !Object.keys(instance.timers).length || !presented(instance.identity)) continue;
    const timers: Record<string, ComponentRuntimeTimer> = {};
    for (const [eventId, timer] of Object.entries(instance.timers)) {
      const elapsed = timer.elapsed + seconds, due = Math.floor((elapsed + 1e-9) / timer.interval), count = Math.max(timer.count, due);
      const fire = !timer.running && count > timer.count;
      if (fire) {
        if (deliveries.length >= componentTimerBudget) throw new Error('组件定时事件超过本次执行预算。');
        deliveries.push({ identity: { ...instance.identity }, eventId, count, elapsed });
      }
      timers[eventId] = { ...timer, elapsed, count, running: timer.running || fire };
    }
    if (instances === snapshot.instances) instances = { ...instances };
    instances[key] = { ...instance, timers };
  }
  return { snapshot: instances === snapshot.instances ? snapshot : { ...snapshot, instances }, deliveries };
}

export function finishComponentRuntimeTimer(snapshot: ComponentRuntimeSnapshot, lease: ComponentRuntimeLease, eventId: string): ComponentRuntimeSnapshot {
  if (!componentRuntimeLeaseAlive(snapshot, lease)) return snapshot;
  const key = componentRuntimeKey(lease), instance = snapshot.instances[key], timer = instance.timers[eventId];
  if (!timer?.running) return snapshot;
  return { ...snapshot, instances: { ...snapshot.instances, [key]: { ...instance, timers: { ...instance.timers, [eventId]: { ...timer, running: false } } } } };
}

export function nextComponentRuntimeTimer(snapshot: ComponentRuntimeSnapshot, presented: (identity: ComponentRuntimeIdentity) => boolean): number {
  let next = Infinity;
  for (const instance of Object.values(snapshot.instances)) if (instance.active && presented(instance.identity)) for (const timer of Object.values(instance.timers)) {
    if (!timer.running) next = Math.min(next, Math.max(0, (timer.count + 1) * timer.interval - timer.elapsed));
  }
  return next;
}
