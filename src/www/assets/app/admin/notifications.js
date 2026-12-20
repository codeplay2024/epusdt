import { get, post, patch, del } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, toggle, confirmDialog, formDialog, badge } from '../core/dom.js';
import { pageHeader } from './common.js';

const EVENTS = [
  { key: 'pay_success', label: '支付成功' },
  { key: 'order_expired', label: '订单过期' },
  { key: 'wallet_health', label: '钱包同步、节点切换与备份异常' },
  { key: 'daily_report', label: '每日报表' },
];

const parse = (text) => {
  try {
    return JSON.parse(text || '{}') || {};
  } catch {
    return {};
  }
};

function channelFields(channel) {
  const config = parse(channel && channel.config);
  const events = parse(channel && channel.events);
  return [
    { name: 'name', label: '名称', value: channel ? channel.name : '', required: true },
    { name: 'bot_token', label: 'Bot Token', type: 'password', value: config.bot_token || config.botToken || '', required: true, hint: '在 Telegram 中通过 @BotFather 创建机器人获得。' },
    { name: 'chat_id', label: 'Chat ID', value: String(config.chat_id ?? config.chatId ?? ''), required: true, hint: '接收通知的用户、群组或频道 ID。' },
    { name: 'proxy', label: '代理地址（可选）', value: config.proxy || '', hint: 'Telegram API 的反向代理地址，一般留空。' },
    { type: 'section', label: '订阅事件' },
    ...EVENTS.map((e) => ({ name: `event_${e.key}`, label: e.label, type: 'checkbox', value: channel ? !!events[e.key] : e.key === 'pay_success' })),
    { name: 'enabled', label: '启用', type: 'checkbox', value: channel ? channel.enabled : true },
  ];
}

function toPayload(v) {
  const config = { bot_token: v.bot_token, chat_id: v.chat_id };
  if (v.proxy) config.proxy = v.proxy;
  const events = {};
  for (const e of EVENTS) events[e.key] = !!v[`event_${e.key}`];
  return { name: v.name, config, events, enabled: v.enabled };
}

export default async function render(el) {
  const listBox = h('div');
  mount(
    el,
    pageHeader('通知渠道', button('添加 Telegram 通知', openCreate, 'primary')),
    h('div', { class: 'notice info' }, '通知渠道用于推送支付成功等消息，与「设置 → Telegram 机器人」中的管理机器人相互独立。'),
    card(null, listBox),
  );

  async function load() {
    mount(listBox, loading());
    try {
      const rows = await get('/admin/api/v1/notification-channels');
      mount(listBox, table([
        { title: '名称', key: 'name' },
        { title: '类型', render: (c) => badge(c.type, c.type === 'telegram' ? 'info' : 'neutral') },
        { title: 'Chat ID', render: (c) => { const cfg = parse(c.config); return h('code', null, String(cfg.chat_id ?? cfg.chatId ?? '-')); } },
        { title: '事件', render: (c) => { const ev = parse(c.events); return EVENTS.filter((e) => ev[e.key]).map((e) => e.label).join('、') || '-'; } },
        { title: '启用', render: (c) => toggle(c.enabled, async (on) => {
          await post(`/admin/api/v1/notification-channels/${c.id}/status`, { enabled: on });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '', render: (c) => h('div', { class: 'row' },
          c.type === 'telegram' ? button('编辑', () => formDialog({
            title: '编辑通知渠道',
            fields: channelFields(c),
            submit: async (v) => { await patch(`/admin/api/v1/notification-channels/${c.id}`, toPayload(v)); toast('已保存', 'success'); load(); },
          }), 'ghost small') : null,
          button('删除', async () => {
            if (!(await confirmDialog(`确定删除通知渠道「${c.name}」吗？`, { danger: true }))) return;
            try {
              await del(`/admin/api/v1/notification-channels/${c.id}`);
              toast('已删除', 'success');
              load();
            } catch (error) {
              showError(error);
            }
          }, 'ghost small')) },
      ], rows, { emptyText: '还没有通知渠道' }));
    } catch (error) {
      mount(listBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  function openCreate() {
    formDialog({
      title: '添加 Telegram 通知',
      fields: channelFields(null),
      submit: async (v) => {
        await post('/admin/api/v1/notification-channels', { type: 'telegram', ...toPayload(v) });
        toast('已添加', 'success');
        load();
      },
    });
  }

  load();
}
