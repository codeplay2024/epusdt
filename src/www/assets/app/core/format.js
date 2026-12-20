// Formatting helpers and display labels.

const pad = (n) => String(n).padStart(2, '0');

// Accepts Unix seconds, Unix milliseconds, ISO strings or "YYYY-MM-DD HH:mm:ss".
export function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
  const d = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function fmtTime(value) {
  const d = toDate(value);
  if (!d) return typeof value === 'string' && value ? value : '-';
  if (d.getFullYear() < 1971) return '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function fmtNumber(value, maxDigits = 6) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '-';
  return n.toLocaleString('zh-CN', { maximumFractionDigits: maxDigits });
}

export function fmtPercent(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '-';
  return `${(n * 100).toFixed(1)}%`;
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} 秒`;
  if (s < 3600) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
  return `${Math.floor(s / 3600)} 小时 ${Math.floor((s % 3600) / 60)} 分`;
}

export function shortText(text, head = 8, tail = 6) {
  const s = String(text || '');
  return s.length > head + tail + 3 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s;
}

export const ORDER_STATUS = {
  1: { label: '等待支付', kind: 'warning' },
  2: { label: '支付成功', kind: 'success' },
  3: { label: '已过期', kind: 'neutral' },
  4: { label: '待选择支付方式', kind: 'info' },
  5: { label: '链上确认中', kind: 'info' },
  6: { label: '待人工复核', kind: 'danger' },
};

export const NETWORK_NAMES = {
  tron: 'TRON',
  litecoin: 'Litecoin',
  monero: 'Monero',
  ethereum: 'Ethereum',
  binance: 'BNB Smart Chain',
  bsc: 'BNB Smart Chain',
  polygon: 'Polygon',
  plasma: 'Plasma',
  solana: 'Solana',
  ton: 'TON',
  aptos: 'Aptos',
  sui: 'Sui',
  arbitrum: 'Arbitrum',
  base: 'Base',
  optimism: 'OP Mainnet',
  avalanche: 'Avalanche C-Chain',
  hyperevm: 'HyperEVM',
  monad: 'Monad',
  arc: 'Arc',
  bitcoin: 'Bitcoin',
  xlayer: 'X Layer',
  okpay: 'OkPay',
};

export function networkName(network, displayName) {
  if (displayName) return displayName;
  const key = String(network || '').toLowerCase();
  return NETWORK_NAMES[key] || String(network || '-').toUpperCase();
}
