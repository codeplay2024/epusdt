import { get, post, patch, del } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, toggle, confirmDialog, modal, copyButton } from '../core/dom.js';
import { fmtTime, networkName } from '../core/format.js';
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

function scopeLabel(k) {
  return k.asset_scope === 'custom' ? '指定地址和币种' : '全部可用';
}

export default async function render(el) {
  const listBox = h('div');
  const origin = location.origin;
  mount(
    el,
    pageHeader('API 密钥', button('创建密钥', () => openEditor(), 'primary')),
    card(null, listBox),
    card('对接文档',
      h('p', null, '商户用本站地址、PID 和密钥调用接口。查询当前 PID 可用币种时，必须带签名，不能只靠公开配置接口。'),
      h('dl', { class: 'kv' },
        h('dt', null, '查询可用币种'), h('dd', null, h('code', null, `POST ${origin}/payments/gmpay/v1/assets`)),
        h('dt', null, 'GMPay 下单'), h('dd', null, h('code', null, `POST ${origin}/payments/gmpay/v1/order/create-transaction`)),
        h('dt', null, '签名方式'), h('dd', null, '参数按键名排序拼接后，用密钥做 HMAC-SHA256，结果为小写十六进制，放在 signature 字段。'),
        h('dt', null, 'EPay 兼容下单'), h('dd', null, h('code', null, `${origin}/payments/epay/v1/order/create-transaction/submit.php`)),
        h('dt', null, 'EPay 查询'), h('dd', null, h('code', null, `${origin}/payments/epay/v1/order/create-transaction/api.php`)),
        h('dt', null, 'EPay 签名'), h('dd', null, 'MD5（兼容旧版易支付）')),
      h('p', { class: 'muted' }, '查询示例：请求体包含 pid、signature。服务端校验通过后，只返回该 PID 被允许的网络和币种。'),
      h('pre', { class: 'code' }, `POST /payments/gmpay/v1/assets
{
  "pid": "1000",
  "signature": "按签名规则计算"
}`),
      h('p', { class: 'muted' }, '下单时，如果该 PID 被限定了币种或地址，传入未授权的 network/token 会被拒绝。收银台切换到 OkPay 或 X Layer 时同样受此限制。不同 PID 不能共用同一个收款地址。'),
      h('p', { class: 'muted' }, '公开接口 GET /payments/gmpay/v1/config 仍返回全站收银台配置，不代表某个 PID 的授权范围。')),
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
        { title: '收款范围', render: (k) => scopeLabel(k) },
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
          button('编辑', () => openEditor(k), 'ghost small'),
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

  async function openEditor(existing) {
    try {
      const [wallets, tokens] = await Promise.all([
        get('/admin/api/v1/wallets'),
        get('/admin/api/v1/chain-tokens'),
      ]);
      const name = h('input', { value: existing?.name || '', required: true });
      const notify = h('input', { value: existing?.notify_url || '', placeholder: 'https://merchant.example.com/notify' });
      const whitelist = h('input', { value: existing?.ip_whitelist || '', placeholder: '1.2.3.4,10.0.0.0/8' });
      const scope = h('select', null,
        h('option', { value: 'all', selected: !existing || existing.asset_scope !== 'custom' }, '全部可用地址和币种'),
        h('option', { value: 'custom', selected: existing?.asset_scope === 'custom' }, '仅使用下方勾选的地址和币种'));
      const selectedWallets = new Set((existing?.wallet_ids || []).map(String));
      const selectedAssets = new Set((existing?.assets || []).map((a) => `${a.network}/${a.token}`));
      const walletBox = h('div', { class: 'stack' }, (wallets || []).map((w) => h('label', { class: 'checkbox' },
        h('input', { type: 'checkbox', value: String(w.id), checked: selectedWallets.has(String(w.id)) }),
        h('span', null, `${networkName(w.network)} ${w.address}${w.remark ? `（${w.remark}）` : ''}`))));
      const hostedAssets = [
        ['okpay', 'USDT'], ['okpay', 'TRX'],
        ['xlayer', 'USDC'], ['xlayer', 'USDT0'], ['xlayer', 'USDG'],
      ];
      const assetBox = h('div', { class: 'stack' }, [
        ...(tokens || []).filter((t) => t.enabled !== false).map((t) => {
          const id = `${t.network}/${String(t.symbol || '').toUpperCase()}`;
          return h('label', { class: 'checkbox' },
            h('input', { type: 'checkbox', value: id, checked: selectedAssets.has(id) }),
            h('span', null, `${networkName(t.network)} ${String(t.symbol || '').toUpperCase()}`));
        }),
        ...hostedAssets.map(([network, token]) => {
          const id = `${network}/${token}`;
          return h('label', { class: 'checkbox' },
            h('input', { type: 'checkbox', value: id, checked: selectedAssets.has(id) }),
            h('span', null, `${networkName(network)} ${token}`));
        }),
      ]);
      const scopeFields = h('div', null,
        h('p', { class: 'muted' }, '选择“仅使用勾选”后，这个 PID 只能使用下面勾选的收款地址和币种。一个地址只能分给一个限定范围的 PID。'),
        h('h4', null, '收款地址'), walletBox.childNodes.length ? walletBox : h('p', { class: 'muted' }, '还没有收款地址'),
        h('h4', null, '币种'), assetBox.childNodes.length ? assetBox : h('p', { class: 'muted' }, '还没有可用币种'));
      const syncScope = () => { scopeFields.style.display = scope.value === 'custom' ? '' : 'none'; };
      scope.addEventListener('change', syncScope);
      syncScope();

      modal({
        title: existing ? '编辑 API 密钥' : '创建 API 密钥',
        wide: true,
        body: [
          h('div', { class: 'form-row' }, h('label', null, '名称 *'), name),
          h('div', { class: 'form-row' }, h('label', null, '默认回调地址'), notify, h('div', { class: 'hint' }, '商户下单未传 notify_url 时使用。必须是公网 http/https 地址。')),
          h('div', { class: 'form-row' }, h('label', null, 'IP 白名单'), whitelist, h('div', { class: 'hint' }, '逗号分隔的 IP 或 CIDR，留空表示不限制。')),
          h('div', { class: 'form-row' }, h('label', null, '收款范围'), scope),
          scopeFields,
        ],
        actions: [
          { label: '取消', onClick: (c) => c() },
          { label: '保存', kind: 'primary', onClick: async (close) => {
            const walletIDs = [...walletBox.querySelectorAll('input:checked')].map((input) => Number(input.value));
            const assets = [...assetBox.querySelectorAll('input:checked')].map((input) => {
              const [network, token] = input.value.split('/');
              return { network, token };
            });
            const payload = {
              name: name.value.trim(),
              notify_url: notify.value.trim(),
              ip_whitelist: whitelist.value.trim(),
              asset_scope: scope.value,
              wallet_ids: scope.value === 'custom' ? walletIDs : [],
              assets: scope.value === 'custom' ? assets : [],
            };
            try {
              if (existing) {
                await patch(`/admin/api/v1/api-keys/${existing.id}`, payload);
                toast('已保存', 'success');
              } else {
                const res = await post('/admin/api/v1/api-keys', payload);
                showSecret('API 密钥已创建', res.pid, res.secret_key);
              }
              close();
              load();
            } catch (error) {
              showError(error);
            }
          } },
        ],
      });
    } catch (error) {
      showError(error);
    }
  }

  load();
}
