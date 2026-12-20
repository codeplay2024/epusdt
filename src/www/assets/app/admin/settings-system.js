import { get, post, download } from '../core/api.js';
import { h, mount, card, buildForm, actionButton, toast, confirmDialog, loading } from '../core/dom.js';
import { pageHeader, loadSettings, saveSettings, boolValue } from './common.js';

export default async function render(el) {
  const s = await loadSettings('system');
  const endpoint='/admin/api/v1/native-windows';
  const windows=await get(endpoint);
  const times=buildForm(['ltc','xmr'].flatMap(coin=>['','_wait'].map(suffix=>({
    name:coin+suffix,label:coin.toUpperCase()+(suffix?' 确认等待期（分钟）':' 付款有效期（分钟）'),
    type:'number',min:30,max:1440,step:1,required:true,value:windows[coin+suffix]
  }))));
  const saveTimes=actionButton('保存充值时限',async()=>{
    const values=Object.fromEntries(Object.entries(times.values()).map(([k,v])=>[k,Number(v)]));
    if(Object.values(values).some(v=>!Number.isInteger(v)||v<30||v>1440)) return toast('请填写 30 到 1440 之间的整数','danger');
    await post(endpoint,values);
    toast('已保存，对新建的新版发卡充值订单生效','success');
  },'primary');
  const form = buildForm([
    { type: 'note', label: '通用订单有效期和回调重试次数在 .env 中配置（order_expiration_time、order_notice_max_retry），修改后需重启服务。' },
    { name: 'system.amount_precision', label: '金额小数位数', type: 'number', min: 2, max: 6, value: s['system.amount_precision'] || 2, hint: '2–6 位。位数越多，同一地址可同时容纳的待支付订单越多。' },
    { name: 'system.wallet_allocate_mode', label: '收款地址分配方式', type: 'select', value: s['system.wallet_allocate_mode'] || 'random', options: [{ value: 'random', label: '随机' }, { value: 'sequential', label: '依次' }], hint: '两种方式都会优先使用当前没有待支付订单的地址。随机更难被看出规律；依次按地址添加顺序轮询。保存后立即生效。' },
    { name: 'system.log_level', label: '日志级别', type: 'select', value: s['system.log_level'] || 'error', options: ['debug', 'info', 'warn', 'error'].map((v) => ({ value: v, label: v })) },
    { name: 'system.strict_payment_verification', label: '严格支付核验（推荐保持开启）', type: 'checkbox', value: boolValue(s['system.strict_payment_verification'], true),
      hint: '开启时，每笔到账都会由另一个独立节点重新读取交易内容并核对后才入账。关闭后只信任单个扫描节点，存在被伪造到账的风险。' },
    { name: 'system.detailed_diagnostics', label: '记录详细诊断事件', type: 'checkbox', value: boolValue(s['system.detailed_diagnostics'], true), hint: '保留最近 24 小时的订单处理事件，便于排查问题。' },
  ]);
  const save = actionButton('保存', async () => {
    const v = form.values();
    if (!v['system.strict_payment_verification'] && boolValue(s['system.strict_payment_verification'], true)) {
      const ok = await confirmDialog('关闭严格核验后，单个扫描节点上报的到账将直接入账。确定关闭吗？', { danger: true, confirmLabel: '仍然关闭' });
      if (!ok) return;
    }
    await saveSettings([
      { group: 'system', key: 'system.amount_precision', value: String(v['system.amount_precision'] || 2), type: 'int' },
      { group: 'system', key: 'system.wallet_allocate_mode', value: v['system.wallet_allocate_mode'] || 'random', type: 'string' },
      { group: 'system', key: 'system.log_level', value: v['system.log_level'], type: 'string' },
      { group: 'system', key: 'system.strict_payment_verification', value: String(v['system.strict_payment_verification']), type: 'bool' },
      { group: 'system', key: 'system.detailed_diagnostics', value: String(v['system.detailed_diagnostics']), type: 'bool' },
    ]);
    s['system.strict_payment_verification'] = String(v['system.strict_payment_verification']);
    toast('已保存', 'success');
  }, 'primary');

  const versionBox = h('div', null, loading());
  const reference = h('input', { type: 'text', placeholder: '订单号 / 商户订单号 / 交易哈希（可选）', style: { maxWidth: '420px' } });

  mount(
    el,
    pageHeader('系统'),
    card('运行参数', form.element, h('div', { class: 'row', style: { marginTop: '16px' } }, save)),
    card('LTC / XMR 充值时限', h('p',{class:'muted'},'仅用于新版发卡系统的充值订单。每项 30–1440 分钟。仅在付款截止前检测到足额上链交易时，才会从付款截止时刻起延长确认时间。'),times.element,saveTimes),
    card('版本', versionBox),
    card('诊断数据导出', h('p', { class: 'muted' }, '下载最近 24 小时的订单处理事件（JSON Lines），可按订单号或交易哈希筛选。'),
      h('div', { class: 'row' }, reference, actionButton('下载', () => download('/admin/api/v1/diagnostics/export', { reference: reference.value.trim() }, 'epusdt-diagnostics.jsonl')))),
  );

  async function loadVersion() {
    try {
      const [current, capability] = await Promise.all([
        get('/admin/api/v1/system/version/current'),
        get('/admin/api/v1/system/update/capability').catch(() => null),
      ]);
      const disabled = capability && capability.block_reason === 'disabled';
      const rows = [h('dt', null, '当前版本'), h('dd', null, current.current_version)];
      const children = [h('dl', { class: 'kv' }, rows)];
      if (disabled) {
        children.push(h('p', { class: 'muted' }, '在线版本检查与自动更新已关闭（.env 中 update_check_enabled=false），系统不会访问 GitHub。'));
      } else {
        children.push(h('div', { class: 'row', style: { marginTop: '12px' } }, actionButton('检查更新', async () => {
          const res = await get('/admin/api/v1/system/version/check');
          if (!res.has_update) {
            toast('已是最新版本', 'success');
            return;
          }
          if (!capability || !capability.can_update) {
            toast(`有新版本 ${res.latest_version}，当前部署方式不支持一键更新`, 'info');
            return;
          }
          if (!(await confirmDialog(`发现新版本 ${res.latest_version}，确定下载并替换当前程序吗？`, { confirmLabel: '更新' }))) return;
          await post(`/admin/api/v1/system/update/start?target_version=${encodeURIComponent(res.latest_version)}`);
          toast('更新已开始，完成后服务会自动重启', 'success');
        })));
      }
      mount(versionBox, children);
    } catch (error) {
      mount(versionBox, h('div', { class: 'notice danger' }, error.message));
    }
  }

  loadVersion();
}
