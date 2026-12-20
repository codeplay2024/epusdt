// Admin console shell: sign-in, session, navigation and routing.

import { auth, get, post } from '../core/api.js';
import { h, mount, buildForm, button, showError, loading } from '../core/dom.js';

const ROUTES = [
  { path: '/dashboard', title: '仪表盘', group: '概览', load: () => import('./dashboard.js') },
  { path: '/orders', title: '订单', group: '业务', load: () => import('./orders.js') },
  { path: '/addresses', title: '收款地址', group: '业务', load: () => import('./addresses.js') },
  { path: '/keys', title: 'API 密钥', group: '业务', load: () => import('./keys.js') },
  { path: '/chains', title: '链与代币', group: '链与节点', load: () => import('./chains.js') },
  { path: '/nodes', title: '扫描节点', group: '链与节点', load: () => import('./nodes.js') },
  { path: '/notifications', title: '通知渠道', group: '通知', load: () => import('./notifications.js') },
  { path: '/settings/brand', title: '收银台外观', group: '设置', load: () => import('./settings-brand.js') },
  { path: '/settings/rate', title: '汇率', group: '设置', load: () => import('./settings-rate.js') },
  { path: '/settings/payment', title: '支付方式', group: '设置', load: () => import('./settings-payment.js') },
  { path: '/settings/telegram', title: 'Telegram 机器人', group: '设置', load: () => import('./settings-telegram.js') },
  { path: '/settings/system', title: '系统', group: '设置', load: () => import('./settings-system.js') },
  { path: '/account', title: '账户安全', group: '账户', load: () => import('./account.js') },
];

export function startAdmin(root) {
  let me = null;
  let layout = null;
  let cleanup = null;
  let generation = 0;

  function navigate(path, { replace = false } = {}) {
    if (path !== location.pathname + location.search) {
      if (replace) history.replaceState(null, '', path);
      else history.pushState(null, '', path);
    }
    route();
  }

  root.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-link]');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(link.getAttribute('href'));
  });
  window.addEventListener('popstate', route);
  window.addEventListener('auth:expired', () => {
    me = null;
    layout = null;
    navigate(`/sign-in?next=${encodeURIComponent(location.pathname)}`, { replace: true });
  });

  async function route() {
    const path = location.pathname;
    if (cleanup) {
      cleanup();
      cleanup = null;
    }
    const current = ++generation;
    if (path === '/sign-in') {
      layout = null;
      if (auth.token) {
        navigate('/dashboard', { replace: true });
        return;
      }
      renderSignIn();
      return;
    }
    if (!auth.token) {
      navigate(`/sign-in?next=${encodeURIComponent(path)}`, { replace: true });
      return;
    }
    if (!me) {
      mount(root, loading());
      try {
        me = await get('/admin/api/v1/auth/me');
      } catch (error) {
        if (!auth.token) return;
        mount(root, h('div', { class: 'center-page' }, h('div', { class: 'stack' }, h('div', { class: 'notice danger' }, `无法连接服务器：${error.message}`), button('重试', route, 'primary'))));
        return;
      }
    }
    const target = ROUTES.find((r) => r.path === path);
    if (!target) {
      navigate('/dashboard', { replace: true });
      return;
    }
    if (!layout) layout = buildLayout();
    layout.setActive(target);
    const content = layout.content;
    mount(content, loading());
    document.title = `${target.title} - GM Pay`;
    try {
      const module = await target.load();
      if (current !== generation) return;
      const result = await module.default(content, { me, navigate, refreshMe });
      if (typeof result === 'function') {
        if (current === generation) cleanup = result;
        else result();
      }
    } catch (error) {
      if (current === generation) mount(content, h('div', { class: 'notice danger' }, `页面加载失败：${error.message}`));
    }
  }

  async function refreshMe() {
    me = await get('/admin/api/v1/auth/me');
    if (layout) layout.updateBanner();
    return me;
  }

  function buildLayout() {
    const links = new Map();
    const nav = [];
    let group = '';
    for (const r of ROUTES) {
      if (r.group !== group) {
        group = r.group;
        nav.push(h('div', { class: 'nav-group' }, group));
      }
      const link = h('a', { class: 'nav-link', href: r.path, 'data-link': true }, r.title);
      links.set(r.path, link);
      nav.push(link);
    }
    const banner = h('div');
    const content = h('div', { class: 'content' });
    const logout = async () => {
      try {
        await post('/admin/api/v1/auth/logout');
      } catch {
        /* token is discarded either way */
      }
      auth.clear();
      me = null;
      layout = null;
      navigate('/sign-in', { replace: true });
    };
    const updateBanner = () => {
      mount(banner, me && me.password_is_default
        ? h('div', { class: 'notice', style: { margin: '16px 24px 0' } }, '你仍在使用初始管理员密码，请尽快', h('a', { href: '/account', 'data-link': true }, ' 修改密码'), '。')
        : null);
    };
    updateBanner();
    mount(
      root,
      h(
        'div',
        { class: 'layout' },
        h('aside', { class: 'sidebar' }, h('div', { class: 'brand' }, 'GM Pay 管理后台'), nav),
        h(
          'div',
          { class: 'main' },
          h('header', { class: 'topbar' }, h('span', { class: 'muted' }, ''), h('div', { class: 'row' }, h('span', null, me ? me.username : ''), button('退出登录', logout, 'ghost small'))),
          banner,
          content,
        ),
      ),
    );
    return {
      content,
      updateBanner,
      setActive(target) {
        for (const [path, link] of links) link.classList.toggle('active', path === target.path);
      },
    };
  }

  function finishSignIn() {
    me = null;
    const next = new URLSearchParams(location.search).get('next');
    navigate(next && next.startsWith('/') && !next.startsWith('//') && next !== '/sign-in' ? next : '/dashboard', { replace: true });
  }

  function renderSignIn() {
    document.title = '登录 - GM Pay';
    let loginTicket = '';
    const form = buildForm([
      { name: 'username', label: '用户名', required: true, autocomplete: 'username', value: 'admin' },
      { name: 'password', label: '密码', type: 'password', required: true, autocomplete: 'current-password', trim: false },
    ]);
    const totpForm = buildForm([
      { name: 'code', label: '二次验证码', required: true, autocomplete: 'one-time-code', placeholder: '6 位数字' },
    ]);
    const submit = async () => {
      submitButton.disabled = true;
      try {
        if (loginTicket) {
          if (!totpForm.validate()) {
            submitButton.disabled = false;
            return;
          }
          const res = await post('/admin/api/v1/auth/login/totp', { login_ticket: loginTicket, code: totpForm.values().code });
          auth.set(res.token);
          finishSignIn();
          return;
        }
        if (!form.validate()) {
          submitButton.disabled = false;
          return;
        }
        const res = await post('/admin/api/v1/auth/login', form.values());
        if (res.need_totp) {
          loginTicket = res.login_ticket;
          submitButton.disabled = false;
          mount(root, h('div', { class: 'center-page' }, h('div', { class: 'auth-card' }, h('section', { class: 'card stack' },
            h('h1', null, 'GM Pay 管理后台'),
            h('p', { class: 'muted' }, '请输入验证器中的 6 位验证码。'),
            totpForm.element,
            submitButton,
            button('返回', () => { loginTicket = ''; renderSignIn(); }, 'ghost block')))));
          totpForm.element.querySelector('input')?.focus();
          return;
        }
        auth.set(res.token);
        finishSignIn();
      } catch (error) {
        showError(error);
        submitButton.disabled = false;
      }
    };
    const submitButton = button('登录', submit, 'primary block', { style: { marginTop: '4px' } });
    const bindEnter = (target) => {
      target.addEventListener('submit', (e) => {
        e.preventDefault();
        submit();
      });
      target.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        }
      });
    };
    bindEnter(form.element);
    bindEnter(totpForm.element);
    mount(root, h('div', { class: 'center-page' }, h('div', { class: 'auth-card' }, h('section', { class: 'card stack' }, h('h1', null, 'GM Pay 管理后台'), form.element, submitButton))));
  }

  if (location.pathname === '/' || location.pathname === '') navigate('/dashboard', { replace: true });
  else route();
}
