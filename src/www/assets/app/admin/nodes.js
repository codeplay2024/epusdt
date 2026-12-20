import { watchWallets } from './managed.js';
import { requestRaw } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, actionButton, toggle, confirmDialog, formDialog, badge, modal } from '../core/dom.js';
import { fmtTime, fmtNumber, networkName, shortText } from '../core/format.js';
import { streamEvents } from '../core/sse.js';
import { pageHeader } from './common.js';

const BASE = '/admin/api/v1/chainscanner';
const raw = (method, path, options) => requestRaw(method, BASE + path, options);

const PURPOSES = [
  { value: 'general', label: '扫描与自动核验' },
  { value: 'manual_verify', label: '仅人工补单核验' },
  { value: 'both', label: '全部用途' },
];
const ORIGINS = { builtin: '内置', config: '配置文件', custom: '手动添加', fallback: '备用', chainlist: 'ChainList 发现', openchainbench: 'OpenChainBench 发现', comparenodes: 'CompareNodes 发现' };
const STATUS = { ok: ['正常', 'success'], untested: ['未检测', 'neutral'], unavailable: ['不可用', 'danger'], timeout: ['超时', 'warning'] };

export default async function render(el) {
  const walletBox = h('div');
  const connectionBox = h('div', null, loading());
  const progressBox = h('div', null, loading('正在连接扫描进度…'));
  const nodesBox = h('div');
  const blacklistBox = h('div');
  const networkFilter = h('select', null, h('option', { value: '' }, '全部网络'));
  networkFilter.addEventListener('change', loadNodes);
  let protocols = {};

  mount(
    el,
    pageHeader('扫描节点', button('迁移旧节点', openMigration, 'secondary')),
    card('扫描器连接', connectionBox),
    card('扫描进度（实时）', progressBox),
    walletBox,
    card('节点',
      h('div', { class: 'filters' }, networkFilter,
        button('添加节点', () => openAdd(false), 'primary'),
        button('添加备用节点', () => openAdd(true), 'secondary'),
        actionButton('检测全部节点', async () => {
          const res = await raw('POST', '/admin/nodes/test', { query: { network: networkFilter.value, include_manual: true } });
          toast(`检测完成：${(res || []).length} 个节点`, 'success');
          loadNodes();
        })),
      h('p', { class: 'muted small' }, '优先使用你自己掌控或付费的节点。自动发现的公共节点默认不参与扫描和核验（见 .env 中 chainscanner_discovery）。'),
      nodesBox),
    card('节点黑名单', h('p', { class: 'muted small' }, '支持域名、IP、exact:主机名、keyword:关键词。被拉黑的主机不会被用于扫描和核验。'), blacklistBox),
  );

  async function loadConnection() {
    try {
      const info = await raw('GET', '/admin/connection');
      protocols = info.protocols || {};
      const networks = Object.keys(protocols).sort();
      mount(networkFilter, h('option', { value: '' }, '全部网络'), networks.map((n) => h('option', { value: n }, networkName(n))));
      mount(connectionBox, h('dl', { class: 'kv' },
        h('dt', null, '模式'), h('dd', null, info.embedded ? '内置扫描器（随 EPUSDT 运行）' : '外部扫描器'),
        info.target ? [h('dt', null, '地址'), h('dd', null, h('code', null, info.target))] : null,
        h('dt', null, '支持的网络'), h('dd', null, networks.map((n) => networkName(n)).join('、') || '-')));
    } catch (error) {
      mount(connectionBox, h('div', { class: 'notice danger' }, `无法连接扫描器：${error.message}`));
    }
  }

  function renderProgress(rows) {
    mount(progressBox, table([
      { title: '网络', render: (p) => networkName(p.network) },
      { title: '状态', key: 'status' },
      { title: '已扫描高度', render: (p) => fmtNumber(p.cursor_height, 0) },
      { title: '目标高度', render: (p) => fmtNumber(p.target_height, 0) },
      { title: '延迟', render: (p) => (p.lag_ms ? `${(p.lag_ms / 1000).toFixed(1)} 秒` : '-') },
      { title: '成功 / 失败区间', render: (p) => `${p.scan_success_count || 0} / ${p.scan_failure_count || 0}` },
    ], rows || [], { emptyText: '暂无正在扫描的网络（没有待支付订单时扫描器会空闲）' }));
  }

  async function loadNodes() {
    mount(nodesBox, loading());
    try {
      const rows = await raw('GET', '/admin/nodes', { query: { network: networkFilter.value } });
      mount(nodesBox, table([
        { title: '网络', render: (n) => networkName(n.network) },
        { title: '地址', render: (n) => h('code', { title: n.url }, shortText(n.url, 28, 10)) },
        { title: '协议', key: 'protocol' },
        { title: '来源', render: (n) => ORIGINS[n.origin] || n.origin },
        { title: '角色', render: (n) => (n.role === 'fallback' ? badge('备用', 'info') : '常规') },
        { title: '用途', render: (n) => (PURPOSES.find((p) => p.value === n.purpose) || { label: n.purpose }).label },
        { title: '权重', key: 'weight' },
        { title: '状态', render: (n) => { const [label, kind] = STATUS[n.status] || [n.status || '-', 'neutral']; return h('span', { title: n.read_failure || '' }, badge(label, kind)); } },
        { title: '高度', render: (n) => (n.height ? fmtNumber(n.height, 0) : '-') },
        { title: '延迟', render: (n) => (n.latency_ms ? `${n.latency_ms} ms` : '-') },
        { title: '检测时间', render: (n) => fmtTime(n.checked_at_ms), class: 'nowrap' },
        { title: '启用', render: (n) => toggle(n.enabled, async (on) => {
          await raw('PATCH', `/admin/nodes/${n.id}`, { body: { enabled: on } });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '', render: (n) => h('div', { class: 'row' },
          actionButton('检测', async () => {
            const res = await raw('POST', `/admin/nodes/${n.id}/test`);
            toast(`状态：${(STATUS[res.status] || [res.status])[0]}${res.latency_ms ? `，${res.latency_ms} ms` : ''}`, res.status === 'ok' ? 'success' : 'error');
            loadNodes();
          }, 'ghost small'),
          button('编辑', () => formDialog({
            title: '编辑节点',
            fields: [
              { name: 'url', label: '地址', value: n.url, required: true },
              { name: 'purpose', label: '用途', type: 'select', options: PURPOSES, value: n.purpose },
              { name: 'weight', label: '权重', type: 'number', min: 1, value: n.weight || 1 },
              { name: 'api_key', label: 'API Key（留空表示不修改）', type: 'password' },
            ],
            submit: async (v) => {
              const body = { url: v.url, purpose: v.purpose, weight: v.weight || 1 };
              if (v.api_key) body.api_key = v.api_key;
              await raw('PATCH', `/admin/nodes/${n.id}`, { body });
              toast('已保存', 'success');
              loadNodes();
            },
          }), 'ghost small'),
          button('删除', async () => {
            if (!(await confirmDialog(`确定删除节点 ${n.url} 吗？`, { danger: true }))) return;
            try {
              await raw('DELETE', `/admin/nodes/${n.id}`);
              toast('已删除', 'success');
              loadNodes();
            } catch (error) {
              showError(error);
            }
          }, 'ghost small')) },
      ], rows || []));
    } catch (error) {
      mount(nodesBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  function openAdd(fallback) {
    const networks = Object.keys(protocols).sort();
    if (!networks.length) {
      toast('扫描器尚未返回支持的网络', 'error');
      return;
    }
    const first = networkFilter.value || networks[0];
    const { form } = formDialog({
      title: fallback ? '添加备用节点' : '添加节点',
      intro: fallback ? '备用节点只在常规节点读取失败时使用，适合付费的历史数据节点。' : null,
      fields: [
        { name: 'network', label: '网络', type: 'select', value: first, options: networks.map((n) => ({ value: n, label: networkName(n) })), required: true },
        { name: 'protocol', label: '协议', type: 'select', options: (protocols[first] || []).map((p) => ({ value: p, label: p })), required: true },
        { name: 'url', label: '地址', required: true, placeholder: 'https://…' },
        { name: 'api_key', label: 'API Key', type: 'password' },
        { name: 'history_url', label: '历史数据节点地址（部分协议需要）' },
        { name: 'history_api_key', label: '历史数据节点 API Key', type: 'password' },
        { name: 'purpose', label: '用途', type: 'select', options: fallback ? PURPOSES.filter((p) => p.value !== 'manual_verify') : PURPOSES, value: 'general' },
        { name: 'weight', label: '权重', type: 'number', min: 1, value: 1 },
        { name: 'enabled', label: '立即启用', type: 'checkbox', value: true },
      ],
      submit: async (v) => {
        const body = { ...v, weight: v.weight || 1 };
        for (const key of ['api_key', 'history_url', 'history_api_key']) if (!body[key]) delete body[key];
        await raw('POST', fallback ? '/admin/nodes/fallback' : '/admin/nodes', { body });
        toast('已添加', 'success');
        loadNodes();
      },
    });
    const networkInput = form.inputs.network.input;
    const protocolInput = form.inputs.protocol.input;
    networkInput.addEventListener('change', () => {
      mount(protocolInput, (protocols[networkInput.value] || []).map((p) => h('option', { value: p }, p)));
    });
  }

  async function loadBlacklist() {
    mount(blacklistBox, loading());
    try {
      const rows = await raw('GET', '/admin/blacklist');
      const input = h('input', { type: 'text', placeholder: 'bad-rpc.example.com', style: { width: '280px' } });
      mount(blacklistBox,
        h('div', { class: 'filters' }, input, actionButton('加入黑名单', async () => {
          const host = input.value.trim();
          if (!host) return;
          await raw('PUT', `/admin/blacklist/${encodeURIComponent(host)}`);
          toast('已加入黑名单', 'success');
          loadBlacklist();
          loadNodes();
        }, 'primary')),
        table([
          { title: '规则', render: (r) => h('code', null, r.host) },
          { title: '来源', render: (r) => (r.source === 'config' ? '配置文件' : '后台添加') },
          { title: '', render: (r) => (r.source === 'config' ? h('span', { class: 'muted small' }, '需在配置文件中移除') : actionButton('移除', async () => {
            await raw('DELETE', `/admin/blacklist/${encodeURIComponent(r.host)}`);
            toast('已移除', 'success');
            loadBlacklist();
          }, 'ghost small')) },
        ], rows || [], { emptyText: '黑名单为空' }));
    } catch (error) {
      mount(blacklistBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  async function openMigration() {
    let report;
    try {
      report = await raw('GET', '/admin/migration');
    } catch (error) {
      showError(error);
      return;
    }
    const conflicts = report.conflicts || [];
    modal({
      title: '迁移旧版 RPC 节点',
      wide: true,
      body: [
        h('p', { class: 'muted' }, '把旧版本保存在 EPUSDT 数据库中的 RPC 节点导入到当前扫描器。'),
        h('dl', { class: 'kv' },
          h('dt', null, '目标扫描器'), h('dd', null, h('code', null, report.target || '-')),
          h('dt', null, '待迁移'), h('dd', null, String(report.pending || 0)),
          h('dt', null, '已完成'), h('dd', null, String(report.completed || 0))),
        conflicts.length ? table([
          { title: '网络', render: (c) => networkName(c.network) },
          { title: '主机', render: (c) => h('code', null, c.host) },
          { title: '原因', key: 'reason' },
        ], conflicts) : null,
      ],
      actions: [
        { label: '关闭', onClick: (c) => c() },
        { label: '执行迁移', kind: 'primary', onClick: async (close) => {
          if (!report.pending) {
            toast('没有需要迁移的节点');
            return;
          }
          try {
            const res = await raw('POST', '/admin/migration', { body: { store_id: report.store_id, target: report.target } });
            toast(`迁移完成：${res.completed || 0} 个`, 'success');
            close();
            loadNodes();
          } catch (error) {
            showError(error);
          }
        } },
      ],
    });
  }

  await loadConnection();
  loadNodes();
  loadBlacklist();
  const endWallets = watchWallets(walletBox);
  const endStream = streamEvents(`${BASE}/admin/progress/stream`, (event, data) => {
    if (event === 'progress') renderProgress(Array.isArray(data) ? data : []);
    else if (event === 'scanner_error') mount(progressBox, h('div', { class: 'notice' }, '扫描器暂时不可用，正在重试…'));
  });
  return () => { endWallets(); endStream(); };
}
