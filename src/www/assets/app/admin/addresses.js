import { get, post, patch, del, errnoMessage } from '../core/api.js';
import { h, mount, card, table, loading, showError, toast, button, toggle, confirmDialog, formDialog, modal, copyButton, badge } from '../core/dom.js';
import { fmtTime, networkName } from '../core/format.js';
import { pageHeader, networkOptions } from './common.js';

export default async function render(el) {
  const nets = await networkOptions();
  const network = h('select', null, [{ value: '', label: '全部网络' }, ...nets].map((o) => h('option', { value: o.value }, o.label)));
  const status = h('select', null, h('option', { value: '' }, '全部状态'), h('option', { value: '1' }, '已启用'), h('option', { value: '2' }, '已停用'));
  const keyword = h('input', { type: 'search', placeholder: '地址或备注' });
  const listBox = h('div');
  keyword.addEventListener('keydown', (e) => e.key === 'Enter' && load());

  mount(
    el,
    pageHeader('收款地址', button('批量导入', openImport, 'secondary'), button('添加地址', openAdd, 'primary')),
    card('LTC 与 XMR 钱包 RPC',
      h('p',{class:'muted'},'每个币种连接一个钱包。每个自动地址源可单独分配给 PID，资金进入对应币种的同一个钱包。请勿填写私钥或助记词。'),
      ...['LTC','XMR'].map(symbol => h('div',{class:'filters'},
        h('strong',null,symbol),button('设置钱包 RPC',()=>editRPC(symbol),'secondary'),
        button('报价小数位',()=>editPrecision(symbol),'secondary'),
        button('添加自动地址源',()=>addSource(symbol),'secondary')))),

    card(null, h('div', { class: 'filters' }, network, status, keyword, button('搜索', load, 'primary')), listBox),
  );

  async function load() {
    mount(listBox, loading());
    try {
      const rows = await get('/admin/api/v1/wallets', { network: network.value, status: status.value, keyword: keyword.value.trim() });
      mount(listBox, table([
        { title: '网络', render: (w) => networkName(w.network) },
        { title: '地址', render: (w) => w.source==='rpc' ? h('code',null,w.address) : h('span', { class: 'row' }, h('code', null, w.address), copyButton(w.address)) },
        { title: '备注', key: 'remark' },
        { title: '来源', render: (w) => w.source==='rpc'?badge('自动生成','info'):(w.source === 'import' ? badge('批量导入') : badge('手动添加')) },
        { title: '订单数', key: 'order_count' },
        { title: '启用', render: (w) => toggle(w.status === 1, async (on) => {
          await post(`/admin/api/v1/wallets/${w.id}/status`, { status: on ? 1 : 2 });
          toast(on ? '已启用' : '已停用', 'success');
        }) },
        { title: '添加时间', render: (w) => fmtTime(w.created_at), class: 'nowrap' },
        { title: '', render: (w) => h('div', { class: 'row' },
          button('备注', () => formDialog({
            title: '修改备注',
            fields: [{ name: 'remark', label: '备注', value: w.remark }],
            submit: async (v) => { await patch(`/admin/api/v1/wallets/${w.id}`, v); toast('已保存', 'success'); load(); },
          }), 'ghost small'),
          button('删除', async () => {
            if (!(await confirmDialog(`确定删除地址 ${w.address} 吗？`, { danger: true }))) return;
            try {
              await del(`/admin/api/v1/wallets/${w.id}`);
              toast('已删除', 'success');
              load();
            } catch (error) {
              showError(error);
            }
          }, 'ghost small')) },
      ], rows, { emptyText: '还没有收款地址' }));
    } catch (error) {
      mount(listBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  async function editPrecision(symbol) {
    const url = '/admin/api/v1/native-precision/' + symbol;
    try {
      const {places, maximum} = await get(url);
      const example = '012345678912';
      const options = Array.from({length:maximum+1}, (_, n) => {
        const raw = example.slice(0, maximum);
        const value = n===maximum ? raw : String(Number(raw.slice(0,n))+1).padStart(n,'0');
        return {value:String(n),label:n===0?'0 位（向上取整到 1 枚）':n+' 位  ·  0.'+value+' '+symbol};
      });
      formDialog({
        title: symbol+' 报价小数位',
        intro:'示例报价 0.'+example.slice(0,maximum)+' '+symbol+'。下拉框展示向上取整的结果。位数太少可能使小额订单明显多付。',
        fields:[{name:'places',label:'保留小数位数',type:'select',value:String(places),options,required:true,
          hint:'保存后仅影响新报价。链上实收按原始精度核对，低于应付金额不通过。'}],
        submit:async v=>{
          const n = Number(v.places);
          if (n===0 && !(await confirmDialog('整币报价最低收取 1 '+symbol+'，确认启用吗？',{danger:true}))) return;
          await post(url,{places:n});
          toast(symbol+' 新报价已设置为 '+n+' 位小数','success');
        },
      });
    } catch(e) {showError(e);}
  }

  async function editRPC(symbol) {
    const url = '/admin/api/v1/native-wallet/' + symbol;
    try {
      const o = await get(url);
      if(o.managed) return toast('已由安装脚本托管，请在扫描节点查看状态','info');
      formDialog({
        title: symbol + ' 钱包 RPC',
        intro: '保存时测试连接，成功后立即生效。仅允许本机回环地址。已有待付款订单时不能更换钱包。',
        fields: [
          {name:'endpoint',label:'RPC 地址',required:true,value:o.endpoint || (symbol==='LTC'?'http://127.0.0.1:9332/wallet/receiving':'http://127.0.0.1:18083/json_rpc')},
          {name:'user',label:'RPC 用户名',required:true,value:o.user},
          {name:'password',label:'RPC 密码',type:'password',autocomplete:'new-password',trim:false,required:true,hint:o.configured?'已设置，保存时请重新输入。':'填写 RPC 专用密码，不是钱包解锁密码。'},
          ...(symbol==='XMR'?[{name:'account',label:'钱包账户索引',type:'number',min:0,step:1,value:o.account??0,required:true}]:[]),
        ],
        submit: async v => {await post(url,v);toast('钱包已连接，设置已生效','success');},
      });
    } catch(e) {showError(e);}
  }

  function addSource(symbol) {
    formDialog({
      title: symbol+' 自动地址源',
      intro:'新地址源默认停用。请先在 API 密钥中分配给指定 PID 并授权币种，再回来启用。未分配的地址源可供全部可用范围的 PID 使用。',
      fields:[{name:'remark',label:'备注',required:true,placeholder:'例如一号机器人'}],
      submit:async v=>{await post('/admin/api/v1/native-source/'+symbol,v);toast('已创建，请核对 PID 分配后启用','success');await load();},
    });
  }

  function openAdd() {
    formDialog({
      title: '添加收款地址',
      fields: [
        { name: 'network', label: '网络', type: 'select', options: nets, value: nets[0] && nets[0].value, required: true },
        { name: 'address', label: '地址', required: true },
        { name: 'remark', label: '备注' },
      ],
      submit: async (v) => {
        await post('/admin/api/v1/wallets', v);
        toast('已添加', 'success');
        load();
      },
    });
  }

  function openImport() {
    formDialog({
      title: '批量导入地址',
      fields: [
        { name: 'network', label: '网络', type: 'select', options: nets, value: nets[0] && nets[0].value, required: true },
        { name: 'addresses', label: '地址列表', type: 'textarea', rows: 8, required: true, hint: '每行一个地址。' },
      ],
      submitLabel: '导入',
      submit: async (v) => {
        const addresses = v.addresses.split(/\s+/).map((s) => s.trim()).filter(Boolean);
        const results = await post('/admin/api/v1/wallets/batch-import', { network: v.network, addresses });
        const ok = results.filter((r) => r.ok).length;
        modal({
          title: `导入结果：成功 ${ok}，失败 ${results.length - ok}`,
          wide: true,
          body: table([
            { title: '地址', render: (r) => h('code', null, r.address) },
            { title: '结果', render: (r) => (r.ok ? badge('成功', 'success') : badge(errnoMessage(r.error_code, r.error), 'danger')) },
          ], results),
          actions: [{ label: '关闭', kind: 'primary', onClick: (c) => c() }],
        });
        load();
      },
    });
  }

  load();
}
