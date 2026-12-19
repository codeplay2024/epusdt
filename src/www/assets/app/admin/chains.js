import { get, post, patch, del } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, toggle, confirmDialog, formDialog } from '../core/dom.js';
import { networkName } from '../core/format.js';
import { pageHeader, loadChains } from './common.js';

export default async function render(el) {
  const chainsBox = h('div');
  const tokensBox = h('div');
  const tokenNetwork = h('select');
  tokenNetwork.addEventListener('change', loadTokens);

  mount(
    el,
    pageHeader('链与代币'),
    card('链', h('p', { class: 'muted' }, '关闭的链不会出现在收银台，也不会扫描。确认数越大越安全，但到账确认越慢。'), chainsBox),
    card('代币', h('div', { class: 'filters' }, tokenNetwork, button('添加代币', openAddToken, 'primary')),
      h('p', { class: 'muted small' }, '合约地址务必核对官方来源。填错合约地址可能导致收到假币也被确认。原生币（如 TRX、ETH）合约地址留空。'),
      tokensBox),
  );

  let chains = [];

  async function loadChainList() {
    mount(chainsBox, loading());
    try {
      chains = await loadChains(true);
      mount(chainsBox, table([
        { title: '网络', render: (c) => h('code', null, c.network) },
        { title: '显示名称', render: (c) => networkName(c.network, c.display_name) },
        { title: '最少确认数', key: 'min_confirmations' },
        { title: '扫描间隔（秒）', key: 'scan_interval_sec' },
        { title: '启用', render: (c) => toggle(c.enabled, async (on) => {
          await patch(`/admin/api/v1/chains/${encodeURIComponent(c.network)}`, { enabled: on });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '', render: (c) => button('编辑', () => formDialog({
          title: `编辑链 ${c.network}`,
          fields: [
            { name: 'display_name', label: '显示名称', value: c.display_name },
            { name: 'min_confirmations', label: '最少确认数', type: 'number', min: 1, value: c.min_confirmations, required: true },
            { name: 'scan_interval_sec', label: '扫描间隔（秒）', type: 'number', min: 1, value: c.scan_interval_sec, required: true },
          ],
          submit: async (v) => {
            await patch(`/admin/api/v1/chains/${encodeURIComponent(c.network)}`, v);
            toast('已保存', 'success');
            loadChainList();
          },
        }), 'ghost small') },
      ], chains));
      const selected = tokenNetwork.value;
      mount(tokenNetwork, h('option', { value: '' }, '全部网络'), chains.map((c) => h('option', { value: c.network, selected: c.network === selected }, networkName(c.network, c.display_name))));
    } catch (error) {
      mount(chainsBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  async function loadTokens() {
    mount(tokensBox, loading());
    try {
      const rows = await get('/admin/api/v1/chain-tokens', { network: tokenNetwork.value });
      mount(tokensBox, table([
        { title: '网络', render: (t) => networkName(t.network) },
        { title: '币种', render: (t) => h('strong', null, t.symbol) },
        { title: '合约地址 / 资产 ID', render: (t) => (t.contract_address ? h('code', null, t.contract_address) : h('span', { class: 'muted' }, '原生币')) },
        { title: '精度', key: 'decimals' },
        { title: '最小金额', key: 'min_amount' },
        { title: '启用', render: (t) => toggle(t.enabled, async (on) => {
          await post(`/admin/api/v1/chain-tokens/${t.id}/status`, { enabled: on });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '', render: (t) => h('div', { class: 'row' },
          button('编辑', () => formDialog({
            title: `编辑 ${t.network} / ${t.symbol}`,
            fields: [
              { name: 'contract_address', label: '合约地址 / 资产 ID', value: t.contract_address },
              { name: 'decimals', label: '精度', type: 'number', min: 0, max: 36, value: t.decimals, required: true },
              { name: 'min_amount', label: '最小金额', type: 'number', min: 0, step: 'any', value: t.min_amount },
            ],
            submit: async (v) => {
              await patch(`/admin/api/v1/chain-tokens/${t.id}`, { ...v, min_amount: v.min_amount ?? 0 });
              toast('已保存', 'success');
              loadTokens();
            },
          }), 'ghost small'),
          button('删除', async () => {
            if (!(await confirmDialog(`确定删除 ${t.network} 上的 ${t.symbol} 吗？`, { danger: true }))) return;
            try {
              await del(`/admin/api/v1/chain-tokens/${t.id}`);
              toast('已删除', 'success');
              loadTokens();
            } catch (error) {
              showError(error);
            }
          }, 'ghost small')) },
      ], rows));
    } catch (error) {
      mount(tokensBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  function openAddToken() {
    formDialog({
      title: '添加代币',
      fields: [
        { name: 'network', label: '网络', type: 'select', value: tokenNetwork.value || (chains[0] && chains[0].network), options: chains.map((c) => ({ value: c.network, label: networkName(c.network, c.display_name) })), required: true },
        { name: 'symbol', label: '币种符号', required: true, placeholder: 'USDT' },
        { name: 'contract_address', label: '合约地址 / 资产 ID', hint: 'Aptos 填写 Move 资产 ID；原生币留空。' },
        { name: 'decimals', label: '精度', type: 'number', min: 0, max: 36, value: 6, required: true },
        { name: 'min_amount', label: '最小金额', type: 'number', min: 0, step: 'any', value: 0 },
        { name: 'enabled', label: '立即启用', type: 'checkbox', value: true },
      ],
      submit: async (v) => {
        await post('/admin/api/v1/chain-tokens', { ...v, symbol: v.symbol.toUpperCase(), min_amount: v.min_amount ?? 0 });
        toast('已添加', 'success');
        loadTokens();
      },
    });
  }

  await loadChainList();
  loadTokens();
}
