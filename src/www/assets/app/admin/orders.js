import { get, post, download } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, actionButton, modal, confirmDialog, formDialog, copyButton } from '../core/dom.js';
import { fmtTime, networkName, shortText, ORDER_STATUS } from '../core/format.js';
import { pageHeader, statusBadge, pager, networkOptions } from './common.js';

const toUnix = (value) => (value ? Math.floor(new Date(value).getTime() / 1000) : '');

export default async function render(el) {
  const initial = new URLSearchParams(location.search);
  const paymentState = o => o.status===1 && o.native_seen_at>0 ? statusBadge(5) : statusBadge(o.status);
  const filters = { keyword: initial.get('keyword') || '', network: '', token: '', address: '', status: '', start: '', end: '' };
  let page = 1;
  const pageSize = 20;

  const nets = await networkOptions({ includeAll: true });
  const keyword = h('input', { type: 'search', placeholder: '订单号 / 商户订单号', value: filters.keyword });
  const network = h('select', null, nets.map((o) => h('option', { value: o.value }, o.label)));
  const token = h('input', { type: 'text', placeholder: '币种，如 USDT' });
  const address = h('input', { type: 'text', placeholder: '收款地址' });
  const status = h('select', null, h('option', { value: '' }, '全部状态'), Object.entries(ORDER_STATUS).map(([v, s]) => h('option', { value: v }, s.label)));
  const start = h('input', { type: 'datetime-local', title: '开始时间' });
  const end = h('input', { type: 'datetime-local', title: '结束时间' });
  const listBox = h('div');

  const readFilters = () => {
    Object.assign(filters, { keyword: keyword.value.trim(), network: network.value, token: token.value.trim(), address: address.value.trim(), status: status.value, start: start.value, end: end.value });
  };
  const query = () => ({
    keyword: filters.keyword,
    network: filters.network ? [filters.network] : undefined,
    token: filters.token.toUpperCase(),
    address: filters.address,
    status: filters.status ? [filters.status] : undefined,
    start_at: toUnix(filters.start),
    end_at: toUnix(filters.end),
  });
  const search = () => {
    readFilters();
    page = 1;
    load();
  };
  keyword.addEventListener('keydown', (e) => e.key === 'Enter' && search());

  mount(
    el,
    pageHeader('订单', actionButton('导出 CSV', () => download('/admin/api/v1/orders/export', query(), 'orders.csv'))),
    card(null, h('div', { class: 'filters' }, keyword, network, token, address, status, start, end, button('搜索', search, 'primary')), listBox),
  );

  async function load() {
    mount(listBox, loading());
    try {
      const data = await get('/admin/api/v1/orders', { ...query(), page, page_size: pageSize });
      mount(
        listBox,
        table([
          { title: '订单号', render: (o) => h('a', { href: '#', class: 'mono', on: { click: (e) => { e.preventDefault(); openDetail(o.trade_id); } } }, o.trade_id) },
          { title: '商户订单号', render: (o) => h('span', { class: 'mono', title: o.order_id }, shortText(o.order_id, 12, 6)) },
          { title: '订单金额', render: (o) => `${o.amount} ${o.currency || ''}`, class: 'nowrap' },
          { title: '实付', render: (o) => (o.actual_amount ? `${o.native_received || o.actual_amount} ${o.token}` : '-'), class: 'nowrap' },
          { title: '网络', render: (o) => (o.network ? networkName(o.network) : '-') },
          { title: '收款地址', render: (o) => h('span', { class: 'mono', title: o.receive_address }, shortText(o.receive_address)) },
          { title: '状态', render: paymentState },
          { title: '回调', render: (o) => ((o.status === 2 || (o.status === 3 && o.reliable_delivery)) ? (o.callback_confirm === 1 ? '已成功' : `未成功（${o.callback_num} 次）`) : '-'), class: 'nowrap' },
          { title: '创建时间', render: (o) => fmtTime(o.created_at), class: 'nowrap' },
        ], data.list),
        pager({ page: data.page, pageSize: data.page_size, total: data.total }, (p) => { page = p; load(); }),
      );
    } catch (error) {
      mount(listBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  async function openDetail(tradeId) {
    let order;
    try {
      order = await get(`/admin/api/v1/orders/${encodeURIComponent(tradeId)}/with-sub`);
    } catch (error) {
      showError(error);
      return;
    }
    const row = (label, value) => [h('dt', null, label), h('dd', null, value === '' || value === undefined || value === null ? '-' : value)];
    const mono = (v) => (v ? h('span', { class: 'row' }, h('code', null, v), copyButton(v)) : '-');
    const details = (o) => h('dl', { class: 'kv' },
      row('订单号', mono(o.trade_id)),
      row('商户订单号', mono(o.order_id)),
      row('状态', paymentState(o)),
      ...(o.confirm_until ? [
        row('付款截止',new Date(o.expiration_time_seconds*1000).toLocaleString()),
        row('首次检测到上链',o.native_seen_at?new Date(o.native_seen_at*1000).toLocaleString():'—'),
        row('确认截止',new Date(o.confirm_until*1000).toLocaleString()),
        row('确认完成',o.native_confirmed_at?new Date(o.native_confirmed_at*1000).toLocaleString():'—'),
      ]:[]),
      row('订单金额', `${o.amount} ${o.currency || ''}`),
      row(o.native_received ? '订单应付' : '实付金额', o.actual_amount ? `${o.actual_amount} ${o.token}` : '-'),
      o.native_received ? row('链上实收', o.native_received + ' ' + o.token) : null,
      row('网络', o.network ? networkName(o.network) : '-'),
      row('支付方式', o.pay_provider),
      row('收款地址', mono(o.receive_address)),
      row('交易哈希', mono(o.block_transaction_id)),
      o.review_transaction_hash ? row('待复核交易', mono(o.review_transaction_hash)) : null,
      row('接入类型', o.payment_type),
      row('商品名称', o.name),
      row('回调地址', o.notify_url),
      row('回跳地址', o.redirect_url),
      row('回调状态', o.callback_confirm === 1 ? '已成功' : `未成功（已尝试 ${o.callback_num} 次）`),
      row('创建时间', fmtTime(o.created_at)),
      row('更新时间', fmtTime(o.updated_at)));

    const actions = [];
    if ([1, 4].includes(order.status)) {
      actions.push({ label: '关闭订单', kind: 'danger', onClick: async (close) => {
        if (!(await confirmDialog('确定关闭该订单吗？关闭后订单变为已过期。', { danger: true }))) return;
        try {
          await post(`/admin/api/v1/orders/${encodeURIComponent(order.trade_id)}/close`);
          toast('订单已关闭', 'success');
          close();
          load();
        } catch (error) {
          showError(error);
        }
      } });
    }
    if ([1, 3, 6].includes(order.status)) {
      actions.push({ label: '人工补单', kind: 'secondary', onClick: (close) => {
        formDialog({
          title: '人工补单',
          intro: '输入该订单对应的链上交易哈希。系统会到链上核验收款地址、币种、金额和时间，全部一致才会标记为已支付。',
          fields: [{ name: 'block_transaction_id', label: '交易哈希', required: true }],
          submitLabel: '核验并补单',
          submit: async (values) => {
            await post(`/admin/api/v1/orders/${encodeURIComponent(order.trade_id)}/mark-paid`, values);
            toast('已核验并标记为支付成功', 'success');
            close();
            load();
          },
        });
      } });
    }
    if (order.status === 2) {
      actions.push({ label: '重发回调', kind: 'secondary', onClick: async () => {
        try {
          await post(`/admin/api/v1/orders/${encodeURIComponent(order.trade_id)}/resend-callback`);
          toast('已重新加入回调队列', 'success');
        } catch (error) {
          showError(error);
        }
      } });
    }
    actions.push({ label: '关闭', kind: 'primary', onClick: (close) => close() });

    const subs = order.sub_orders || [];
    modal({
      title: '订单详情',
      wide: true,
      body: [
        details(order),
        subs.length
          ? h('div', { class: 'stack' }, h('h4', null, `支付尝试（${subs.length}）`), table([
            { title: '订单号', render: (o) => h('span', { class: 'mono' }, o.trade_id) },
            { title: '实付', render: (o) => (o.actual_amount ? `${o.native_received || o.actual_amount} ${o.token}` : '-') },
            { title: '网络', render: (o) => networkName(o.network) },
            { title: '收款地址', render: (o) => h('span', { class: 'mono', title: o.receive_address }, shortText(o.receive_address)) },
            { title: '交易哈希', render: (o) => h('span', { class: 'mono', title: o.block_transaction_id }, shortText(o.block_transaction_id) || '-') },
            { title: '状态', render: paymentState },
          ], subs))
          : null,
      ],
      actions,
    });
  }

  load();
}
