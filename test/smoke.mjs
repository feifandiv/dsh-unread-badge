/**
 * 离线冒烟：不启动 DSH，用桩模拟宿主，跑一遍 client.js 的 apply。
 * 用法：node test/smoke.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'client.js'), 'utf8');

// ── 最小 DOM ──────────────────────────────────────────────────────
function element(tag) {
  return {
    tagName: tag,
    children: [],
    attrs: new Map(),
    style: {},
    parentNode: null,
    setAttribute(name, value) { this.attrs.set(name, String(value)); },
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; },
    hasAttribute(name) { return this.attrs.has(name); },
    removeAttribute(name) { this.attrs.delete(name); },
    appendChild(node) { node.parentNode = this; this.children.push(node); return node; },
    insertBefore(node, before) {
      const index = this.children.indexOf(before);
      node.parentNode = this;
      if (index < 0) this.children.push(node);
      else this.children.splice(index, 0, node);
      return node;
    },
    remove() {
      if (this.parentNode === null) return;
      const list = this.parentNode.children;
      const index = list.indexOf(this);
      if (index >= 0) list.splice(index, 1);
      this.parentNode = null;
    },
    get lastElementChild() { return this.children.length > 0 ? this.children[this.children.length - 1] : null; },
  };
}

const rows = [];
const document = {
  documentElement: element('html'),
  head: element('head'),
  body: element('body'),
  createElement: element,
  querySelectorAll(selector) {
    if (selector === '[data-row-key^="workspace:"]') return rows;
    if (selector === '[data-dsh-unread-dot]') return rows.flatMap((row) => row.children.filter((c) => c.hasAttribute('data-dsh-unread-dot')));
    return [];
  },
};

const badges = [];
const navigator = {
  setAppBadge(value) { badges.push(['set', value]); },
  clearAppBadge() { badges.push(['clear']); },
};

const storage = new Map();
const registrations = [];
const rafQueue = [];
/** 浏览器里 rAF 是下一帧才跑；测试里手动把队列放掉，行为才和真实一致。 */
function flushRaf() {
  const queue = rafQueue.splice(0, rafQueue.length);
  for (const fn of queue) fn();
}
const window = {
  __ModuleLoader__: { load(def) { loaded = def; } },
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, v),
  },
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
  setInterval() { return 1; },
  clearInterval() {},
  addEventListener() {},
  removeEventListener() {},
  Notification: { permission: 'granted' },
};

let loaded = null;
const warnings = [];
const sandbox = {
  window, document, navigator, console: { ...console, warn: (...args) => warnings.push(args) },
  MutationObserver: class { observe() {} disconnect() {} },
  requestAnimationFrame: window.requestAnimationFrame,
  setInterval: window.setInterval,
  clearInterval: window.clearInterval,
  localStorage: window.localStorage,
  Math, Date, Map, Set, Array, Object, JSON, String, Number, Boolean, Error, Promise,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'client.js' });

const React = { createElement: (type, props, ...children) => ({ type, props, children }) };
const mod = loaded.factory((name) => (name === 'react' ? React : {}));

// ── 宿主桩 ────────────────────────────────────────────────────────
function store(initial) {
  let snapshot = initial;
  const subs = new Set();
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    update(next) { snapshot = next; for (const fn of subs) fn(); },
  };
}

const status = store(new Map());
const list = store({
  phase: 'ready',
  ids: ['s1', 's2', 's3'],
  byId: {
    s1: { id: 's1', title: '完成未读', running: false, retainedBy: { mainView: 0 } },
    s2: { id: 's2', title: '出错', running: false, retainedBy: { mainView: 0 } },
    s3: { id: 's3', title: '在跑', running: true, retainedBy: { mainView: 1 } },
  },
});
const workspaces = store({
  phase: 'ready',
  items: [
    { workspaceId: 'ws-a', title: 'A', sessionIds: ['s1'] },
    { workspaceId: 'ws-b', title: 'B', sessionIds: ['s2', 's3'] },
  ],
});

status.update(new Map([
  ['s1', { running: false, completionUnread: true }],
  ['s2', { running: false, completionUnread: false }],
  ['s3', { running: true, completionUnread: false }],
]));

// 两行工作区 + 一行动作按钮，模拟真实 DOM 结构
for (const key of ['ws-a', 'ws-b']) {
  const row = element('div');
  row.setAttribute('data-row-key', 'workspace:' + key);
  row.appendChild(element('span'));      // folder icon
  row.appendChild(element('span'));      // chevron
  row.appendChild(element('span'));      // projectText
  row.appendChild(element('span'));      // rowActions
  rows.push(row);
}

let errorHandler = null;
const ctx = {
  sessions: { list },
  uiSession: {
    get sessionStatus() {
      if (!mod.inject.includes('uiSession') || !mod.inject.includes('uiSession.sessionStatus')) {
        throw new Error('sessionStatus injection denied');
      }
      return status;
    },
  },
  uiWorkspace: { workspaces: { list: workspaces } },
  locale: { register: () => () => {}, bind: () => (key) => key },
  slots: {
    inject: (name, fn) => fn(),
    register: (spec) => { registrations.push(spec.name + ':' + spec.id); return () => {}; },
  },
  get: (name) => (name === 'remote' ? { $on: (event, handler) => { if (event === 'api-session/error') errorHandler = handler; return () => {}; } } : undefined),
  effect(fn) { const dispose = fn(); return dispose; },
};

mod.apply(ctx);
flushRaf();

function assert(condition, message) {
  if (!condition) { console.error('✗ ' + message); process.exitCode = 1; }
  else console.log('✓ ' + message);
}

const dotA = rows[0].children.find((c) => c.hasAttribute('data-dsh-unread-dot'));
const dotB = rows[1].children.find((c) => c.hasAttribute('data-dsh-unread-dot'));

assert(mod.inject.join(',') === 'sessions,uiSession,uiSession.sessionStatus,uiWorkspace,locale,slots', 'inject 列表包含 sessionStatus');
assert(registrations.includes('sidebar.footer.action:unreadBadge'), '注册进侧栏底部 footer.action');
assert(registrations.includes('shell.overlay:unreadBadge.float'), '注册进 shell.overlay 悬浮层');
assert(registrations.includes('settings.general.item:unreadBadge'), '注册设置项');
assert(dotA !== undefined, 'ws-a 行插入了点');
assert(dotA.getAttribute('data-tone') === 'unread', 'ws-a 是绿色未读点');
assert(dotB !== undefined && dotB.getAttribute('data-tone') === 'running', 'ws-b 是没有未读时的蓝色运行点');
assert(badges.length === 1 && badges[0][0] === 'set' && badges[0][1] === 1, 'Dock 角标 = 1（只有 s1 未读）');
assert(window.__dshUnreadBadge.state().badgeCount === 1, 'completionUnread 计入调试口角标');

// 只变更状态 store，验证订阅能立即驱动角标。
status.update(new Map([...status.getSnapshot(), ['s2', { running: false, completionUnread: true }]]));
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 2, '仅 sessionStatus 更新 → 角标 2');
status.update(new Map([...status.getSnapshot(), ['s2', { running: false, completionUnread: false }]]));
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 1, '仅 sessionStatus 清除未读 → 角标 1');

// 一次失败：s2 出错 → 红色 + 角标 2
errorHandler('s2', '模型调用失败');
flushRaf();
const dotB2 = rows[1].children.find((c) => c.hasAttribute('data-dsh-unread-dot'));
assert(dotB2.getAttribute('data-tone') === 'error', 's2 出错后 ws-b 变红');
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 2, '出错计入角标 → 2');
status.update(new Map([...status.getSnapshot(), ['s2', { running: false, completionUnread: true, pendingInteraction: { kind: 'approval' } }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2 && badges.at(-1)[1] === 2, '同一会话出错、未读且待审批，只计一次');
status.update(new Map([...status.getSnapshot(), ['s2', { running: false, completionUnread: false }]]));

// 打开 s1（retainedBy.mainView 变 1）+ 宿主清掉未读 → 角标回落
list.update({
  phase: 'ready',
  ids: ['s1', 's2', 's3'],
  byId: {
    s1: { id: 's1', title: '完成未读', running: false, retainedBy: { mainView: 1 } },
    s2: { id: 's2', title: '出错', running: false, retainedBy: { mainView: 1 } },
    s3: { id: 's3', title: '在跑', running: true, retainedBy: { mainView: 1 } },
  },
});
status.update(new Map([
  ['s1', { running: false, completionUnread: false }],
  ['s2', { running: false, completionUnread: false }],
  ['s3', { running: true, completionUnread: false }],
]));
flushRaf();
assert(badges.at(-1)[0] === 'clear', '全部读掉后角标清空');

const tasks = window.__dshUnreadBadge.tasks();
assert(tasks.counts.done === 0 && tasks.counts.running === 1, '任务快照：读掉后只剩运行中');

// 历史：s1 是最近看过、又不在任何活动分组里的会话 → 只它一条进历史
const historyGroup = tasks.groups.find((group) => group.key === 'history');
assert(historyGroup !== undefined && historyGroup.count === 1, '出现历史分组');
assert(historyGroup.items[0].id === 's1' && historyGroup.items[0].state === 'recent', '历史里是刚看过的 s1');
assert(window.__dshUnreadBadge.state().recent.length === 2, '历史最多留 2 条（s1 + 正在跑的 s3）');
window.__dshUnreadBadge.forget('s1');
const afterForget = window.__dshUnreadBadge.tasks();
assert(afterForget.groups.every((group) => group.key !== 'history'), '手动隐藏后历史分组消失');
assert(window.__dshUnreadBadge.state().recent.length === 1, '隐藏会写回本地历史');

// 卡住（提问也算）→ 归到 blocked，并且不再算进 running
status.update(new Map([
  ['s1', { running: true, completionUnread: false }],
  ['s2', { running: true, completionUnread: false, pendingInteraction: { kind: 'question' } }],
  ['s3', { running: true, completionUnread: false }],
]));
flushRaf();
const blocked = window.__dshUnreadBadge.tasks();
assert(blocked.counts.blocked === 1, '提问计入卡住');
assert(blocked.groups[0].key === 'blocked', '卡住排在分组第一位');
assert(blocked.groups[0].items[0].title === '出错', '卡住项标题正确');

const state = window.__dshUnreadBadge.state();
assert(state.badgeCount === 1 && state.errors.length === 0, '待回答计入调试口角标');
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 1, '待回答计入 Dock 角标');

status.update(new Map([...status.getSnapshot(), ['s2', { running: true, completionUnread: false, pendingInteraction: { kind: 'approval' } }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 1, '待审批计入角标');
assert(window.__dshUnreadBadge.tasks().counts.blocked === 1, '待审批仍归入卡住组');

status.update(new Map([...status.getSnapshot(), ['s1', { running: true, completionUnread: false, pendingInteraction: { kind: 'custom-channel' } }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2 && badges.at(-1)[1] === 2, '自定义 kind 也计入角标');
assert(window.__dshUnreadBadge.state().workspaces.every((ws) => ws.unread === 0), '挂起交互不增加工作区未读数');
assert(window.__dshUnreadBadge.tasks().counts.blocked === 1 && window.__dshUnreadBadge.tasks().counts.running === 2, '自定义 kind 保持现有任务分组');

status.update(new Map([...status.getSnapshot(), ['s1', { running: true, completionUnread: true, pendingInteraction: { kind: 'custom-channel' } }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2 && badges.at(-1)[1] === 2, '同一会话挂起且未读，只计一次');
assert(window.__dshUnreadBadge.state().workspaces.find((ws) => ws.key === 'ws-a').unread === 1, '工作区未读数仍反映完成未读');

status.update(new Map([...status.getSnapshot(), ['s1', { running: true, completionUnread: false, pendingInteraction: { kind: 'custom-channel' } }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2, '清除未读后仍有挂起交互，角标不减');
status.update(new Map([...status.getSnapshot(), ['s2', { running: true, completionUnread: false, pendingInteraction: null }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 1 && badges.at(-1)[1] === 1, '清除待审批后角标减回 1');
status.update(new Map([...status.getSnapshot(), ['s1', { running: true, completionUnread: false }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 0 && badges.at(-1)[0] === 'clear', '全部挂起交互清除后角标清空');
assert(window.__dshUnreadBadge.tasks().counts.running === 3, '交互清除后恢复运行组');

// ── 0.3.1 A：跑完先进「完成」，查看后才转历史 ──────────────────────
// 宿主会清掉主视图那个会话的 completionUnread，所以"跑完"不能只看 unread。
list.update({
  phase: 'ready',
  ids: ['s5'],
  byId: { s5: { id: 's5', title: '刚跑完', running: true, retainedBy: { mainView: 0 } } },
});
status.update(new Map([['s5', { running: true, completionUnread: false }]]));
flushRaf();
assert(window.__dshUnreadBadge.tasks().counts.running === 1, 's5 在跑 → 进行中');

list.update({
  phase: 'ready',
  ids: ['s5'],
  byId: { s5: { id: 's5', title: '刚跑完', running: false, retainedBy: { mainView: 0 } } },
});
status.update(new Map([['s5', { running: false, completionUnread: false }]]));
flushRaf();
const finishedSnap = window.__dshUnreadBadge.tasks();
const finishedGroup = finishedSnap.groups.find((group) => group.key === 'done');
assert(finishedSnap.counts.done === 1 && finishedGroup.items[0].id === 's5', '跑完（unread=false）→ 进完成组');
assert(window.__dshUnreadBadge.state().badgeCount === 0, '「刚跑完」不混进 Dock 角标');
assert((window.localStorage.getItem('dsh-unread-badge:finished') || '').includes('s5'), '「刚跑完」落盘');

list.update({
  phase: 'ready',
  ids: ['s5'],
  byId: { s5: { id: 's5', title: '刚跑完', running: false, retainedBy: { mainView: 1 } } },
});
flushRaf();
const afterOpen = window.__dshUnreadBadge.tasks();
assert(afterOpen.counts.done === 0, '查看后离开完成组');
assert(window.__dshUnreadBadge.state().finished.length === 0, '查看后清掉「刚跑完」记录');
const openedHistory = afterOpen.groups.find((group) => group.key === 'history');
assert(openedHistory !== undefined && openedHistory.items.some((item) => item.id === 's5'), '查看后转进历史');

// "正看着它跑完"的会话：先留在完成，离开后再回来才清。
list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: true, retainedBy: { mainView: 1 } } },
});
status.update(new Map([['s6', { running: true, completionUnread: false }]]));
flushRaf();
list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: false, retainedBy: { mainView: 1 } } },
});
status.update(new Map([['s6', { running: false, completionUnread: false }]]));
flushRaf();
const watching = window.__dshUnreadBadge.tasks();
assert(watching.counts.done === 1 && watching.groups.find((group) => group.key === 'done').items[0].id === 's6',
  '正看着跑完 → 仍进完成组');

list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: false, retainedBy: { mainView: 0 } } },
});
flushRaf();
assert(window.__dshUnreadBadge.tasks().counts.done === 1, '离开后完成组还在');

list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: false, retainedBy: { mainView: 1 } } },
});
flushRaf();
const returned = window.__dshUnreadBadge.tasks();
assert(returned.counts.done === 0, '切回来之后才离开完成组');
assert(returned.groups.find((group) => group.key === 'history').items.some((item) => item.id === 's6'),
  '切回来之后进历史');

// 重新开跑 / 报错也会清掉「刚跑完」。
function finishS7() {
  list.update({
    phase: 'ready',
    ids: ['s7'],
    byId: { s7: { id: 's7', title: '再跑一次', running: false, retainedBy: { mainView: 0 } } },
  });
  status.update(new Map([['s7', { running: false, completionUnread: false }]]));
  flushRaf();
}
list.update({
  phase: 'ready',
  ids: ['s7'],
  byId: { s7: { id: 's7', title: '再跑一次', running: true, retainedBy: { mainView: 0 } } },
});
status.update(new Map([['s7', { running: true, completionUnread: false }]]));
flushRaf();
finishS7();
assert(window.__dshUnreadBadge.tasks().counts.done === 1, 's7 跑完 → 完成');

list.update({
  phase: 'ready',
  ids: ['s7'],
  byId: { s7: { id: 's7', title: '再跑一次', running: true, retainedBy: { mainView: 0 } } },
});
status.update(new Map([['s7', { running: true, completionUnread: false }]]));
flushRaf();
assert(window.__dshUnreadBadge.state().finished.length === 0, '重新开跑清掉「刚跑完」');
assert(window.__dshUnreadBadge.tasks().counts.done === 0, '重新开跑后不再留在完成组');

finishS7();
errorHandler('s7', '模型调用失败');
flushRaf();
assert(window.__dshUnreadBadge.state().finished.length === 0, '报错清掉「刚跑完」');
assert(window.__dshUnreadBadge.tasks().counts.failed === 1, '报错后进失败组');

// ── 0.3.1 B：历史 6 条；点开即移除并落盘 ─────────────────────────
function visitHistory(index) {
  const ids = [];
  const byId = {};
  for (let slot = 1; slot <= 7; slot += 1) {
    ids.push('h' + slot);
    byId['h' + slot] = {
      id: 'h' + slot,
      title: '历史' + slot,
      running: false,
      retainedBy: { mainView: slot === index ? 1 : 0 },
    };
  }
  list.update({ phase: 'ready', ids, byId });
  flushRaf();
}
for (let index = 1; index <= 7; index += 1) visitHistory(index);
const capped = window.__dshUnreadBadge.state().recent;
assert(capped.length === 6, '历史最多 6 条');
assert(capped.map((entry) => entry.id).join(',') === 'h7,h6,h5,h4,h3,h2', '历史按最近的 6 条保留（最老的被挤掉）');
const cappedGroup = window.__dshUnreadBadge.tasks().groups.find((group) => group.key === 'history');
assert(cappedGroup.count === 6 && cappedGroup.items.length === 6, '历史分组也按 6 条渲染');

// 点开历史里的 h6 = 跳过去 + 从历史移除；立即重算不会又被 rememberVisit 写回。
window.__dshUnreadBadge.openRecent('h6');
assert(!window.__dshUnreadBadge.state().recent.some((entry) => entry.id === 'h6'), '点开的历史条目立刻移除');
assert(!(window.localStorage.getItem('dsh-unread-badge:history') || '').includes('"h6"'), '移除立刻落盘');
assert(window.__dshUnreadBadge.state().recent.length === 5, '点开一条后剩 5 条');

// 宿主真的切到 h6（retainedBy 变化）：一次性标记挡住写回。
visitHistory(6);
assert(!window.__dshUnreadBadge.state().recent.some((entry) => entry.id === 'h6'), '切到被移除的会话也不写回');

// 切到别的会话 → 恢复正常记录；再回到 h6 时重新记上。
visitHistory(5);
visitHistory(6);
const restored = window.__dshUnreadBadge.state().recent;
assert(restored[0].id === 'h6' && restored.length === 6, '切到别的会话后恢复正常记录');

console.log('\nstate =', JSON.stringify(window.__dshUnreadBadge.state()));

assert(warnings.length === 0, '正常读取和订阅时没有告警');

// 新插件实例分别模拟读取失败，以及订阅和读取同时失败。
for (const subscriptionFails of [false, true]) {
  const failingMod = loaded.factory((name) => (name === 'react' ? React : {}));
  const failure = new Error('sessionStatus unavailable');
  const disposers = [];
  warnings.length = 0;
  failingMod.apply({
    ...ctx,
    uiSession: { sessionStatus: {
      getSnapshot() { throw failure; },
      subscribe() {
        if (subscriptionFails) throw failure;
        return () => {};
      },
    } },
    effect(fn) { disposers.push(fn()); },
  });
  window.__dshUnreadBadge.refresh();
  window.__dshUnreadBadge.refresh();
  const operation = subscriptionFails ? 'subscribe' : 'getSnapshot';
  assert(warnings.length === 1 && warnings[0][0].includes('uiSession.sessionStatus.' + operation)
    && warnings[0][1] === failure, operation + ' 失败时只告警一次（含原始异常）');
  for (const dispose of disposers.reverse()) if (typeof dispose === 'function') dispose();
  flushRaf();
}
