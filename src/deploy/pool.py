"""Untrusted mainnet RPC directory, health quorum and loopback relay."""
import concurrent.futures as cf
import http.client
import http.server
import ipaddress
import json
import re
import socket
import ssl
import threading
import time

DOMAIN = re.compile(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}")
DIRECTORY = "/api/v1/nodes?protocol=https&nettype=mainnet&status=1&spynode=0&limit=50&sort_by=uptime&sort_direction=desc"


def resolve(host, port):
    if not DOMAIN.fullmatch(host) or port not in (443, 8443, 18081, 18089):
        raise ValueError()
    addrs = {ipaddress.IPv4Address(x[4][0]) for x in
             socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_STREAM)}
    if not addrs or any(not ip.is_global or ip.is_multicast or ip.is_reserved or
                        str(ip) == '168.63.129.16' for ip in addrs):
        raise ValueError()
    return str(min(addrs))


class Pinned(http.client.HTTPSConnection):
    def connect(self):
        raw = socket.create_connection((self.ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(raw, server_hostname=self.host)


def fetch(endpoint, path, body=None, kind='application/json', limit=2**20, timeout=5):
    host, port = endpoint
    c = Pinned(host, port, context=ssl.create_default_context(), timeout=timeout)
    c.ip = resolve(host, port)
    try:
        c.request('GET' if body is None else 'POST', path, body, {'Content-Type': kind})
        r = c.getresponse()
        if r.status != 200 or (body is None and r.headers.get_content_type() != 'application/json'):
            raise IOError()
        data = r.read(limit+1)
        if len(data) > limit:
            raise IOError()
        return data, c.ip
    finally:
        c.close()


def discover():
    data, _ = fetch(('xmr.ditatompel.com', 443), DIRECTORY)
    for entry in json.loads(data)['data']['items'][:50]:
        if entry.get('nettype') != 'mainnet' or entry.get('protocol') != 'https' or not entry.get('is_available'):
            continue
        name = str(entry.get('hostname', '')).lower()
        if DOMAIN.fullmatch(name) and entry.get('port') in (443, 8443, 18081, 18089):
            yield name, int(entry['port'])


def probe(endpoint):
    start = time.monotonic()
    data, ip = fetch(endpoint, '/get_info', b'{}')
    obj = json.loads(data)
    height = obj['height']
    if (obj.get('status') != 'OK' or obj.get('mainnet') is not True or
            not obj.get('synchronized') or obj.get('offline') or obj.get('busy_syncing') or
            type(height) is not int or not 1_000_000 < height < 100_000_000):
        raise ValueError()
    return height, ip, round((time.monotonic()-start)*1000)


def anchor(ep, height):
    payload = json.dumps(dict(jsonrpc="2.0", id="0", method="get_block_header_by_height",
                              params=dict(height=height))).encode()
    body, ip = fetch(ep, "/json_rpc", payload)
    header = json.loads(body)["result"]["block_header"]
    if (header["height"] != height or header.get("orphan_status") or
            not re.fullmatch("[0-9a-f]{64}", header["hash"]) or
            not -300 < time.time()-header["timestamp"] < 5400):
        raise ValueError()
    return header["hash"], ip


def consistent(peers, height, results):
    with cf.ThreadPoolExecutor(5) as pool:
        jobs = {pool.submit(anchor, ep, height-6): ep for ep in peers}
        hashes = set()
        verified = []
        for f, ep in jobs.items():
            try:
                block, ip = f.result()
                if ip == results[ep][1]:
                    verified.append(ep)
                    hashes.add(block)
            except Exception:
                pass
        return verified if len(verified)>=3 and len(hashes)==1 else []


def quorum(results):
    groups, networks, rows = set(), set(), []
    for ep, (height, ip, ms) in sorted(results.items(), key=lambda x: x[1][2]):
        group = '.'.join(ep[0].split('.')[-2:])
        subnet = ip.rsplit('.', 1)[0]
        if group in groups or subnet in networks or ms > 5000:
            continue
        groups.add(group)
        networks.add(subnet)
        rows.append((ep, height))
    if len(rows) < 3 or max(h for _, h in rows)-min(h for _, h in rows) > 3:
        return [], 0
    return [k for k, _ in rows[:5]], sorted(h for _, h in rows)[len(rows)//2]


class Pool:
    def __init__(self):
        self.peers = {('node.moneroworld.com', 18089), ('node.sethforprivacy.com', 443),
                      ('xmr-node.cakewallet.com', 443), ('nodes.hashvault.pro', 18081),
                      ('node.community.rino.io', 443)}
        self.failed, self.cooldown, self.misses = {}, {}, {}
        self.last_fetch = self.last_all = self.checked = 0
        self.current = None
        self.selection = None
        self.results = {}
        self.height = 0
        self.rows = []
        self.switched = 0
        self.error = threading.Event()
        self.relay_failures = 0

    def refresh(self, force=False, discover_now=False):
        now = time.time()
        if discover_now or now-self.last_fetch >= (300 if len(self.results)<3 or not self.selection else 21600):
            self.last_fetch = now
            try:
                self.peers.update(discover())
            except Exception:
                pass
            force = True
        for ep, start in list(self.failed.items()):
            if now-start > 3600:
                self.peers.discard(ep)
                self.failed.pop(ep)
                self.cooldown[ep] = now+21600
        active = [x for x in self.peers if self.cooldown.get(x, 0) <= now]
        if force or now-self.last_all >= 300 or not self.selection:
            self.last_all = now
            targets = sorted(active, key=lambda ep: (ep not in self.results, self.misses.get(ep, 0)))[:20]
        else:
            targets = [ep for ep in self.results if ep in active][:5]
        results = {}
        with cf.ThreadPoolExecutor(10) as pool:
            futures = {pool.submit(probe, ep): ep for ep in targets}
            for f in cf.as_completed(futures):
                ep = futures[f]
                try:
                    results[ep] = f.result()
                    self.misses[ep] = 0
                    self.failed.pop(ep, None)
                except Exception:
                    self.failed.setdefault(ep, now)
                    self.misses[ep] = self.misses.get(ep, 0)+1
                    if self.misses[ep] >= 3:
                        self.cooldown[ep] = now+900
        approved, height = quorum(results)
        if self.error.is_set() and self.current:
            self.error.clear()
            self.relay_failures = 0
            self.cooldown[self.current] = now+900
            self.failed.setdefault(self.current, now)
            approved, height = quorum({k:v for k,v in results.items() if k != self.current})
        if approved:
            approved = consistent(approved, height, results)
        if approved and self.current not in approved:
            if self.current and self.current not in results and self.misses.get(self.current, 0)<3 and self.cooldown.get(self.current,0)<=now:
                approved = []
            else:
                if self.current:
                    self.switched += 1
                self.current = approved[0]
        self.height = height if approved else 0
        self.selection = self.current if approved else None
        self.checked = time.time()
        self.results = {k:results[k] for k in approved} if approved else results
        self.rows = [dict(host='%s:%s'%ep, height=results.get(ep,(0,))[0],
                          ms=results[ep][2] if ep in results else 0,
                          role='当前' if ep == self.selection else '备用' if ep in approved else
                          '冷却' if self.cooldown.get(ep,0)>now else '待核验')
                     for ep in sorted(self.peers, key=lambda ep: (ep != self.selection, ep not in approved))[:50]]


def relay(pool):
    class Handler(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, *args):
            pass

        def do_POST(self):
            endpoint = pool.selection
            if not endpoint or time.time()-pool.checked > 80 or not re.fullmatch(r'/[a-zA-Z0-9_.]{1,64}', self.path):
                return self.send_error(503)
            try:
                self.connection.settimeout(30)
                n = int(self.headers['Content-Length'])
                if not 0 <= n <= 8*1024**2:
                    raise ValueError()
                body = self.rfile.read(n)
                kind = 'application/octet-stream' if self.path.endswith('.bin') else 'application/json'
                data, _ = fetch(endpoint, self.path, body, kind, 64*1024**2, 30)
            except Exception:
                if endpoint == pool.selection:
                    pool.relay_failures += 1
                    if pool.relay_failures >= 3:
                        pool.error.set()
                return self.send_error(502)
            pool.relay_failures = 0
            self.send_response(200)
            self.send_header('Content-Length', str(len(data)))
            self.send_header('Content-Type', kind)
            self.end_headers()
            self.wfile.write(data)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 18085), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
