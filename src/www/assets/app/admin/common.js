// Helpers shared by admin pages.

import { get, put, errnoMessage, ApiError } from '../core/api.js';
import { h, button, badge } from '../core/dom.js';
import { ORDER_STATUS, networkName } from '../core/format.js';

export function pageHeader(title, ...actions) {
  return h('div', { class: 'page-header' }, h('h1', null, title), h('div', { class: 'row' }, actions));
}

export function statusBadge(status) {
  const s = ORDER_STATUS[status] || { label: String(status), kind: 'neutral' };
  return badge(s.label, s.kind);
}

export function enabledBadge(enabled) {
  return enabled ? badge('已启用', 'success') : badge('已停用', 'neutral');
}

export function pager({ page, pageSize, total }, onChange) {
  const pages = Math.max(1, Math.ceil((total || 0) / pageSize));
  return h(
    'div',
    { class: 'pager' },
    h('span', { class: 'muted' }, `共 ${total || 0} 条，第 ${page}/${pages} 页`),
    button('上一页', () => onChange(page - 1), 'secondary small', { disabled: page <= 1 }),
    button('下一页', () => onChange(page + 1), 'secondary small', { disabled: page >= pages }),
  );
}

let chainsCache = null;

export async function loadChains(force = false) {
  if (!chainsCache || force) chainsCache = await get('/admin/api/v1/chains');
  return chainsCache || [];
}

export async function networkOptions({ includeAll = false, allLabel = '全部网络' } = {}) {
  const chains = await loadChains();
  const options = chains.map((c) => ({ value: c.network, label: networkName(c.network, c.display_name) }));
  return includeAll ? [{ value: '', label: allLabel }, ...options] : options;
}

// Returns { key: value } for the group.
export async function loadSettings(group) {
  const rows = await get('/admin/api/v1/settings', { group });
  const out = {};
  for (const row of rows || []) out[row.key] = row.value;
  return out;
}

// items: [{ group, key, value, type }]. Throws if any item failed.
export async function saveSettings(items) {
  const results = await put('/admin/api/v1/settings', { items });
  const failed = (results || []).filter((r) => !r.ok);
  if (failed.length) {
    throw new ApiError(failed.map((f) => `${f.key}: ${errnoMessage(f.error_code, f.error)}`).join('；'));
  }
}

export const boolValue = (value, fallback = false) => (value === undefined || value === '' ? fallback : String(value).toLowerCase() === 'true');
