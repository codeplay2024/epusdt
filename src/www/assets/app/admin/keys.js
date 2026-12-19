import { get, post, patch, del } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, toggle, confirmDialog, formDialog, modal, copyButton } from '../core/dom.js';
import { fmtTime } from '../core/format.js';
import { pageHeader } from './common.js';

function showSecret(title, pid, secret) {
  modal({
    title,
    body: [
      h('div', { class: 'notice' }, '请妥善保存密钥。任何拿到 PID 和密钥的人都可以以商户身份创建订单。'),
      h('dl', { class: 'kv' },
        h('dt', null, 'PID'), h('dd', null, h('code', null, pid)),
        h('dt', null, '密钥'), h('dd', null, h('div', { class: 'secret' }, h('code', null, secret)))),
      copyButton(secret, '复制密钥'),
    ],
    actions: [{ label: '我已保存', kind: 'primary', onClick: (c) => c() }],
  });
}

const keyFields = (k = {}) => [
  { name: 'name', label: '名称', value: k.name, required: true },
  { name: 'notify_url', label: '默认回调地址', value: k.notify_url, placeholder: 'https://merchant.example.com/notify', hint: '商户下单未传 notify_url 时使用。必须是公网 http/https 地址。' },
  { name: 'ip_whitelist', label: 'IP 白名单', value: k.ip_whitelist, placeholder: '1.2.3.4,10.0.0.0/8', hint: '逗号分隔的 IP 或 CIDR，留空表示不限制。' },
];

export default async function render(el) {
  const listBox = h('div');
  const origin = location.origin;
  mount(
    el,
    pageHeader('API 密钥', button('创建密钥', openCreate, 'primary')),
    card(null, listBox),
    card('接入信息',
      h('dl', { class: 'kv' },
        h('dt', null, 'GMPay 下单接口'), h('dd', null, h('code', null, `POST ${origin}/payments/gmpay/v1/order/create-transaction`)),
        h('dt', null, '签名方式'), h('dd', null, '参数按键名排序拼接后，用密钥做 HMAC-SHA256，结果为小写十六进制'),
        h('dt', null, 'EPay 兼容接口'), h('dd', null, h('code', null, `${origin}/payments/epay/v1/order/create-transaction/submit.php`)),
        h('dt', null, 'EPay 查询接口'), h('dd', null, h('code', null, `${origin}/payments/epay/v1/order/create-transaction/api.php`)),
        h('dt', null, 'EPay 签名方式'), h('dd', null, 'MD5（兼容旧版易支付）'))),
  );

  async function load() {
    mount(listBox, loading());
    try {
      const rows = await get('/admin/api/v1/api-keys');
      mount(listBox, table([
        { title: 'PID', render: (k) => h('code', null, k.pid) },
        { title: '名称', key: 'name' },
        { title: '默认回调地址', render: (k) => k.notify_url || '-' },
        { title: 'IP 白名单', render: (k) => k.ip_whitelist || '不限制' },
        { title: '调用次数', key: 'call_count' },
        { title: '最近使用', render: (k) => fmtTime(k.last_used_at), class: 'nowrap' },
        { title: '启用', render: (k) => toggle(k.status === 1, async (on) => {
          await post(`/admin/api/v1/api-keys/${k.id}/status`, { status: on ? 1 : 2 });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '', render: (k) => h('div', { class: 'row' },
          button('查看密钥', async () => {
            if (!(await confirmDialog('确定显示该密钥的明文吗？请确认周围无人旁观。'))) return;
            try {
              const res = await get(`/admin/api/v1/api-keys/${k.id}/secret`);
              showSecret('API 密钥', k.pid, res.secret_key);
            } catch (error) {
              showError(error);
            }
          }, 'ghost small'),
          button('编辑', () => formDialog({
            title: '编辑 API 密钥',
            fields: keyFields(k),
            submit: async (v) => { await patch(`/admin/api/v1/api-keys/${k.id}`, v); toast('已保存', 'success'); load(); },
          }), 'ghost small'),
          button('重置密钥', async () => {
            if (!(await confirmDialog('重置后旧密钥立即失效，使用旧密钥的商户将无法下单。确定继续吗？', { danger: true }))) return;
            try {
              const res = await post(`/admin/api/v1/api-keys/${k.id}/rotate-secret`);
              showSecret('新的 API 密钥', k.pid, res.secret_key);
            } catch (error) {
              showError(error);
            }
          }, 'ghost small'),
          button('删除', async () => {
            if (!(await confirmDialog(`确定删除密钥「${k.name}」（PID ${k.pid}）吗？`, { danger: true }))) return;
            try {
              await del(`/admin/api/v1/api-keys/${k.id}`);
              toast('已删除', 'success');
              load();
            } catch (error) {
              showError(error);
            }
          }, 'ghost small')) },
      ], rows, { emptyText: '还没有 API 密钥' }));
    } catch (error) {
      mount(listBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  function openCreate() {
    formDialog({
      title: '创建 API 密钥',
      fields: keyFields(),
      submit: async (v) => {
        const res = await post('/admin/api/v1/api-keys', v);
        showSecret('API 密钥已创建', res.pid, res.secret_key);
        load();
      },
    });
  }

  load();
}
