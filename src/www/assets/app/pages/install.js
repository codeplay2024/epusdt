// First-run install wizard (served by the install server on 127.0.0.1).

import { request } from '../core/api.js';
import { h, mount, buildForm, button, copyText, showError, card } from '../core/dom.js';

export async function renderInstall(root) {
  document.title = '安装 GM Pay';
  const page = h('div', { class: 'center-page' });
  mount(root, page);

  let defaults = {};
  try {
    defaults = (await request('GET', '/api/install/defaults')) || {};
  } catch (error) {
    mount(page, card('安装向导', h('div', { class: 'notice danger' }, `无法读取安装默认值：${error.message}`), h('p', { class: 'muted' }, '如果系统已经安装完成，请直接访问后台登录页。'), h('a', { class: 'btn primary', href: '/sign-in' }, '前往登录')));
    return;
  }

  const form = buildForm([
    { name: 'app_uri', label: '对外访问地址', required: true, value: defaults.app_uri || location.origin, placeholder: 'https://pay.example.com', hint: '收银台链接和回调地址都基于这个地址生成。' },
    { name: 'app_name', label: '应用名称', value: defaults.app_name || 'epusdt' },
    { name: 'http_bind_addr', label: '监听地址', value: defaults.http_bind_addr || '127.0.0.1', hint: '127.0.0.1 只允许本机访问（推荐配合反向代理）；0.0.0.0 允许所有网卡访问。' },
    { name: 'http_bind_port', label: '监听端口', type: 'number', value: defaults.http_bind_port || 8030, min: 1, max: 65535 },
    { name: 'runtime_root_path', label: '运行数据目录', value: defaults.runtime_root_path || './runtime' },
    { name: 'log_save_path', label: '日志目录', value: defaults.log_save_path || './logs' },
    { name: 'order_expiration_time', label: '订单有效期（分钟）', type: 'number', value: defaults.order_expiration_time || 10, min: 1 },
    { name: 'order_notice_max_retry', label: '回调最大重试次数', type: 'number', value: defaults.order_notice_max_retry ?? 1, min: 0 },
  ]);

  const submit = async () => {
    if (!form.validate()) return;
    const values = form.values();
    submitButton.disabled = true;
    try {
      const res = await request('POST', '/api/install', { body: values });
      showDone(res || {});
    } catch (error) {
      showError(error);
      submitButton.disabled = false;
    }
  };
  const submitButton = button('完成安装', submit, 'primary block', { style: { marginTop: '18px' } });
  form.element.addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });

  mount(page, h('div', { class: 'auth-card', style: { maxWidth: '520px' } }, card(null, h('h1', null, '安装向导'), h('p', { class: 'muted' }, '首次运行需要完成基础配置。'), form.element, submitButton)));

  function showDone(res) {
    const password = res.init_password || '';
    mount(
      page,
      h(
        'div',
        { class: 'auth-card', style: { maxWidth: '520px' } },
        card(
          null,
          h('h1', null, '安装完成'),
          h('p', { class: 'muted' }, '服务正在以新配置重新启动。'),
          password
            ? h('div', { class: 'stack' },
              h('div', { class: 'notice' }, '请立即保存管理员初始密码，它只显示这一次。登录后请尽快修改。'),
              h('dl', { class: 'kv' }, h('dt', null, '用户名'), h('dd', null, 'admin'), h('dt', null, '初始密码'), h('dd', null, h('code', null, password))),
              button('复制密码', () => copyText(password), 'secondary'))
            : h('div', { class: 'notice info' }, '管理员密码此前已修改过，请使用现有密码登录。'),
          h('a', { class: 'btn primary block', href: '/sign-in', style: { marginTop: '16px' } }, '前往登录'),
        ),
      ),
    );
  }
}
