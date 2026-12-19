import { h, mount, card, buildForm, actionButton, toast } from '../core/dom.js';
import { pageHeader, loadSettings, saveSettings, boolValue } from './common.js';

export default async function render(el) {
  const s = await loadSettings('brand');
  const pick = (...keys) => keys.map((k) => s[k]).find((v) => v) || '';
  const form = buildForm([
    { name: 'brand.checkout_name', label: '收银台名称', value: pick('brand.checkout_name', 'brand.site_name'), placeholder: 'GM Pay' },
    { name: 'brand.site_title', label: '页面标题', value: pick('brand.site_title', 'brand.page_title') },
    { name: 'brand.logo_url', label: 'Logo 地址', value: s['brand.logo_url'] || '', placeholder: 'https://…/logo.png', hint: '留空使用默认 Logo。' },
    { name: 'brand.success_copy', label: '支付成功文案', value: pick('brand.success_copy', 'brand.pay_success_text') },
    { name: 'brand.support_url', label: '客服链接', value: s['brand.support_url'] || '', placeholder: 'https://t.me/your_support', hint: '填写后收银台右下角显示「联系客服」按钮。' },
    { name: 'brand.background_color', label: '背景颜色', value: s['brand.background_color'] || '', placeholder: '#f5f6f8' },
    { name: 'brand.background_image_url', label: '背景图片地址', value: s['brand.background_image_url'] || '', placeholder: 'https://…' },
    { type: 'section', label: '付款提醒' },
    { name: 'brand.withdrawal_reminder_enabled', label: '在收银台显示付款提醒', type: 'checkbox', value: boolValue(s['brand.withdrawal_reminder_enabled']) },
    { name: 'brand.payment_reminder_title', label: '提醒标题', value: s['brand.payment_reminder_title'] || '', placeholder: '付款提醒' },
    { name: 'brand.payment_reminder_body', label: '提醒内容', type: 'textarea', rows: 3, value: s['brand.payment_reminder_body'] || '', hint: '纯文本。{amount} 会替换为应付金额和币种。留空使用默认文案。' },
    { type: 'section', label: '客服插件' },
    { name: 'brand.cashier_script', label: '客服插件代码', type: 'textarea', rows: 6, value: s['brand.cashier_script'] || '', trim: false,
      hint: '第三方客服插件（如 Chatwoot）的安装代码。它在一个隔离的沙箱框架里运行，无法读取收银台页面，但插件提供方仍能控制框架内显示的内容。不用请留空。' },
  ]);

  const save = actionButton('保存', async () => {
    const v = form.values();
    const items = Object.entries(v).map(([key, value]) => ({
      group: 'brand',
      key,
      value: typeof value === 'boolean' ? String(value) : value,
      type: typeof value === 'boolean' ? 'bool' : 'string',
    }));
    await saveSettings(items);
    toast('已保存', 'success');
  }, 'primary');

  mount(el, pageHeader('收银台外观'), card(null, form.element, h('div', { class: 'row', style: { marginTop: '16px' } }, save)));
}
