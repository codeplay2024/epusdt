import { get } from '../core/api.js';
import { h, mount, card, table, loading, showError, badge } from '../core/dom.js';
import { fmtNumber, fmtPercent, fmtDuration, fmtTime, networkName, shortText } from '../core/format.js';
import { barChart } from '../core/chart.js';
import { streamEvents } from '../core/sse.js';
import { pageHeader, statusBadge } from './common.js';

const RANGES = [
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
];

const RPC_STATUS = {
  ok: ['正常', 'success'],
  warning: ['不稳定', 'warning'],
  down: ['异常', 'danger'],
  unknown: ['暂无数据', 'neutral'],
  disabled: ['已停用', 'neutral'],
};

export default async function render(el) {
  let range = 'today';
  const rangeSelect = h('select', { style: { width: '140px' } }, RANGES.map((r) => h('option', { value: r.value }, r.label)));
  rangeSelect.addEventListener('change', () => {
    range = rangeSelect.value;
    refresh();
  });

  const overviewBox = h('div', { class: 'grid grid-4' });
  const trendBox = h('div');
  const statsBox = h('div');
  const recentBox = h('div');
  const rpcBox = h('div', null, loading('正在连接 RPC 状态…'));

  mount(
    el,
    pageHeader('仪表盘', rangeSelect),
    overviewBox,
    h('div', { class: 'grid grid-2' }, card('成交趋势（已支付订单的币种金额）', trendBox), card('订单统计', statsBox)),
    card('最近订单', recentBox),
    card('链上 RPC 运行状态（实时）', rpcBox),
  );

  async function refresh() {
    mount(overviewBox, loading());
    mount(trendBox, loading());
    mount(statsBox, loading());
    try {
      const [overview, trend, stats, recent] = await Promise.all([
        get('/admin/api/v1/dashboard/overview', { range }),
        get('/admin/api/v1/dashboard/revenue-trend', { range }),
        get('/admin/api/v1/dashboard/order-stats', { range }),
        get('/admin/api/v1/dashboard/recent-orders', { limit: 10 }),
      ]);
      const stat = (label, value) => h('section', { class: 'card stat' }, h('span', { class: 'stat-label' }, label), h('span', { class: 'stat-value' }, value));
      mount(
        overviewBox,
        stat('累计收款（币种金额）', fmtNumber(overview.total_asset)),
        stat('区间成交额', fmtNumber(overview.volume)),
        stat('区间订单数', fmtNumber(overview.order_count, 0)),
        stat('区间成功率', fmtPercent(overview.success_rate)),
        stat('近 7 天成交额', fmtNumber(overview.seven_day_volume)),
        stat('活跃收款地址', fmtNumber(overview.active_addresses, 0)),
        stat('在线链', fmtNumber(overview.online_chains, 0)),
      );
      mount(trendBox, barChart((trend || []).map((d) => ({
        label: d.day.length > 10 ? d.day.slice(11, 16) : d.day.slice(5),
        value: d.actual_amount,
        title: `${d.day}\n成交 ${fmtNumber(d.actual_amount)}\n订单 ${d.order_count}，成功 ${d.success_count}`,
      })), { format: (v) => fmtNumber(v) }));
      mount(statsBox, h('dl', { class: 'kv' },
        h('dt', null, '订单总数'), h('dd', null, fmtNumber(stats.order_count, 0)),
        h('dt', null, '成功订单'), h('dd', null, fmtNumber(stats.success_count, 0)),
        h('dt', null, '成功率'), h('dd', null, fmtPercent(stats.success_rate)),
        h('dt', null, '平均支付耗时'), h('dd', null, fmtDuration(stats.avg_payment_seconds)),
        h('dt', null, '过期未付'), h('dd', null, fmtNumber(stats.expired_unpaid_count, 0))));
      mount(recentBox, table([
        { title: '订单号', render: (o) => h('a', { href: `/orders?keyword=${encodeURIComponent(o.trade_id)}`, 'data-link': true, class: 'mono' }, o.trade_id) },
        { title: '商户订单号', render: (o) => h('span', { class: 'mono' }, shortText(o.order_id, 10, 6)) },
        { title: '金额', render: (o) => `${o.amount} ${o.currency || ''}` },
        { title: '实付', render: (o) => (o.actual_amount ? `${o.actual_amount} ${o.token}` : '-') },
        { title: '网络', render: (o) => (o.network ? networkName(o.network) : '-') },
        { title: '状态', render: (o) => statusBadge(o.status) },
        { title: '创建时间', render: (o) => fmtTime(o.created_at), class: 'nowrap' },
      ], recent));
    } catch (error) {
      showError(error);
    }
  }

  function renderRpc(payload) {
    const summary = payload.summary || {};
    mount(
      rpcBox,
      h('div', { class: 'row', style: { marginBottom: '12px' } },
        badge(`正常 ${summary.ok_chains || 0}`, 'success'),
        badge(`不稳定 ${summary.warning_chains || 0}`, 'warning'),
        badge(`异常 ${summary.down_chains || 0}`, 'danger'),
        badge(`无数据 ${summary.unknown_chains || 0}`),
        badge(`已停用 ${summary.disabled_chains || 0}`),
        h('span', { class: 'muted small' }, `更新于 ${fmtTime(payload.generated_at)}`)),
      table([
        { title: '链', render: (c) => networkName(c.network, c.display_name) },
        { title: '状态', render: (c) => { const [label, kind] = RPC_STATUS[c.status] || [c.status, 'neutral']; return badge(label, kind); } },
        { title: '成功 / 失败', render: (c) => `${c.success_count} / ${c.failure_count}` },
        { title: '成功率', render: (c) => (c.has_data ? fmtPercent(c.success_rate) : '-') },
        { title: '最新区块', render: (c) => (c.latest_block_height ? fmtNumber(c.latest_block_height, 0) : '-') },
        { title: '最近同步', render: (c) => fmtTime(c.last_sync_at), class: 'nowrap' },
      ], payload.chains || []),
    );
  }

  refresh();
  const stop = streamEvents('/admin/api/v1/dashboard/rpc-stats', (event, data) => {
    if (event === 'rpc_stats' && data && data.data) renderRpc(data.data);
  });
  return stop;
}
