import { h, mount, card, buildForm, actionButton, toast } from '../core/dom.js';
import { pageHeader, loadSettings, saveSettings, boolValue, networkOptions } from './common.js';

// Builds a settings card whose fields map one-to-one onto setting keys.
function settingsCard(title, intro, group, fields) {
  const form = buildForm(fields);
  const save = actionButton('保存', async () => {
    const v = form.values();
    const items = fields.filter((f) => f.name).map((f) => {
      const value = v[f.name];
      if (f.type === 'checkbox') return { group, key: f.name, value: String(value), type: 'bool' };
      if (f.type === 'number') return { group, key: f.name, value: value === null ? '' : String(value), type: 'int' };
      return { group, key: f.name, value, type: 'string' };
    });
    await saveSettings(items);
    toast('已保存', 'success');
  }, 'primary');
  return card(title, intro ? h('p', { class: 'muted' }, intro) : null, form.element, h('div', { class: 'row', style: { marginTop: '16px' } }, save));
}

export default async function render(el) {
  const [epay, okpay, xlayer, nets] = await Promise.all([loadSettings('epay'), loadSettings('okpay'), loadSettings('xlayer'), networkOptions()]);
  const origin = location.origin;

  mount(
    el,
    pageHeader('支付方式'),
    settingsCard('EPay 兼容接口默认值', '商户通过 EPay 接口下单且未指定币种和网络时使用。两项都留空时，订单会让付款人在收银台自行选择。', 'epay', [
      { name: 'epay.default_token', label: '默认币种', value: epay['epay.default_token'] || '', placeholder: 'usdt' },
      { name: 'epay.default_network', label: '默认网络', type: 'select', value: epay['epay.default_network'] || '', options: [{ value: '', label: '不指定' }, ...nets] },
      { name: 'epay.default_currency', label: '默认法币', value: epay['epay.default_currency'] || '', placeholder: 'cny' },
    ]),
    settingsCard('OkPay', '启用后，收银台可选择跳转到 OkPay 支付（TRON 网络的 USDT/TRX）。', 'okpay', [
      { name: 'okpay.enabled', label: '启用 OkPay', type: 'checkbox', value: boolValue(okpay['okpay.enabled']) },
      { name: 'okpay.shop_id', label: '商户 ID', value: okpay['okpay.shop_id'] || '' },
      { name: 'okpay.shop_token', label: '商户 Token', type: 'password', value: okpay['okpay.shop_token'] || '' },
      { name: 'okpay.api_url', label: '接口地址', value: okpay['okpay.api_url'] || '', placeholder: 'https://api.okaypay.me/shop/' },
      { name: 'okpay.callback_url', label: '回调地址', value: okpay['okpay.callback_url'] || '', placeholder: `${origin}/payments/okpay/v1/notify`, hint: '留空自动使用本站地址。' },
      { name: 'okpay.return_url', label: '支付完成返回地址', value: okpay['okpay.return_url'] || '' },
      { name: 'okpay.timeout_seconds', label: '请求超时（秒）', type: 'number', min: 1, value: okpay['okpay.timeout_seconds'] || 10 },
      { name: 'okpay.allow_tokens', label: '允许的币种', value: okpay['okpay.allow_tokens'] || 'USDT,TRX', hint: '逗号分隔。' },
    ]),
    settingsCard('OKX 支付（X Layer）', '启用后，收银台可选择跳转到 OKX Onchain OS 支付，资金直接进入下方 X Layer 收款地址。', 'xlayer', [
      { name: 'xlayer.enabled', label: '启用 X Layer 支付', type: 'checkbox', value: boolValue(xlayer['xlayer.enabled']) },
      { name: 'xlayer.api_key', label: 'API Key', value: xlayer['xlayer.api_key'] || '' },
      { name: 'xlayer.api_secret', label: 'API Secret', type: 'password', value: xlayer['xlayer.api_secret'] || '' },
      { name: 'xlayer.passphrase', label: 'Passphrase', type: 'password', value: xlayer['xlayer.passphrase'] || '' },
      { name: 'xlayer.to_address', label: 'X Layer 收款地址', value: xlayer['xlayer.to_address'] || '', placeholder: '0x…' },
      { name: 'xlayer.return_url', label: '支付完成返回地址', value: xlayer['xlayer.return_url'] || '' },
      { name: 'xlayer.timeout_seconds', label: '请求超时（秒）', type: 'number', min: 1, value: xlayer['xlayer.timeout_seconds'] || 10 },
      { name: 'xlayer.allow_tokens', label: '允许的币种', value: xlayer['xlayer.allow_tokens'] || '', placeholder: 'USDC,USDT0,USDG', hint: '可选 USDC、USDT0、USDG，逗号分隔。' },
    ]),
  );
}
