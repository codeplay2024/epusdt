import { post, auth } from '../core/api.js';
import { h, mount, card, buildForm, actionButton, toast } from '../core/dom.js';
import { fmtTime } from '../core/format.js';
import { qrSVG } from '../core/qr.js';
import { pageHeader } from './common.js';

export default async function render(el, { me, refreshMe }) {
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
    auth.clear();
    window.dispatchEvent(new Event('auth:expired'));
  }, 'primary');

  const totpBox = h('div');
  const renderTotp = () => {
    if (me.totp_enabled) {
      const disableForm = buildForm([
        { name: 'password', label: '当前密码', type: 'password', required: true, autocomplete: 'current-password', trim: false },
        { name: 'code', label: '二次验证码', required: true, autocomplete: 'one-time-code' },
      ]);
      mount(totpBox, card('二次验证',
        h('p', null, '登录时除了密码，还需要验证器中的 6 位验证码。'),
        disableForm.element,
        h('div', { class: 'row', style: { marginTop: '16px' } }, actionButton('关闭二次验证', async () => {
          if (!disableForm.validate()) return;
          const v = disableForm.values();
          await post('/admin/api/v1/auth/totp/disable', v);
          toast('二次验证已关闭，请重新登录', 'success');
          auth.clear();
          window.dispatchEvent(new Event('auth:expired'));
        }, 'danger'))));
      return;
    }

    const setupForm = buildForm([
      { name: 'password', label: '当前密码', type: 'password', required: true, autocomplete: 'current-password', trim: false },
    ]);
    const confirmForm = buildForm([
      { name: 'code', label: '验证器中的 6 位验证码', required: true, autocomplete: 'one-time-code' },
    ]);
    const setupResult = h('div');
    mount(totpBox, card('二次验证',
      h('p', null, '开启后，登录后台需要密码和验证器验证码。可用 Google Authenticator、Microsoft Authenticator 等应用。'),
      setupForm.element,
      h('div', { class: 'row', style: { marginTop: '16px' } }, actionButton('开始设置', async () => {
        if (!setupForm.validate()) return;
        const res = await post('/admin/api/v1/auth/totp/setup', setupForm.values());
        mount(setupResult,
          h('p', { class: 'muted' }, '用验证器扫描二维码，或手动输入密钥。'),
          qrSVG(res.otpauth_url, { size: 180 }),
          h('p', null, '密钥：', h('code', null, res.secret)),
          confirmForm.element,
          h('div', { class: 'row', style: { marginTop: '16px' } }, actionButton('确认开启', async () => {
            if (!confirmForm.validate()) return;
            await post('/admin/api/v1/auth/totp/enable', confirmForm.values());
            toast('二次验证已开启', 'success');
            await refreshMe();
            me.totp_enabled = true;
            renderTotp();
          }, 'primary')));
      }, 'primary')),
      setupResult,
      h('p', { class: 'muted', style: { marginTop: '16px' } }, '如果丢失验证器，可在服务器进入部署目录后执行：docker compose exec epusdt ./epusdt admin disable-2fa')));
  };
  renderTotp();

  mount(
    el,
    pageHeader('账户安全'),
    card('账户', h('dl', { class: 'kv' },
      h('dt', null, '用户名'), h('dd', null, me.username),
      h('dt', null, '最近登录'), h('dd', null, fmtTime(me.last_login_at)),
      h('dt', null, '二次验证'), h('dd', null, me.totp_enabled ? '已开启' : '未开启'))),
    totpBox,
    card('修改密码', form.element, h('div', { class: 'row', style: { marginTop: '16px' } }, save)),
  );
}
