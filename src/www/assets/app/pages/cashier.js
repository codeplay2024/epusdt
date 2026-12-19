// Payer-facing checkout.

import { get, post, ApiError } from '../core/api.js';
import { h, mount, button, copyText, showError, toast } from '../core/dom.js';
import { qrSVG } from '../core/qr.js';
import { networkName, toDate } from '../core/format.js';

const POLL_MS = 3000;
const MAX_POLL_FAILURES = 5;
const REDIRECT_DELAY_MS = 3000;
const NOT_FOUND = 10008;

const pad = (n) => String(n).padStart(2, '0');
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const isHosted = (order) => same(order.network, 'okpay') || same(order.network, 'xlayer') || (!!order.payment_url && !order.receive_address);
// Navigation targets come from merchants and providers; allow only web URLs.
const safeURL = (url) => (typeof url === 'string' && (/^https?:\/\//i.test(url) || /^\/(?!\/)/.test(url)) ? url : '');

export function renderCashier(root, tradeId) {
  const state = {
    tradeId,
    order: null,
    config: null,
    status: null,
    redirectURL: '',
    panel: 'loading',
    error: '',
    pollFailures: 0,
    serverOffset: 0,
    choosing: false,
    selection: { method: 'chain', network: '', token: '' },
    txHash: '',
    busy: false,
  };
  let pollTimer = 0;
  let tickTimer = 0;
  let redirectTimer = 0;
  let widgetMounted = false;

  const page = h('div', { class: 'cashier' });
  const header = h('div', { class: 'cashier-head' });
  const body = h('div', { class: 'cashier-card' });
  const footer = h('div', { class: 'cashier-foot' });
  mount(root, h('div', null, page));
  page.append(header, body, footer);

  // ------------------------------------------------------------ data

  async function load() {
    state.panel = 'loading';
    render();
    try {
      const [order, config] = await Promise.all([
        get(`/pay/checkout-counter-resp/${encodeURIComponent(tradeId)}`),
        get('/payments/gmpay/v1/config', { trade_id: tradeId }).catch(() => null),
      ]);
      state.config = config;
      applyBrand();
      setOrder(order);
      startPolling();
    } catch (error) {
      state.panel = error instanceof ApiError && error.code === NOT_FOUND ? 'not-found' : 'error';
      state.error = error.message;
      render();
    }
  }

  function setOrder(order) {
    state.order = order;
    state.status = order.status;
    const server = toDate(order.server_time);
    state.serverOffset = server ? server.getTime() - Date.now() : 0;
    const assets = supportedAssets();
    if (!state.selection.network && assets.length) {
      const match = assets.find((a) => same(a.network, order.network)) || assets[0];
      state.selection.network = match.network;
      state.selection.token = (match.tokens || []).find((t) => same(t, order.token)) || (match.tokens || [])[0] || '';
    }
    updatePanel();
  }

  function startPolling() {
    clearTimeout(pollTimer);
    const poll = async () => {
      if (!state.order || ['success', 'expired', 'not-found'].includes(state.panel) || state.choosing) {
        pollTimer = setTimeout(poll, POLL_MS);
        return;
      }
      try {
        const res = await get(`/pay/check-status/${encodeURIComponent(state.order.trade_id)}`, { checkout: true });
        state.pollFailures = 0;
        state.status = res.status;
        if (res.status === 2 && res.trade_id && res.trade_id !== state.order.trade_id) state.redirectURL = res.redirect_url || '';
        updatePanel();
      } catch {
        state.pollFailures++;
        if (state.pollFailures >= MAX_POLL_FAILURES) {
          state.panel = 'timeout';
          render();
          return;
        }
      }
      pollTimer = setTimeout(poll, POLL_MS);
    };
    pollTimer = setTimeout(poll, POLL_MS);
  }

  function remainingSeconds() {
    const expires = toDate(state.order && state.order.expiration_time);
    if (!expires) return null;
    return Math.max(0, Math.floor((expires.getTime() - (Date.now() + state.serverOffset)) / 1000));
  }

  function updatePanel() {
    const previous = state.panel;
    const status = state.status;
    if (status === 2) state.panel = 'success';
    else if (status === 5) state.panel = 'confirming';
    else if (status === 6) state.panel = 'review';
    else if (status === 3) state.panel = 'expired';
    else if (status === 4 || state.choosing) state.panel = 'select';
    else if (status === 1 && remainingSeconds() === 0) state.panel = 'expired';
    else state.panel = 'payment';
    if (state.panel !== previous) render();
    if (state.panel === 'success') scheduleRedirect();
  }

  function returnURL() {
    return safeURL(state.redirectURL || (state.order && state.order.redirect_url));
  }

  function scheduleRedirect() {
    const url = returnURL();
    if (!url || redirectTimer) return;
    redirectTimer = setTimeout(() => {
      window.location.href = url;
    }, REDIRECT_DELAY_MS);
  }

  function supportedAssets() {
    return (state.config && state.config.supported_assets) || [];
  }

  // ------------------------------------------------------------ actions

  async function switchTo(network, token) {
    if (state.busy) return;
    state.busy = true;
    render();
    try {
      const order = await post('/pay/switch-network', { trade_id: state.order.trade_id, network, token });
      state.choosing = false;
      setOrder(order);
      const hosted = isHosted(order) && safeURL(order.payment_url);
      if (hosted) window.location.href = hosted;
    } catch (error) {
      showError(error);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function submitHash() {
    const hash = state.txHash.trim();
    if (!hash) {
      toast('请输入交易哈希', 'error');
      return;
    }
    state.busy = true;
    render();
    try {
      const res = await post(`/pay/submit-tx-hash/${encodeURIComponent(state.order.trade_id)}`, { block_transaction_id: hash });
      state.status = res.status;
      toast('交易已核验', 'success');
      updatePanel();
    } catch (error) {
      showError(error);
    } finally {
      state.busy = false;
      render();
    }
  }

  // ------------------------------------------------------------ branding

  function applyBrand() {
    const site = (state.config && state.config.site) || {};
    const name = site.cashier_name || 'GM Pay';
    document.title = site.website_title || name;
    if (site.background_color) page.style.backgroundColor = site.background_color;
    if (site.background_image_url && /^https?:\/\//i.test(site.background_image_url)) {
      page.style.backgroundImage = `url(${JSON.stringify(site.background_image_url)})`;
    }
    const logo = site.logo_url && /^(https?:\/\/|\/)/i.test(site.logo_url) ? site.logo_url : '/images/logo.png';
    mount(header, h('img', { src: logo, alt: '' }), h('span', { class: 'name' }, name));
    if (site.support_link && /^https?:\/\//i.test(site.support_link)) {
      document.body.appendChild(h('a', { class: 'btn primary support-link', href: site.support_link, target: '_blank', rel: 'noopener noreferrer' }, '联系客服'));
    }
    if (site.cashier_script && !widgetMounted) {
      widgetMounted = true;
      mountWidget(site.cashier_script);
    }
  }

  // Third-party support widgets run inside a sandboxed frame with an opaque
  // origin, so they cannot read this page, its storage or the admin session.
  function mountWidget(snippet) {
    const frame = h('iframe', {
      class: 'widget-frame',
      src: '/assets/app/widget.html',
      sandbox: 'allow-scripts allow-forms allow-popups',
      referrerpolicy: 'no-referrer',
      title: '客服',
    });
    frame.addEventListener('load', () => frame.contentWindow.postMessage({ type: 'epusdt-widget-snippet', snippet }, '*'));
    window.addEventListener('message', (event) => {
      if (event.source !== frame.contentWindow || event.origin !== 'null') return;
      const bounds = event.data && event.data.bounds;
      if (event.data.type === 'epusdt-widget-bounds' && Array.isArray(bounds) && bounds.length === 4 && bounds.every((n) => Number.isFinite(n) && n >= 0)) {
        frame.style.clipPath = `inset(${bounds.map((n) => `${n}px`).join(' ')})`;
      }
    });
    document.body.appendChild(frame);
  }

  // ------------------------------------------------------------ rendering

  function render() {
    clearInterval(tickTimer);
    const views = {
      loading: () => h('div', { class: 'loading' }, '正在加载订单…'),
      'not-found': () => result('fail', '!', '订单不存在', '请确认支付链接是否正确。'),
      error: () => [result('fail', '!', '加载失败', state.error), button('重试', load, 'primary block')],
      timeout: () => [result('fail', '!', '网络连接异常', '暂时无法获取订单状态。若已付款，请勿重复支付。'), button('重新获取状态', () => { state.pollFailures = 0; load(); }, 'primary block')],
      select: renderSelect,
      payment: renderPayment,
      confirming: () => [amountBlock(), result('pending', '…', '已检测到付款，正在链上确认', '确认完成后页面会自动更新，请勿关闭。')],
      review: () => [amountBlock(), result('pending', '…', '付款待人工复核', '系统检测到的付款需要商户人工确认，请联系商户并提供订单号。'), tradeLine()],
      success: renderSuccess,
      expired: () => [result('fail', '×', '订单已过期', '请返回商户重新下单。若已付款，请联系商户并提供订单号。'), tradeLine(), merchantLink()],
    };
    mount(body, views[state.panel]());
    renderFooter();
  }

  function renderFooter() {
    const site = (state.config && state.config.site) || {};
    mount(footer, state.order ? h('div', null, `订单号 ${state.order.trade_id}`) : null, h('div', null, `由 ${site.cashier_name || 'GM Pay'} 提供支付服务`));
  }

  function result(kind, icon, title, text) {
    return h('div', { class: 'result' }, h('div', { class: ['result-icon', kind] }, icon), h('h3', null, title), text ? h('p', { class: 'muted pre-line' }, text) : null);
  }

  function tradeLine() {
    return state.order ? h('div', { class: 'address-box' }, h('code', null, state.order.trade_id), button('复制订单号', () => copyText(state.order.trade_id), 'ghost small')) : null;
  }

  function merchantLink() {
    const url = safeURL(state.order && state.order.merchant_home_url);
    return url ? h('a', { class: 'btn block', href: url, rel: 'noopener noreferrer' }, '返回商户') : null;
  }

  function amountBlock() {
    const o = state.order;
    const hasToken = o.actual_amount > 0 && o.token;
    return h(
      'div',
      { class: 'amount' },
      h('div', { class: 'value' }, hasToken ? `${o.actual_amount} ${o.token}` : `${o.amount} ${o.currency || ''}`),
      hasToken ? h('div', { class: 'sub' }, `订单金额 ${o.amount} ${o.currency || ''} · ${networkName(o.network)}`) : null,
    );
  }

  function countdown() {
    const el = h('div', { class: 'countdown' });
    const update = () => {
      const s = remainingSeconds();
      if (s === null) {
        el.textContent = '';
        return;
      }
      if (s === 0 && state.status === 1) {
        updatePanel();
        return;
      }
      el.textContent = `剩余支付时间 ${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
      el.classList.toggle('urgent', s < 60);
    };
    update();
    tickTimer = setInterval(update, 1000);
    return el;
  }

  function renderPayment() {
    const o = state.order;
    if (isHosted(o)) {
      const url = safeURL(o.payment_url);
      return [
        amountBlock(),
        countdown(),
        h('p', { class: 'muted', style: { textAlign: 'center' } }, `请前往 ${networkName(o.network)} 完成支付，完成后本页会自动更新。`),
        url ? h('a', { class: 'btn primary block', href: url, rel: 'noopener noreferrer' }, '前往支付') : h('div', { class: 'notice' }, '支付链接尚未生成，请稍后刷新。'),
        changeOption(),
        merchantLink(),
      ];
    }
    const site = (state.config && state.config.site) || {};
    const amountText = `${o.actual_amount} ${o.token}`;
    const reminder = site.withdrawal_reminder_enabled && o.receive_address && o.actual_amount > 0
      ? h(
        'div',
        { class: 'notice' },
        h('strong', null, (site.payment_reminder_title || '').trim() || '付款提醒'),
        h('div', { class: 'pre-line' }, (site.payment_reminder_body || '').trim()
          ? site.payment_reminder_body.replaceAll('{amount}', amountText)
          : `请确保实际到账金额为 ${amountText}。若从交易所提币，请把提币手续费计算在内，否则订单无法自动确认。`),
      )
      : null;
    const hashInput = h('input', { type: 'text', placeholder: '交易哈希（TxID）', value: state.txHash, on: { input: (e) => { state.txHash = e.target.value; } } });
    return [
      amountBlock(),
      countdown(),
      h('div', { class: 'qr-box' }, o.receive_address ? qrSVG(o.receive_address, { size: 180 }) : null),
      h('div', null,
        h('div', { class: 'muted small' }, `收款地址（${networkName(o.network)} 网络，仅支持 ${o.token}）`),
        h('div', { class: 'address-box' }, h('code', null, o.receive_address), button('复制', () => copyText(o.receive_address), 'ghost small'))),
      h('div', { class: 'row between' },
        h('span', { class: 'muted' }, '应付金额'),
        h('span', { class: 'row' }, h('strong', null, amountText), button('复制金额', () => copyText(String(o.actual_amount)), 'ghost small'))),
      reminder,
      h('p', { class: 'muted small' }, '请使用对应网络转账准确金额，付款后页面会自动更新，无需手动刷新。'),
      h('details', null,
        h('summary', null, '已付款但页面未更新？提交交易哈希'),
        h('div', { class: 'stack', style: { marginTop: '10px' } }, hashInput, button(state.busy ? '核验中…' : '提交核验', submitHash, 'primary', { disabled: state.busy }))),
      changeOption(),
      merchantLink(),
    ];
  }

  function changeOption() {
    if (!state.order || state.order.trade_id !== tradeId || state.status !== 1) return null;
    return button('更换支付方式', () => { state.choosing = true; updatePanel(); }, 'ghost');
  }

  function renderSelect() {
    const cfg = state.config || {};
    const assets = supportedAssets();
    const okpay = cfg.okpay && cfg.okpay.enabled ? (cfg.okpay.allow_tokens || []) : [];
    const xlayer = cfg.xlayer && cfg.xlayer.enabled ? (cfg.xlayer.allow_tokens || []) : [];
    const methods = [];
    if (assets.length) methods.push({ id: 'chain', label: '链上转账', desc: '使用钱包或交易所转账' });
    if (okpay.length) methods.push({ id: 'okpay', label: 'OkPay', desc: '跳转到 OkPay 完成支付' });
    if (xlayer.length) methods.push({ id: 'xlayer', label: 'OKX 支付（X Layer）', desc: '跳转到 OKX 完成支付' });
    if (!methods.find((m) => m.id === state.selection.method) && methods.length) state.selection.method = methods[0].id;

    const sel = state.selection;
    const choice = (selected, label, desc, onClick) => h('button', { type: 'button', class: ['choice', selected && 'selected'], on: { click: onClick } },
      h('span', null, label), desc ? h('span', { class: 'muted small' }, desc) : null);

    let tokens = [];
    let networkList = null;
    if (sel.method === 'chain') {
      networkList = h('div', { class: 'stack' },
        h('div', { class: 'muted small' }, '选择网络'),
        h('div', { class: 'choice-list' }, assets.map((a) => choice(same(a.network, sel.network), networkName(a.network, a.display_name), (a.tokens || []).join(' / '), () => {
          sel.network = a.network;
          sel.token = (a.tokens || [])[0] || '';
          render();
        }))));
      const asset = assets.find((a) => same(a.network, sel.network));
      tokens = (asset && asset.tokens) || [];
    } else {
      tokens = sel.method === 'okpay' ? okpay : xlayer;
    }
    if (!tokens.some((t) => same(t, sel.token))) sel.token = tokens[0] || '';

    const confirm = () => {
      if (!sel.token) {
        toast('请选择币种', 'error');
        return;
      }
      const network = sel.method === 'chain' ? sel.network : sel.method;
      switchTo(network, sel.token);
    };

    return [
      amountBlock(),
      methods.length === 0 ? h('div', { class: 'notice' }, '商户暂未配置可用的支付方式。') : null,
      methods.length > 1 ? h('div', { class: 'stack' }, h('div', { class: 'muted small' }, '支付方式'), h('div', { class: 'choice-list' }, methods.map((m) => choice(sel.method === m.id, m.label, m.desc, () => { sel.method = m.id; render(); })))) : null,
      networkList,
      tokens.length ? h('div', { class: 'stack' }, h('div', { class: 'muted small' }, '选择币种'), h('div', { class: 'row' }, tokens.map((t) => button(t, () => { sel.token = t; render(); }, same(t, sel.token) ? 'primary' : 'secondary')))) : null,
      methods.length ? button(state.busy ? '处理中…' : '确认支付方式', confirm, 'primary block', { disabled: state.busy }) : null,
      state.status === 1 ? button('返回', () => { state.choosing = false; updatePanel(); }, 'ghost') : null,
      merchantLink(),
    ];
  }

  function renderSuccess() {
    const url = returnURL();
    const copy = (((state.config && state.config.site) || {}).success_copy || '').trim();
    return [
      result('success', '✓', '支付成功', [copy, url ? '即将返回商户页面…' : '可以关闭本页面。'].filter(Boolean).join('\n')),
      state.order ? amountBlock() : null,
      url ? h('a', { class: 'btn primary block', href: url, rel: 'noopener noreferrer' }, '立即返回商户') : null,
    ];
  }

  load();
}
