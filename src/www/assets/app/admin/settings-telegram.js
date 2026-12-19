import { h, mount, card, buildForm, actionButton, toast } from '../core/dom.js';
import { pageHeader, loadSettings, saveSettings, boolValue } from './common.js';

export default async function render(el) {
  const s = await loadSettings('system');
  const form = buildForm([
    { name: 'system.telegram_bot_token', label: 'Bot Token', type: 'password', value: s['system.telegram_bot_token'] || '', hint: '在 Telegram 中通过 @BotFather 创建机器人获得。' },
    { name: 'system.telegram_chat_id', label: '管理员 Telegram 用户 ID', value: s['system.telegram_chat_id'] || '', hint: '必须是你的个人用户 ID（纯数字），不能是群组 ID。可向 @userinfobot 发送消息查询。' },
    { name: 'system.telegram_payment_notice_enabled', label: '推送支付成功通知', type: 'checkbox', value: boolValue(s['system.telegram_payment_notice_enabled'], true) },
    { name: 'system.telegram_abnormal_notice_enabled', label: '推送异常通知', type: 'checkbox', value: boolValue(s['system.telegram_abnormal_notice_enabled'], true) },
  ]);
  const save = actionButton('保存', async () => {
    const v = form.values();
    if (v['system.telegram_chat_id'] && !/^\d+$/.test(v['system.telegram_chat_id'])) throw new Error('管理员用户 ID 必须是纯数字');
    await saveSettings([
      { group: 'system', key: 'system.telegram_bot_token', value: v['system.telegram_bot_token'], type: 'string' },
      { group: 'system', key: 'system.telegram_chat_id', value: v['system.telegram_chat_id'], type: 'string' },
      { group: 'system', key: 'system.telegram_payment_notice_enabled', value: String(v['system.telegram_payment_notice_enabled']), type: 'bool' },
      { group: 'system', key: 'system.telegram_abnormal_notice_enabled', value: String(v['system.telegram_abnormal_notice_enabled']), type: 'bool' },
    ]);
    toast('已保存，机器人正在重新连接', 'success');
  }, 'primary');

  mount(
    el,
    pageHeader('Telegram 机器人'),
    card(null,
      h('div', { class: 'notice info', style: { marginBottom: '16px' } },
        h('div', null, '机器人只响应上面填写的管理员本人在私聊中发送的消息，其他任何人发消息都不会得到回应。'),
        h('div', null, '可用命令：/start 管理收款地址；/login 获取后台一次性登录链接（需在 .env 中开启 admin_login_gate）。')),
      form.element,
      h('div', { class: 'row', style: { marginTop: '16px' } }, save)),
  );
}
