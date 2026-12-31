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
const manifest = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'));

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
let rejectBadgeWrites = false;
const navigator = {
  setAppBadge(value) {
    badges.push(['set', value]);
    return rejectBadgeWrites ? Promise.reject(new Error('模拟 Dock 写入失败')) : Promise.resolve();
  },
  clearAppBadge() {
    badges.push(['clear']);
    return rejectBadgeWrites ? Promise.reject(new Error('模拟 Dock 清除失败')) : Promise.resolve();
  },
};

const storage = new Map();
// s1 的原生完成未读属于「最近看过」；其它初始会话没有访问记录。
storage.set('dsh-unread-badge:history', JSON.stringify([{ id: 's1', at: Date.now() }]));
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
  window, document, navigator,
  console: {
    log: console.log,
    error: console.error,
    warn: (...args) => warnings.push(args),
  },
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
let readingReady = true;
status.readingReady = { getSnapshot: () => readingReady };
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
  uiSession: { sessionStatus: status },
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

assert(mod.inject.join(',') === 'sessions,uiSession,uiSession.sessionStatus,uiWorkspace,locale,slots', 'inject 列表含独立状态服务');
assert(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-status'), 'Client manifest 加载状态服务包');
assert(registrations.includes('sidebar.footer.action:unreadBadge'), '注册进侧栏底部 footer.action');
assert(registrations.includes('shell.overlay:unreadBadge.float'), '注册进 shell.overlay 悬浮层');
assert(registrations.includes('settings.general.item:unreadBadge'), '注册设置项');
assert(dotA !== undefined, 'ws-a 行插入了点');
assert(dotA.getAttribute('data-tone') === 'unread', 'ws-a 是绿色未读点');
assert(dotB !== undefined && dotB.getAttribute('data-tone') === 'running', 'ws-b 是没有未读时的蓝色运行点');
assert(badges.length === 1 && badges[0][0] === 'set' && badges[0][1] === 1, 'Dock 角标 = 1（只有 s1 未读）');

// 先真正看过 s2，再离开；从历史隐藏不抹掉本次运行里的访问证据。
list.update({
  phase: 'ready',
  ids: ['s1', 's2', 's3'],
  byId: {
    s1: { id: 's1', title: '完成未读', running: false, retainedBy: { mainView: 0 } },
    s2: { id: 's2', title: '出错', running: false, retainedBy: { mainView: 1 } },
    s3: { id: 's3', title: '在跑', running: true, retainedBy: { mainView: 0 } },
  },
});
list.update({
  phase: 'ready',
  ids: ['s1', 's2', 's3'],
  byId: {
    s1: { id: 's1', title: '完成未读', running: false, retainedBy: { mainView: 0 } },
    s2: { id: 's2', title: '出错', running: false, retainedBy: { mainView: 0 } },
    s3: { id: 's3', title: '在跑', running: true, retainedBy: { mainView: 1 } },
  },
});
window.__dshUnreadBadge.forget('s2');

// 一次失败：已访问的 s2 出错 → 红色 + 角标 2
errorHandler('s2', '模型调用失败');
flushRaf();
const dotB2 = rows[1].children.find((c) => c.hasAttribute('data-dsh-unread-dot'));
assert(dotB2.getAttribute('data-tone') === 'error', 's2 出错后 ws-b 变红');
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 2, '出错计入角标 → 2');
status.update(new Map([...status.getSnapshot(), ['s2', {
  running: false,
  completionUnread: true,
  pendingInteraction: { kind: 'approval' },
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2 && badges.at(-1)[1] === 2,
  '同一会话出错、完成未读且待审批，Dock 只计一次');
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
assert(state.badgeCount === 1 && state.errors.length === 0, '待回答计入 Dock 与调试状态');
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 1, '待回答计入 Dock 角标');

status.update(new Map([...status.getSnapshot(), ['s2', {
  running: true, completionUnread: false, pendingInteraction: { kind: 'approval' },
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 1
  && window.__dshUnreadBadge.tasks().counts.blocked === 1, '待审批计入 Dock，分组映射不变');
status.update(new Map([...status.getSnapshot(), ['s2', {
  running: true, completionUnread: false, pendingInteraction: { kind: 'plan-review' },
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 1
  && window.__dshUnreadBadge.tasks().counts.blocked === 1, '计划确认计入 Dock，分组映射不变');

status.update(new Map([...status.getSnapshot(), ['s1', {
  running: true, completionUnread: false, pendingInteraction: { kind: 'custom-channel' },
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2 && badges.at(-1)[1] === 2,
  '自定义 pending kind 也计入 Dock');
assert(window.__dshUnreadBadge.tasks().counts.blocked === 1
  && window.__dshUnreadBadge.tasks().counts.running === 2, '自定义 kind 不改变现有任务分组');
assert(window.__dshUnreadBadge.state().workspaces.every((bucket) => bucket.unread === 0),
  'pending 不增加 workspaces[].unread');

status.update(new Map([...status.getSnapshot(), ['s1', {
  running: true, completionUnread: true, pendingInteraction: { kind: 'custom-channel' },
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2 && badges.at(-1)[1] === 2,
  '同一会话 pending + 完成未读仍只计一次');
assert(window.__dshUnreadBadge.state().workspaces.find((bucket) => bucket.key === 'ws-a').unread === 1,
  'workspaces[].unread 仍只表示完成未读');
status.update(new Map([...status.getSnapshot(), ['s1', {
  running: true, completionUnread: false, pendingInteraction: { kind: 'custom-channel' },
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 2, '清掉完成未读后 pending 仍计数');
status.update(new Map([...status.getSnapshot(), ['s2', {
  running: true, completionUnread: false, pendingInteraction: null,
}]]));
assert(window.__dshUnreadBadge.state().badgeCount === 1, '清掉一个 pending 后 Dock 减一');
status.update(new Map([...status.getSnapshot(), ['s1', { running: true, completionUnread: false }]]));
assert(window.__dshUnreadBadge.state().badgeCount === 0 && badges.at(-1)[0] === 'clear',
  '全部 pending 清除后 Dock 清空');
assert(window.__dshUnreadBadge.tasks().counts.running === 3, 'pending 清除后恢复运行组');

// ── 0.3.1 A：跑完先进「完成」，查看后才转历史 ──────────────────────
// 宿主会清掉主视图那个会话的 completionUnread，所以"跑完"不能只看 unread。
list.update({
  phase: 'ready',
  ids: ['s5'],
  byId: { s5: { id: 's5', title: '刚跑完', running: true, updatedAt: Date.now(), retainedBy: { mainView: 1 } } },
});
status.update(new Map([['s5', { running: true, completionUnread: false }]]));
flushRaf();
assert(window.__dshUnreadBadge.tasks().counts.running === 1, 's5 在跑 → 进行中');

list.update({
  phase: 'ready',
  ids: ['s5'],
  byId: { s5: { id: 's5', title: '刚跑完', running: false, updatedAt: Date.now(), retainedBy: { mainView: 0 } } },
});
status.update(new Map([['s5', { running: false, completionUnread: false }]]));
flushRaf();
const finishedSnap = window.__dshUnreadBadge.tasks();
const finishedGroup = finishedSnap.groups.find((group) => group.key === 'done');
assert(finishedSnap.counts.done === 1 && finishedGroup.items[0].id === 's5', '跑完（unread=false）→ 进完成组');
assert(finishedSnap.allUnread.total === 0, '本机刚跑完补记不算宿主未读');
assert(window.__dshUnreadBadge.state().badgeCount === 0, '「刚跑完」不混进 Dock 角标');
assert((window.localStorage.getItem('dsh-unread-badge:finished:v2') || '').includes('s5'), '「刚跑完」落盘');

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
// 这里故意用旧 updatedAt，并先非查看态观测 running、再打开，覆盖运行中打开证据。
list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: false, updatedAt: 1000, retainedBy: { mainView: 1 } } },
});
status.update(new Map([['s6', { running: false, completionUnread: false }]]));
flushRaf();
list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: true, updatedAt: 1000, retainedBy: { mainView: 0 } } },
});
status.update(new Map([['s6', { running: true, completionUnread: false }]]));
flushRaf();
list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: true, updatedAt: 1000, retainedBy: { mainView: 1 } } },
});
status.update(new Map([['s6', { running: true, completionUnread: false }]]));
flushRaf();
list.update({
  phase: 'ready',
  ids: ['s6'],
  byId: { s6: { id: 's6', title: '看着它跑完', running: false, updatedAt: 1000, retainedBy: { mainView: 1 } } },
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
    byId: { s7: { id: 's7', title: '再跑一次', running: false, updatedAt: Date.now(), retainedBy: { mainView: 0 } } },
  });
  status.update(new Map([['s7', { running: false, completionUnread: false }]]));
  flushRaf();
}
list.update({
  phase: 'ready',
  ids: ['s7'],
  byId: { s7: { id: 's7', title: '再跑一次', running: true, updatedAt: Date.now(), retainedBy: { mainView: 1 } } },
});
status.update(new Map([['s7', { running: true, completionUnread: false }]]));
flushRaf();
finishS7();
assert(window.__dshUnreadBadge.tasks().counts.done === 1, 's7 跑完 → 完成');

list.update({
  phase: 'ready',
  ids: ['s7'],
  byId: { s7: { id: 's7', title: '再跑一次', running: true, updatedAt: Date.now(), retainedBy: { mainView: 0 } } },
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

// ── 0.3.2 A：synthetic finished 不能被状态重放 / AI Hub 伪造 ────────
function setOnlySession(id, options) {
  list.update({
    phase: 'ready',
    ids: [id],
    byId: {
      [id]: {
        id,
        title: id,
        running: options.summaryRunning,
        updatedAt: options.updatedAt,
        retainedBy: { mainView: options.viewed ? 1 : 0 },
      },
    },
  });
  status.update(options.statusRunning === undefined ? new Map() : new Map([
    [id, {
      running: options.statusRunning,
      pendingInteraction: options.pendingKind ? { kind: options.pendingKind } : undefined,
      completionUnread: options.unread === true,
      completionFailed: options.failed === true,
    }],
  ]));
  flushRaf();
}
function hasSyntheticFinish(id) {
  return window.__dshUnreadBadge.state().finished.some((entry) => entry.id === id);
}

// 从未访问：即使看到 running→idle，也不能凭这一跳变冒成「刚跑完」。
setOnlySession('never-visited', { summaryRunning: true, statusRunning: true, updatedAt: 1000, viewed: false });
setOnlySession('never-visited', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: false });
assert(window.__dshUnreadBadge.tasks().counts.done === 0 && !hasSyntheticFinish('never-visited'),
  '从未访问：busy→idle 不产生完成幻影');

// 先真正访问，再离开。列表基线重放一个旧 running，内容时间仍停在很久以前。
setOnlySession('baseline-replay', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: true });
setOnlySession('baseline-replay', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: false });
setOnlySession('baseline-replay', { summaryRunning: true, statusRunning: undefined, updatedAt: 1000, viewed: false });
setOnlySession('baseline-replay', { summaryRunning: false, statusRunning: undefined, updatedAt: 1000, viewed: false });
assert(window.__dshUnreadBadge.tasks().counts.done === 0 && !hasSyntheticFinish('baseline-replay'),
  '历史基线重放：旧 updatedAt 不产生完成幻影');

// AI Hub 只改状态；即使它推进 lastPromptAt，非查看态没有完成未读也不能算跑完。
setOnlySession('ai-hub-status', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: true });
setOnlySession('ai-hub-status', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: false });
const hubUpdatedAt = Date.now();
setOnlySession('ai-hub-status', { summaryRunning: false, statusRunning: true, updatedAt: hubUpdatedAt, viewed: false });
setOnlySession('ai-hub-status', { summaryRunning: false, statusRunning: false, updatedAt: hubUpdatedAt, viewed: false });
assert(window.__dshUnreadBadge.tasks().counts.done === 0 && !hasSyntheticFinish('ai-hub-status'),
  'AI Hub 状态 + updatedAt 变化：非查看态仍不产生完成幻影');

// 当前页原地出现旧 running 也不算；打开一个已经在跑的会话才属于运行见证。
setOnlySession('ai-hub-viewed', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: true });
setOnlySession('ai-hub-viewed', { summaryRunning: false, statusRunning: true, updatedAt: 1000, viewed: true });
setOnlySession('ai-hub-viewed', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: true });
assert(window.__dshUnreadBadge.tasks().counts.done === 0 && !hasSyntheticFinish('ai-hub-viewed'),
  '当前页 AI Hub 纯状态闪变：不产生完成幻影');

// 真正跑完由宿主 completionUnread 证实，访问 + running 观测后补记并进入完成。
setOnlySession('real-finish', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: true });
setOnlySession('real-finish', { summaryRunning: false, statusRunning: false, updatedAt: 1000, viewed: false });
const realUpdatedAt = Date.now();
setOnlySession('real-finish', { summaryRunning: true, statusRunning: true, updatedAt: realUpdatedAt, viewed: false });
setOnlySession('real-finish', { summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false });
assert(window.__dshUnreadBadge.tasks().counts.done === 1 && hasSyntheticFinish('real-finish'),
  '真实跑完：访问 + running 观测 + 完成未读 → 完成');

// ── 0.4.0 A：未访问自动任务只认 Host 完成未读的新跃迁 ─────────────
setOnlySession('scheduled-history', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.tasks().total === 0 && window.__dshUnreadBadge.state().badgeCount === 0,
  '未访问首轮历史 completionUnread=true 仍隐藏');

// 快速任务即使没有被轮询到 running，也能以阅读基线就绪后的 false→true 证实。
setOnlySession('scheduled-fast', {
  summaryRunning: false, statusRunning: false, unread: false, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 0, '自动任务未读=false 先建立基线，不展示');
setOnlySession('scheduled-fast', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.tasks().counts.done === 1
  && window.__dshUnreadBadge.tasks().groups.find((group) => group.key === 'done').items[0].id === 'scheduled-fast',
  '未访问自动任务的新 completionUnread 进入完成组');
assert(window.__dshUnreadBadge.state().badgeCount === 1, '同一自动完成计入 Dock 一次');
assert(window.__dshUnreadBadge.state().workspaces.find((bucket) => bucket.key === '').unread === 1,
  '自动完成只增加工作区完成未读');
setOnlySession('scheduled-fast', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 1
  && window.__dshUnreadBadge.tasks().counts.done === 1, '持续未读保持一次，不重复计数');
setOnlySession('scheduled-fast', {
  summaryRunning: false, statusRunning: false, unread: false, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 0
  && window.__dshUnreadBadge.tasks().total === 0, 'Host 清除自动完成未读后提醒消失');

setOnlySession('scheduled-running', {
  summaryRunning: true, statusRunning: true, unread: false, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.tasks().total === 0 && window.__dshUnreadBadge.state().badgeCount === 0,
  '未访问自动任务 running 本身仍不展示');
setOnlySession('scheduled-running', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.tasks().counts.done === 1
  && window.__dshUnreadBadge.state().badgeCount === 1, 'running→Host 完成未读也进入完成提醒');

// 阅读流断开/重连时的首份基线只建仓，不能把旧完成重新当成新跃迁。
readingReady = false;
setOnlySession('scheduled-reconnect', {
  summaryRunning: false, statusRunning: false, unread: false, updatedAt: realUpdatedAt, viewed: false,
});
setOnlySession('scheduled-reconnect', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
readingReady = true;
window.__dshUnreadBadge.refresh();
assert(window.__dshUnreadBadge.state().badgeCount === 0
  && window.__dshUnreadBadge.tasks().total === 0, 'readingReady 重连基线不产生历史幻影');
setOnlySession('scheduled-reconnect', {
  summaryRunning: false, statusRunning: false, unread: false, updatedAt: realUpdatedAt, viewed: false,
});
setOnlySession('scheduled-reconnect', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 1, '重连基线之后的新完成仍可提醒');

setOnlySession('scheduled-pending', {
  summaryRunning: true, statusRunning: true, pendingKind: 'question', unread: false,
  updatedAt: realUpdatedAt, viewed: false,
});
setOnlySession('scheduled-pending', {
  summaryRunning: false, statusRunning: false, pendingKind: 'question', unread: true,
  updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 0
  && window.__dshUnreadBadge.tasks().total === 0, '自动完成例外不顺便放行未访问 pending');
setOnlySession('scheduled-pending', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 0,
  'pending 期间的 unread 不在稍后清空时补冒');

setOnlySession('scheduled-failed', {
  summaryRunning: true, statusRunning: true, unread: false, updatedAt: realUpdatedAt, viewed: false,
});
setOnlySession('scheduled-failed', {
  summaryRunning: false, statusRunning: false, unread: true, failed: true,
  updatedAt: realUpdatedAt, viewed: false,
});
assert(window.__dshUnreadBadge.state().badgeCount === 0
  && window.__dshUnreadBadge.tasks().total === 0, '自动完成例外不顺便放行未访问失败');

// 未访问时，三种宿主信号都不能上面板或计 Dock；访问后才按宿主已读语义恢复。
errorHandler('never-signals', '模拟失败');
setOnlySession('never-signals', { summaryRunning: true, statusRunning: true, unread: true, updatedAt: realUpdatedAt, viewed: false });
assert(window.__dshUnreadBadge.tasks().total === 0 && window.__dshUnreadBadge.state().badgeCount === 0,
  '未访问：unread/running/error 均不上面板且不计 Dock');
assert(window.__dshUnreadBadge.state().workspaces.every((bucket) => bucket.unread === 0 && bucket.running === 0 && bucket.error === 0),
  '未访问：工作区聚合也保持为零');
setOnlySession('never-signals', { summaryRunning: true, statusRunning: true, unread: true, updatedAt: realUpdatedAt, viewed: true });
assert(window.__dshUnreadBadge.tasks().counts.running === 1 && window.__dshUnreadBadge.state().badgeCount === 1,
  '访问后：running 与完成未读恢复，失败按打开即清语义消除');
setOnlySession('never-signals', { summaryRunning: false, statusRunning: false, unread: false, updatedAt: realUpdatedAt, viewed: false });
errorHandler('never-signals', '访问后的真实失败');
flushRaf();
assert(window.__dshUnreadBadge.tasks().counts.failed === 1 && window.__dshUnreadBadge.state().badgeCount === 1,
  '访问后：新的失败重新进入失败组并计 Dock');

setOnlySession('never-blocked', { summaryRunning: true, statusRunning: true, pendingKind: 'question', updatedAt: realUpdatedAt, viewed: false });
assert(window.__dshUnreadBadge.tasks().total === 0 && window.__dshUnreadBadge.state().badgeCount === 0,
  '未访问：pendingInteraction 也不进入卡住组');
setOnlySession('never-blocked', { summaryRunning: true, statusRunning: true, pendingKind: 'question', updatedAt: realUpdatedAt, viewed: true });
assert(window.__dshUnreadBadge.tasks().counts.blocked === 1 && window.__dshUnreadBadge.tasks().groups[0].key === 'blocked',
  '访问后：pendingInteraction 恢复为置顶卡住组');

// ── 0.3.2 B：Electron Promise 失败不能永久卡住 lastBadge ───────────
setOnlySession('dock-retry', { summaryRunning: false, statusRunning: false, unread: false, updatedAt: realUpdatedAt, viewed: true });
rejectBadgeWrites = true;
setOnlySession('dock-retry', { summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false });
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 1, 'Dock 失败前尝试写入数字 1');
await Promise.resolve();
await Promise.resolve();
assert(window.__dshUnreadBadge.state().badgeError.includes('模拟 Dock 写入失败'), 'Dock Promise 失败被记录而非未处理');
rejectBadgeWrites = false;
window.__dshUnreadBadge.refresh();
assert(badges.at(-1)[0] === 'set' && badges.at(-1)[1] === 1, 'Dock 下一次重算会重试相同数字');
await Promise.resolve();
assert(window.__dshUnreadBadge.state().badgeError === '', 'Dock 重试成功后清掉错误');

// ── 0.4.0 A：刷新/重启后的既有自动完成基线仍保守隐藏 ──────────────
setOnlySession('restart-auto', {
  summaryRunning: false, statusRunning: false, unread: true, updatedAt: realUpdatedAt, viewed: false,
});
const restartedMod = loaded.factory((name) => (name === 'react' ? React : {}));
restartedMod.apply(ctx);
assert(window.__dshUnreadBadge.state().badgeCount === 0
  && window.__dshUnreadBadge.tasks().total === 0,
  '新插件运行不回放重启前已存在的未访问自动完成');

// ── 0.4.2：桌面端冷启动，只有同一宿主的列表、工作区和阅读状态，没有本机访问 ──
{
  const phone = (id, fields = {}) => ({ id, title: id, blank: false, running: false, retainedBy: {}, ...fields });
  const rows = [phone('done'), phone('busy'), phone('wait'), phone('failed'), phone('stray'),
    phone('blank', { blank: true }), phone('sub', { origin: 'subagent' }), phone('side', { origin: 'side' }),
    phone('archived'), phone('orphan', { blank: undefined }), phone('hub', { running: true, updatedAt: Date.now(), completed: true }),
    phone('no-status', { running: true, completed: true })];
  const summaries = items => ({ phase: 'ready', ids: items.map(r => r.id), byId: Object.fromEntries(items.map(r => [r.id, r])) });
  const directory = store(summaries(rows));
  const membership = ids => ({ phase: 'ready', archivedSessionIds: ['archived'],
    items: [{ workspaceId: 'shared', title: 'Shared', sessionIds: ids }] });
  const spaces = store(membership([]));
  const unread = { running: false, completionUnread: true };
  const table = new Map(rows.map(r => [r.id, unread]));
  table.delete('no-status');
  table.set('hub', { running: false, completionUnread: false });
  table.set('busy', { running: true, completionUnread: false });
  table.set('wait', { running: true, pendingInteraction: { kind: 'approval' }, completionUnread: false });
  table.set('failed', { ...unread, completionFailed: true });
  table.set('outside-list', unread);
  const shared = store(table);
  shared.readingReady = store(false);
  const disposers = [];
  const client = loaded.factory(name => name === 'react' ? React : {});
  client.apply({ ...ctx, sessions: { list: directory }, uiSession: { sessionStatus: shared },
    uiWorkspace: { workspaces: { list: spaces } },
    effect(fn) { const off = fn(); disposers.push(off); return off; } });
  const badge = window.__dshUnreadBadge;
  const group = key => badge.tasks().groups.find(g => g.key === key)?.items || [];
  const all = () => badge.tasks().allUnread.groups.flatMap(g => g.items.map(item => item.id)).sort().join(',');
  assert(!badge.tasks().allUnread.ready && all() === '', '阅读流未就绪不回放旧未读');
  shared.readingReady.update(true);
  assert(badge.tasks().total === 0 && all() === 'done,failed,stray', '无工作区先不静默提醒；全部未读只纳入明确非空的宿主行');
  const members = rows.map(r => r.id).filter(id => !['stray', 'orphan'].includes(id));
  spaces.update(membership(members));
  assert(group('done')[0]?.id === 'done' && group('done')[0]?.workspace === 'Shared', '首次工作区归属补齐即可看到手机端完成，无需本机打开');
  assert(group('running')[0]?.id === 'busy' && group('blocked')[0]?.id === 'wait' && group('failed')[0]?.id === 'failed',
    '同宿主运行、待处理、失败各归其组，待处理优先');
  assert(badge.tasks().total === 4 && all() === 'done,failed,stray', '排除归档、子代理、侧会话、空白、无状态、残留摘要和孤立状态');
  assert(badge.state().badgeCount === 0 && badge.state().workspaces.every(w => !w.unread && !w.running && !w.error),
    '跨端首份快照不扩大 Dock 与工作区点口径');
  assert(!badge.state().recent.length && !badge.state().finished.length, '跨端快照不伪造本机历史或刚跑完记录');
  table.set('wait', { ...unread, pendingInteraction: { kind: 'question' } });
  shared.update(new Map(table));
  assert(group('blocked')[0]?.kind === 'question' && all() === 'done,failed,stray,wait', '同组原因和未读位变化即时更新，单会话只出现一次');
  table.set('done', { running: false, completionUnread: false });
  table.set('failed', { running: false, completionUnread: false });
  shared.update(new Map(table));
  assert(!group('done').length && !group('failed').length && all() === 'stray,wait', '他端已读同步移除完成和失败');
  shared.readingReady.update(false);
  assert(!badge.tasks().allUnread.ready && all() === '' && group('running').length === 1, '重连期间不声称未读已同步，运行状态独立');
  shared.readingReady.update(true);
  assert(all() === 'stray,wait' && badge.state().badgeCount === 0, '重连后恢复真实未读，不把基线当作新增提醒');
  table.set('busy', unread);
  shared.update(new Map(table));
  assert(group('done')[0]?.id === 'busy' && badge.state().badgeCount === 1 &&
    badge.state().workspaces.find(w => w.key === 'shared').unread === 1, '运行转为新完成时和旧版提醒去重，绿点仍只计新完成未读');
  directory.update(summaries(rows.filter(r => r.id !== 'busy')));
  assert(!group('done').length && badge.state().badgeCount === 0, '宿主删除会话后同步清理');
  const many = Array.from({ length: 32 }, (_, i) => phone('many-' + i));
  directory.update(summaries(many));
  spaces.update(membership(many.map(r => r.id)));
  shared.update(new Map(many.map(r => [r.id, unread])));
  assert(group('done').length === 30 && badge.tasks().allUnread.groups[0].items.length === 32, '全部未读不被总览前 30 项截断');
  directory.update(summaries(many.slice(0, 31)));
  assert(badge.tasks().counts.done === 31 && badge.tasks().allUnread.total === 31, '首屏不变时总数仍刷新');
  directory.update(summaries(rows.filter(r => ['blank', 'side', 'orphan'].includes(r.id))));
  shared.update(new Map([['blank', { running: false, completionUnread: false }],
    ['side', { running: false, completionUnread: false }], ['orphan', { running: false }]]));
  shared.update(new Map([['blank', unread], ['side', unread], ['orphan', unread]]));
  assert(badge.tasks().total === 0 && all() === '', '自动完成不放回空白或侧会话；缺失未读位不算已读基线');
  const watched = phone('watched', { retainedBy: { mainView: 1 } });
  directory.update(summaries([watched]));
  directory.update(summaries([phone('watched')]));
  shared.update(new Map([['watched', { running: true, completionUnread: false }]]));
  shared.update(new Map([['watched', { ...unread, completionFailed: true }]]));
  assert(group('failed')[0]?.id === 'watched' && !badge.state().finished.length, '宿主失败不能补记为刚跑完');
  shared.update(new Map([['watched', { running: false, completionUnread: false }]]));
  assert(badge.tasks().total === 0 && group('history')[0]?.id === 'watched', '失败在他端读掉后不冒出虚假完成，本机访问仍在');
  for (const dispose of disposers.reverse()) if (typeof dispose === 'function') dispose();
  flushRaf();
}

// ── 0.4.0 C：状态读取/订阅失败可见、限频、自动重试并恢复 ────────────
assert(warnings.length === 0, '正常读取和订阅时没有状态服务告警');
for (const operation of ['getSnapshot', 'subscribe']) {
  const failingMod = loaded.factory((name) => (name === 'react' ? React : {}));
  const failure = new Error('模拟 sessionStatus ' + operation + ' 失败');
  const disposers = [];
  let failRead = operation === 'getSnapshot';
  let failSubscribe = operation === 'subscribe';
  let subscribeAttempts = 0;
  warnings.length = 0;
  const failingStatus = {
    getSnapshot() {
      if (failRead) throw failure;
      return status.getSnapshot();
    },
    subscribe(listener) {
      subscribeAttempts += 1;
      if (failSubscribe) throw failure;
      return status.subscribe(listener);
    },
    readingReady: { getSnapshot: () => readingReady },
  };
  failingMod.apply({
    ...ctx,
    uiSession: { sessionStatus: failingStatus },
    effect(fn) { const dispose = fn(); disposers.push(dispose); return dispose; },
  });
  assert(window.__dshUnreadBadge.state().statusError.includes(operation),
    operation + ' 失败进入调试 statusError');
  assert(window.__dshUnreadBadge.tasks().statusError.includes(operation),
    operation + ' 失败进入设置/面板可见快照');
  assert(warnings.length === 1 && warnings[0][0].includes('uiSession.sessionStatus.' + operation)
    && warnings[0][1] === failure, operation + ' 首次失败 console.warn 一次并保留原异常');
  window.__dshUnreadBadge.refresh();
  window.__dshUnreadBadge.refresh();
  assert(warnings.length === 1, operation + ' 连续失败不按 2.5 秒轮询刷屏');

  failRead = false;
  failSubscribe = false;
  window.__dshUnreadBadge.refresh();
  assert(window.__dshUnreadBadge.state().statusError === ''
    && window.__dshUnreadBadge.tasks().statusError === '', operation + ' 恢复后清除可见与调试错误');
  if (operation === 'subscribe') {
    assert(subscribeAttempts >= 2, 'subscribe 失败会在后续重算自动重试');
  }
  for (const dispose of disposers.reverse()) if (typeof dispose === 'function') dispose();
  flushRaf();
}

console.log('\nstate =', JSON.stringify(window.__dshUnreadBadge.state()));
