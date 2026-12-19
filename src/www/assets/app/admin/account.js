import { post, auth } from '../core/api.js';
import { h, mount, card, buildForm, actionButton, toast } from '../core/dom.js';
import { fmtTime } from '../core/format.js';
import { pageHeader } from './common.js';

export default async function render(el, { me }) {
  const form = buildForm([
    { name: 'old_password', label: '当前密码', type: 'password', required: true, autocomplete: 'current-password', trim: false },
    { name: 'new_password', label: '新密码', type: 'password', required: true, autocomplete: 'new-password', trim: false, hint: '至少 12 位，建议使用密码管理器生成。' },
    { name: 'confirm', label: '确认新密码', type: 'password', required: true, autocomplete: 'new-password', trim: false },
  ]);
  const save = actionButton('修改密码', async () => {
    if (!form.validate()) return;
    const v = form.values();
    if (v.new_password.length < 12) throw new Error('新密码至少需要 12 位');
    if (v.new_password !== v.confirm) throw new Error('两次输入的新密码不一致');
    await post('/admin/api/v1/auth/password', { old_password: v.old_password, new_password: v.new_password });
    toast('密码已修改，请使用新密码重新登录', 'success');
    // The change invalidates every existing session, including this one.
    auth.clear();
    window.dispatchEvent(new Event('auth:expired'));
  }, 'primary');

  mount(
    el,
    pageHeader('修改密码'),
    card('账户', h('dl', { class: 'kv' },
      h('dt', null, '用户名'), h('dd', null, me.username),
      h('dt', null, '最近登录'), h('dd', null, fmtTime(me.last_login_at)))),
    card('修改密码', form.element, h('div', { class: 'row', style: { marginTop: '16px' } }, save)),
  );
}
