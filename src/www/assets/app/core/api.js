// Thin fetch wrapper for the EPUSDT JSON API.

const TOKEN_KEY = 'epusdt_admin_token';

export const auth = {
  get token() {
    return localStorage.getItem(TOKEN_KEY) || '';
  },
  set(token) {
    localStorage.setItem(TOKEN_KEY, token);
  },
  clear() {
    localStorage.removeItem(TOKEN_KEY);
  },
};

// Stable errno → user-facing text (util/constant/errno.go).
const ERRNO = {
  400: '系统错误',
  401: '签名校验失败',
  404: '没有可用的稳定版本',
  409: '更新已在进行中',
  422: '当前部署方式不支持一键更新',
  429: 'GitHub 接口请求过于频繁',
  500: '服务器错误',
  502: '检查 GitHub 版本失败',
  504: '检查 GitHub 版本超时',
  10001: '该钱包地址已存在',
  10002: '订单已存在',
  10003: '没有可用的收款地址',
  10004: '支付金额无效',
  10005: '没有可用的金额通道',
  10006: '汇率计算失败',
  10007: '该交易哈希已被处理',
  10008: '订单不存在',
  10009: '请求参数解析失败',
  10010: '订单状态已变化',
  10011: '超出子订单数量上限',
  10012: '子订单不能再次切换网络',
  10013: '订单不处于待支付状态',
  10014: '该链未启用',
  10016: '不支持该币种',
  10017: '支付方式未启用',
  10018: '支付方式配置不完整',
  10019: '该支付方式不支持此币种或网络',
  10020: 'RPC 节点用途无效',
  10021: 'RPC 节点地址无效',
  10022: '需要 HTTP 节点地址',
  10023: '需要 WebSocket 节点地址',
  10024: 'RPC 节点类型无效',
  10025: '用户名或密码错误',
  10026: '管理员账号已停用',
  10027: '未登录或登录已过期',
  10028: '管理员不存在',
  10029: '原密码错误',
  10030: '收款地址不存在',
  10031: 'API 密钥不存在',
  10032: 'RPC 节点不存在',
  10033: '该订单不适用回调',
  10034: '订单回调地址为空',
  10035: '重发回调失败',
  10036: '通知配置无效',
  10037: '通知事件无效',
  10038: '链上交易校验未通过',
  10039: '仅支持链上订单',
  10040: '初始管理员密码不可用，请查看日志',
  10041: '回调地址无效（必须是公网 http/https 地址）',
  10042: '创建第三方支付订单失败',
  10043: '设置项无效',
  10044: '订单回跳地址无效',
  10045: '订单的 API 密钥不可用',
  10046: '生成 EPay 回跳签名失败',
  10049: '该地址不是此网络的有效地址',
  10050: '登录尝试过多，请稍后再试',
  10051: 'API 密钥的地址或币种配置无效',
  10052: '该收款地址已分配给其他 API 密钥',
  10053: '该 API 密钥未启用此币种或网络',
  10054: '二次验证码错误',
  10055: '二次验证已经开启',
  10056: '二次验证尚未开启',
  10057: '请先开始二次验证设置',
  10058: '二次验证已过期，请重新登录',
};

export function errnoMessage(code, fallback) {
  return ERRNO[code] || fallback || `请求失败（${code}）`;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = 0 } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function buildURL(path, query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query || {})) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) value.forEach((v) => params.append(key, v));
    else params.append(key, value);
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

function headers(path, body) {
  const out = { Accept: 'application/json' };
  if (body !== undefined) out['Content-Type'] = 'application/json';
  if (path.startsWith('/admin/') && auth.token) out.Authorization = `Bearer ${auth.token}`;
  return out;
}

function expireSession(path, status) {
  if (status === 401 && path.startsWith('/admin/') && auth.token) {
    auth.clear();
    window.dispatchEvent(new Event('auth:expired'));
  }
}

async function send(method, path, { query, body, signal } = {}) {
  const res = await fetch(buildURL(path, query), {
    method,
    headers: headers(path, body),
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
    signal,
  });
  expireSession(path, res.status);
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { res, text, json };
}

// Standard envelope: { status_code, message, data }.
export async function request(method, path, options) {
  const { res, text, json } = await send(method, path, options);
  if (json && typeof json === 'object' && 'status_code' in json) {
    if (json.status_code === 200 && res.ok) return json.data;
    throw new ApiError(errnoMessage(json.status_code, json.message), { status: res.status, code: json.status_code });
  }
  if (!res.ok) {
    const message = json && typeof json === 'object' ? json.error || json.message : '';
    throw new ApiError(message || text.trim() || `请求失败（HTTP ${res.status}）`, { status: res.status });
  }
  return json;
}

// Raw JSON responses forwarded from ChainScanner (no envelope).
export async function requestRaw(method, path, options) {
  const { res, text, json } = await send(method, path, options);
  if (!res.ok) {
    const message = json && json.message ? json.message : text.trim();
    throw new ApiError(message || `请求失败（HTTP ${res.status}）`, { status: res.status });
  }
  return json;
}

export const get = (path, query, options) => request('GET', path, { query, ...options });
export const post = (path, body, options) => request('POST', path, { body: body ?? {}, ...options });
export const put = (path, body) => request('PUT', path, { body: body ?? {} });
export const patch = (path, body) => request('PATCH', path, { body: body ?? {} });
export const del = (path) => request('DELETE', path);

// Downloads an authenticated file response.
export async function download(path, query, fallbackName) {
  const res = await fetch(buildURL(path, query), { headers: headers(path), credentials: 'same-origin' });
  expireSession(path, res.status);
  if (!res.ok) {
    const text = await res.text();
    let message = text.trim();
    try {
      const json = JSON.parse(text);
      message = errnoMessage(json.status_code, json.message);
    } catch {
      /* plain text */
    }
    throw new ApiError(message || `下载失败（HTTP ${res.status}）`, { status: res.status });
  }
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = match ? match[1] : fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
