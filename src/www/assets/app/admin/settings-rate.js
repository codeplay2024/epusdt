import { get, post } from '../core/api.js';
import { h, mount, card, buildForm, actionButton, toast, table, loading, badge } from '../core/dom.js';
import { fmtTime } from '../core/format.js';
import { pageHeader, loadSettings, saveSettings } from './common.js';

export default async function render(el) {
  const s = await loadSettings('rate');
  let forced = s['rate.forced_rate_list'] || '';
  try {
    forced = JSON.stringify(JSON.parse(forced), null, 2);
  } catch {
    /* keep raw text */
  }
  const form = buildForm([
    { name: 'rate.mode', label: '汇率模式', type: 'select', value: s['rate.mode'] || 'fixed', options: [
      { value: 'fixed', label: '固定汇率（使用下方汇率表）' },
      { value: 'auto', label: '自动汇率（从汇率接口获取）' },
    ] },
    { name: 'rate.forced_rate_list', label: '固定汇率表（JSON）', type: 'textarea', rows: 6, value: forced, trim: false,
      hint: '格式 {"法币":{"币种":汇率}}，例如 {"cny":{"usdt":0.147}} 表示 1 CNY = 0.147 USDT。自动模式下作为兜底。' },
    { name: 'rate.api_url', label: '汇率接口地址', value: s['rate.api_url'] || '', placeholder: 'https://…', hint: '自动模式使用。必须是公网 http/https 地址，留空使用内置来源。' },
    { name: 'rate.cache_ttl_seconds', label: '汇率缓存时间（秒）', type: 'number', min: 10, max: 86400, value: s['rate.cache_ttl_seconds'] || 300 },
  ]);

  const statusBox = h('div', null, loading());

  const save = actionButton('保存', async () => {
    const v = form.values();
    const list = v['rate.forced_rate_list'].trim();
    if (list) {
      try {
        JSON.parse(list);
      } catch {
        throw new Error('固定汇率表不是有效的 JSON');
      }
    }
    await saveSettings([
      { group: 'rate', key: 'rate.mode', value: v['rate.mode'], type: 'string' },
      { group: 'rate', key: 'rate.forced_rate_list', value: list, type: 'json' },
      { group: 'rate', key: 'rate.api_url', value: v['rate.api_url'], type: 'string' },
      { group: 'rate', key: 'rate.cache_ttl_seconds', value: String(v['rate.cache_ttl_seconds'] || 300), type: 'int' },
    ]);
    toast('已保存', 'success');
    loadStatus();
  }, 'primary');

  const refresh = actionButton('立即刷新汇率', async () => {
    const results = await post('/admin/api/v1/settings/rate/refresh', {});
    const failed = (results || []).filter((r) => !r.ok && !r.skipped);
    toast(failed.length ? `部分刷新失败：${failed.map((f) => `${f.base}: ${f.error}`).join('；')}` : '刷新完成', failed.length ? 'error' : 'success');
    loadStatus();
  });

  mount(
    el,
    pageHeader('汇率'),
    card(null, form.element, h('div', { class: 'row', style: { marginTop: '16px' } }, save)),
    card('汇率缓存状态', h('div', { class: 'row', style: { marginBottom: '12px' } }, refresh), statusBox),
  );

  async function loadStatus() {
    try {
      const st = await get('/admin/api/v1/settings/rate/status');
      mount(statusBox,
        h('dl', { class: 'kv', style: { marginBottom: '12px' } },
          h('dt', null, '当前模式'), h('dd', null, st.mode === 'auto' ? '自动' : '固定'),
          h('dt', null, '缓存时间'), h('dd', null, `${st.cache_ttl_seconds} 秒`),
          h('dt', null, '接口地址'), h('dd', null, st.api_url || '内置')),
        table([
          { title: '法币', render: (b) => String(b.base).toUpperCase() },
          { title: '汇率', render: (b) => h('code', null, Object.entries(b.rates || {}).map(([k, v]) => `${k.toUpperCase()}=${v}`).join('  ') || '-') },
          { title: '状态', render: (b) => (b.last_refresh_ok ? (b.is_stale ? badge('已过期', 'warning') : badge('正常', 'success')) : badge('失败', 'danger')) },
          { title: '最近成功', render: (b) => fmtTime(b.last_success_at), class: 'nowrap' },
          { title: '错误', render: (b) => b.last_error || '-' },
        ], st.bases || [], { emptyText: '暂无缓存（固定模式下无需缓存）' }));
    } catch (error) {
      mount(statusBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  loadStatus();
}
