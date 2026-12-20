"""Run only in the isolated wallet container. No Docker socket or web listener."""
import base64
import json
import os
from pathlib import Path
import signal
import subprocess as sp
import sys
import tarfile
import tempfile
import threading
import time
import urllib.request as http

from pool import Pool, relay

DATA = Path('/wallet')
CONTROL = Path('/control')
stop = threading.Event()


def put(path, text):
    tmp = path.with_suffix('.tmp')
    tmp.write_text(text)
    tmp.replace(path)


def rpc(method, params=None, root=False, timeout=12):
    url = endpoint.split('/wallet/')[0] if root else endpoint
    req = http.Request(url, json.dumps(dict(jsonrpc='2.0' if xmr else '1.0', id='local',
                      method=method, params=params if params is not None else ({} if xmr else []))).encode(),
                      {'Content-Type': 'application/json'})
    if not xmr:
        req.add_header('Authorization', 'Basic '+base64.b64encode(('epusdt:'+password).encode()).decode())
    with opener.open(req, timeout=timeout) as stream:
        msg = json.load(stream)
    if msg.get('error') or 'result' not in msg:
        raise ValueError()
    return msg['result']


def launch():
    if xmr:
        put(DATA/'monero.conf', 'rpc-login=epusdt:'+password+'\n')
        args = ['monero-wallet-rpc', '--config-file=/wallet/monero.conf', '--wallet-dir=/wallet',
                '--daemon-address=http://127.0.0.1:18085', '--daemon-ssl=disabled',
                '--untrusted-daemon', '--rpc-bind-ip=127.0.0.1', '--rpc-bind-port=18083',
                '--log-file=/wallet/rpc.log','--max-log-files=2', '--max-log-file-size=5000000']
    else:
        put(DATA/'litecoin.conf', 'rpcuser=epusdt\nrpcpassword='+password+'\n')
        args = ['litecoind', '-datadir=/wallet', '-prune=5000', '-server=1', '-rpcbind=127.0.0.1',
                '-rpcallowip=127.0.0.1', '-rpcport=9332', '-dbcache=384', '-listen=0', '-printtoconsole=0']
    return sp.Popen(args, stdout=sp.DEVNULL, stderr=sp.DEVNULL)


def open_wallet():
    fresh = DATA/'create'
    if xmr:
        opts = dict(filename='receiving', password=(DATA/'wallet.password').read_text().strip())
        try:
            rpc('get_address', {'account_index':0})
            loaded = True
        except Exception:
            loaded = False
        if loaded:
            pass
        elif (DATA/'receiving.keys').exists():
            rpc('open_wallet', opts, timeout=120)
        elif fresh.exists():
            if (DATA/'view').exists():
                addr, view, start = (DATA/'view').read_text().splitlines()
                rpc('generate_from_keys', dict(opts, address=addr, viewkey=view, restore_height=int(start)), timeout=120)
            else:
                rpc('create_wallet', dict(opts, language='English'), timeout=120)
        else:
            raise ValueError()
        result = rpc('get_address', {'account_index':0})
        if (DATA/'view').exists():
            if result['address'] != (DATA/'view').read_text().splitlines()[0]:
                raise ValueError()
            (DATA/'view').unlink()
        rpc('store')
    else:
        if 'receiving' not in rpc('listwallets', root=True):
            if 'receiving' in [w['name'] for w in rpc('listwalletdir', root=True)['wallets']]:
                rpc('loadwallet', ['receiving'], True, 120)
            elif fresh.exists() and not (DATA/'imported').exists():
                rpc('createwallet', ['receiving'], True, 120)
            else:
                raise ValueError()
        info = rpc('getwalletinfo')
        if info['walletname'] != 'receiving':
            raise ValueError()
        if fresh.exists():
            rpc('getnewaddress', ['installation','bech32'])
    fresh.unlink(missing_ok=True)


def backup():
    out = DATA/'backups'
    out.mkdir(exist_ok=True)
    target = out/time.strftime('%Y%m%dT%H%M%SZ.age', time.gmtime())
    tmp = out/'partial'
    with tempfile.TemporaryDirectory(dir='/scratch') as folder:
        if xmr:
            rpc('store')
            files = [DATA/x for x in ('receiving', 'receiving.keys', 'wallet.password')]
        else:
            files = [Path(folder)/'wallet.dat']
            rpc('backupwallet', [str(files[0])], timeout=120)
        with tmp.open('wb') as stream, sp.Popen(['age','-r',(DATA/'recipient').read_text().strip()],
                                                stdin=sp.PIPE, stdout=stream) as age:
            with age.stdin, tarfile.open(fileobj=age.stdin, mode='w|') as bundle:
                for path in files:
                    if not path.is_file() or path.is_symlink() or not path.stat().st_size:
                        raise ValueError()
                    bundle.add(path, arcname=path.name)
            if age.wait() != 0:
                raise IOError()
            stream.flush()
            os.fsync(stream.fileno())
    tmp.replace(target)
    for path in sorted(out.glob('*.age'))[1:-14]:
        path.unlink()


def monitor(pool):
    while not stop.is_set():
        try:
            force, discover = take('check'), take('discover')
            pool.refresh(force, discover)
        except Exception:
            pool.selection = None
        for _ in range(30):
            if stop.wait(1):
                return
            if (CONTROL/'check').exists() or (CONTROL/'discover').exists() or pool.error.is_set():
                break


def take(name):
    try:
        (CONTROL/name).unlink()
        return True
    except FileNotFoundError:
        return False


def run():
    pool = Pool()
    if xmr:
        relay(pool)
        threading.Thread(target=monitor, args=(pool,), daemon=True).start()
    child = launch()
    opened = False
    failed_backup = False
    retry = 0
    while not stop.is_set() and child.poll() is None:
        state = dict(ready=False, height=0, target=pool.height, nodes=pool.rows, switches=pool.switched,
                     reason='等待远程节点交叉核验' if xmr else '等待 Litecoin Core 启动')
        try:
            if xmr and (not pool.selection or time.time()-pool.checked > 80):
                raise ValueError()
            state['reason'] = '钱包 RPC 启动中或连接失败'
            if not opened:
                open_wallet()
                opened = True
            if xmr:
                height = rpc('get_height')['height']
                target = pool.height
                synced = bool(pool.selection and time.time()-pool.checked <= 80 and target and abs(height-target)<=2)
            else:
                chain = rpc('getblockchaininfo')
                height, target = chain['blocks'], chain['headers']
                synced = (chain['chain']=='main' and not chain['initialblockdownload'] and
                          height>0 and height >= target-1 and rpc('getconnectioncount')>0 and
                          not rpc('getwalletinfo').get('scanning') and
                          time.time()-rpc('getblockheader',[chain['bestblockhash']])['time'] < 3600)
            state.update(height=height, target=target)
            snapshots = sorted((DATA/'backups').glob('*.age'))
            if time.time()>retry and (take('backup') or failed_backup or not snapshots or time.time()-snapshots[-1].stat().st_mtime >= 86400):
                try:
                    backup()
                    failed_backup = False
                    retry = time.time()+60
                except Exception:
                    failed_backup = True
                    retry = time.time()+60
            snapshots = sorted((DATA/'backups').glob('*.age'))
            verified = bool(snapshots and (DATA/'verified').is_file() and
                            (DATA/'verified').read_text().strip() == (DATA/'recipient').read_text().strip())
            state.update(backups=[p.name for p in snapshots], verified=verified, backupError=failed_backup,
                         ready=synced and verified,
                         reason='同步中或高度异常' if not synced else '首次备份待验证' if not verified else '同步正常')
        except Exception:
            pass
        if xmr and (pool.error.is_set() or not pool.selection or time.time()-pool.checked>80):
            state.update(ready=False, reason='等待远程节点交叉核验')
        put(CONTROL/'health.json', json.dumps(dict(state, checked=int(time.time()))))
        stop.wait(10)
    (CONTROL/'health.json').unlink(missing_ok=True)
    if child.poll() is None:
        child.terminate()
        child.wait(timeout=110)
    if not stop.is_set():
        sys.exit(1)


if __name__ == '__main__':
    os.umask(0o077)
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    xmr = sys.argv[1] == 'XMR'
    password = (DATA/'rpc.password').read_text().strip()
    endpoint = 'http://127.0.0.1:'+('18083/json_rpc' if xmr else '9332/wallet/receiving')
    auth = http.HTTPDigestAuthHandler()
    auth.add_password(None, endpoint, 'epusdt', password)
    opener = http.build_opener(http.ProxyHandler({}), auth)
    run()
