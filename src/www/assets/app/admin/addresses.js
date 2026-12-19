import { get, post, patch, del, errnoMessage } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, toggle, confirmDialog, formDialog, modal, copyButton, badge } from '../core/dom.js';
import { fmtTime, networkName } from '../core/format.js';
import { pageHeader, networkOptions } from './common.js';

export default async function render(el) {
  const nets = await networkOptions();
  const network = h('select', null, [{ value: '', label: '全部网络' }, ...nets].map((o) => h('option', { value: o.value }, o.label)));
  const status = h('select', null, h('option', { value: '' }, '全部状态'), h('option', { value: '1' }, '已启用'), h('option', { value: '2' }, '已停用'));
  const keyword = h('input', { type: 'search', placeholder: '地址或备注' });
  const listBox = h('div');
  keyword.addEventListener('keydown', (e) => e.key === 'Enter' && load());

  mount(
    el,
    pageHeader('收款地址', button('批量导入', openImport, 'secondary'), button('添加地址', openAdd, 'primary')),
    h('div', { class: 'notice info' }, '这里只保存收款地址（公开地址），系统不需要也不会保存任何私钥或助记词。'),
    card(null, h('div', { class: 'filters' }, network, status, keyword, button('搜索', load, 'primary')), listBox),
  );

  async function load() {
    mount(listBox, loading());
    try {
      const rows = await get('/admin/api/v1/wallets', { network: network.value, status: status.value, keyword: keyword.value.trim() });
      mount(listBox, table([
        { title: '网络', render: (w) => networkName(w.network) },
        { title: '地址', render: (w) => h('span', { class: 'row' }, h('code', null, w.address), copyButton(w.address)) },
        { title: '备注', key: 'remark' },
        { title: '来源', render: (w) => (w.source === 'import' ? badge('批量导入') : badge('手动添加')) },
        { title: '订单数', key: 'order_count' },
        { title: '启用', render: (w) => toggle(w.status === 1, async (on) => {
          await post(`/admin/api/v1/wallets/${w.id}/status`, { status: on ? 1 : 2 });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '添加时间', render: (w) => fmtTime(w.created_at), class: 'nowrap' },
        { title: '', render: (w) => h('div', { class: 'row' },
          button('备注', () => formDialog({
            title: '修改备注',
            fields: [{ name: 'remark', label: '备注', value: w.remark }],
            submit: async (v) => { await patch(`/admin/api/v1/wallets/${w.id}`, v); toast('已保存', 'success'); load(); },
          }), 'ghost small'),
          button('删除', async () => {
            if (!(await confirmDialog(`确定删除地址 ${w.address} 吗？`, { danger: true }))) return;
            try {
              await del(`/admin/api/v1/wallets/${w.id}`);
              toast('已删除', 'success');
              load();
            } catch (error) {
              showError(error);
            }
          }, 'ghost small')) },
      ], rows, { emptyText: '还没有收款地址' }));
    } catch (error) {
      mount(listBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  function openAdd() {
    formDialog({
      title: '添加收款地址',
      fields: [
        { name: 'network', label: '网络', type: 'select', options: nets, value: nets[0] && nets[0].value, required: true },
        { name: 'address', label: '地址', required: true },
        { name: 'remark', label: '备注' },
      ],
      submit: async (v) => {
        await post('/admin/api/v1/wallets', v);
        toast('已添加', 'success');
        load();
      },
    });
  }

  function openImport() {
    formDialog({
      title: '批量导入地址',
      fields: [
        { name: 'network', label: '网络', type: 'select', options: nets, value: nets[0] && nets[0].value, required: true },
        { name: 'addresses', label: '地址列表', type: 'textarea', rows: 8, required: true, hint: '每行一个地址。' },
      ],
      submitLabel: '导入',
      submit: async (v) => {
        const addresses = v.addresses.split(/\s+/).map((s) => s.trim()).filter(Boolean);
        const results = await post('/admin/api/v1/wallets/batch-import', { network: v.network, addresses });
        const ok = results.filter((r) => r.ok).length;
        modal({
          title: `导入结果：成功 ${ok}，失败 ${results.length - ok}`,
          wide: true,
          body: table([
            { title: '地址', render: (r) => h('code', null, r.address) },
            { title: '结果', render: (r) => (r.ok ? badge('成功', 'success') : badge(errnoMessage(r.error_code, r.error), 'danger')) },
          ], results),
          actions: [{ label: '关闭', kind: 'primary', onClick: (c) => c() }],
        });
        load();
      },
    });
  }

  load();
}
