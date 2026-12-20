import { get, post } from '../core/api.js';
import { h, mount, card, table, badge, actionButton, toast, showError } from '../core/dom.js';

function wallet(symbol, state) {
  const action = (label, name) => actionButton(label, async () => {
    try {
      await post('/admin/api/v1/wallet-control/' + symbol + '/' + name, {});
      toast('已提交，稍后自动刷新', 'success');
    } catch (error) { showError(error); }
  }, 'secondary');
  const xmr = symbol === 'XMR';
  const backups = state.backups || [];
  return card(xmr ? 'XMR · 观察与远程节点' : 'LTC · 裁剪节点',
    h('div', {class:'filters'},
      badge(state.ready ? '就绪' : '暂停收款', state.ready ? 'success' : 'warning'),
      h('span', null, state.reason),
      h('span', null, '高度 ' + state.height + ' / ' + (state.target || '等待目标')),
      state.checked ? h('span',{class:'muted small'},'心跳 ' + new Date(state.checked*1000).toLocaleString()) : null),
    h('div', {class:'filters'}, action('立即加密备份','backup'),
      badge(state.verified ? '首份已验证' : '等待脚本选 7 验证', state.verified?'success':'warning'),
      state.backupError ? badge('最近一次备份失败','danger') : null,
      h('span', {class:'muted small'},'最近快照 ' + (backups.at(-1) || '尚未生成'))),
    h('details', null, h('summary', null, '备份记录 · ' + backups.length),
      h('p', {class:'muted'}, '服务器目录 runtime/wallets/'+symbol+'/backups/ · UTC 文件名 · 仅保留首份及最近 14 份'),
      ...backups.slice().reverse().map(name=>h('div',null,name))),
    xmr ? h('div',null,
      h('div',{class:'filters'}, action('检测节点','check'),action('重新发现','discover'),
        h('span',{class:'muted small'},'自动切换已开启 · 本次运行已切换 '+state.switches+' 次')),
      table([{title:'远程节点',key:'host'},{title:'角色',key:'role'},
        {title:'主网高度',render:r=>r.height||'—'},{title:'延迟',render:r=>r.ms?r.ms+' ms':'—'}],
      state.nodes || [], {emptyText:'正在查找可用的 HTTPS 节点'})) : null);
}

export function watchWallets(box) {
  let closed = false, timer;
  async function refresh() {
    try {
      const symbols = ['LTC','XMR'];
      const states = await Promise.all(symbols.map(s=>get('/admin/api/v1/wallet-control/'+s)));
      if (closed) return;
      const expanded = [...box.querySelectorAll('details')].map(node=>node.open);
      mount(box,...states.flatMap((s,i)=>s.managed?[wallet(symbols[i],s)]:[]));
      box.querySelectorAll('details').forEach((node,i)=>{node.open=!!expanded[i];});
    } catch {
      if (!closed) mount(box,h('div',{class:'notice'},'无法获取钱包运行状态，稍后自动重试'));
    } finally {
      if (!closed) timer=setTimeout(refresh,15000);
    }
  }
  refresh();
  return ()=>{closed=true;clearTimeout(timer);};
}
