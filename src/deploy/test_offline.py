"""Pure fixtures only. Never start a wallet or contact a real node."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import json
import tarfile
import unittest
import agent
import pool
import restore


def nodes():
    return {('host%d.example%d.net'%(i,i),443):(3400000+i%2,'8.1.%d.1'%i,50+i) for i in range(5)}


class Offline(unittest.TestCase):
    def test_diversity(self):
        sample = nodes()
        self.assertEqual(len(pool.quorum(sample)[0]),5)
        self.assertFalse(pool.quorum({ep:(h,'8.1.1.1',ms) for ep,(h,ip,ms) in sample.items()})[0])
        self.assertFalse(pool.quorum({('a%d.example.net'%i,443):x for i,x in enumerate(sample.values())})[0])

    def test_disagreement(self):
        sample = nodes()
        sample[next(iter(sample))]=(3400005,'8.2.1.1',40)
        self.assertEqual(pool.quorum(sample),([],0))

    def test_isolation(self):
        for addr in ['10.1.1.1','127.0.0.1','192.168.0.3','169.254.169.254','0.0.0.0','224.1.0.1','168.63.129.16','100.64.2.3']:
            with patch('pool.socket.getaddrinfo',return_value=[(0,0,0,0,(addr,443))]):
                with self.assertRaises(ValueError):
                    pool.resolve('example.com',443)
        for host in ['localhost','user@foo.net','foo.net/path','1.2.3.4','foo.net:22']:
            with self.assertRaises(ValueError):
                pool.resolve(host,443)

    def test_missing_wallet_never_recreated(self):
        with TemporaryDirectory() as folder, patch.object(agent,'DATA',Path(folder)), patch.object(agent,'xmr',False,create=True), patch.object(agent,'rpc',side_effect=[[],{'wallets':[]}]) as call:
            with self.assertRaises(ValueError):
                agent.open_wallet()
            self.assertEqual(call.call_count,2)

    def test_watch_wallet_import(self):
        with TemporaryDirectory() as folder, patch.object(agent,'DATA',Path(folder)), patch.object(agent,'xmr',True,create=True), patch.object(agent,'rpc',side_effect=[ValueError(),{},dict(address='primary'),{}]) as call:
            root = Path(folder)
            (root/'create').touch()
            (root/'view').write_text('primary'+chr(10)+'view'+chr(10)+'15')
            (root/'wallet.password').write_text('fixture')
            agent.open_wallet()
            method, args = call.call_args_list[1].args
            self.assertEqual(method,'generate_from_keys')
            self.assertNotIn('spendkey',args)
            self.assertEqual(args['restore_height'],15)
            self.assertFalse((root/'view').exists())

    def test_directory(self):
        response = {'data':{'items':[dict(nettype='mainnet',protocol='https',is_available=True,
                   hostname='node.example.net',port=p) for p in [443,22]]}}
        with patch('pool.fetch',return_value=(json.dumps(response),'8.8.8.8')):
            self.assertEqual(list(pool.discover()),[('node.example.net',443)])

    def test_fork_and_failover(self):
        sample = nodes()
        p = pool.Pool()
        p.peers=set(sample)
        with patch('pool.discover',return_value=[]), patch('pool.probe',side_effect=lambda ep:sample[ep]), patch('pool.anchor',side_effect=lambda ep,h:('a'*64,sample[ep][1])):
            p.refresh()
            initial = p.selection
            self.assertTrue(initial)
            del sample[initial]
            for _ in range(2):
                p.refresh()
                self.assertIsNone(p.selection)
            p.refresh()
            self.assertTrue(p.selection)
            self.assertNotEqual(initial,p.selection)
            self.assertEqual(p.switched,1)
            bad = p.selection
            with patch('pool.anchor',side_effect=lambda ep,h:('b' if ep==bad else 'a',sample[ep][1])):
                p.refresh()
                self.assertIsNone(p.selection)
            sample.clear()
            p.refresh()
            self.assertIsNone(p.selection)

    def bundle(self, name='runtime/epusdt/orders.db', link=False):
        stream=BytesIO()
        with tarfile.open(fileobj=stream,mode='w') as archive:
            for filename in ['runtime/epusdt/.env',name]:
                item=tarfile.TarInfo(filename)
                item.size=3
                if link and filename==name:
                    item.type=tarfile.SYMTYPE
                    item.linkname='/etc'
                archive.addfile(item,BytesIO(b'abc'))
        stream.seek(0)
        return stream

    def test_restore(self):
        with TemporaryDirectory() as temp:
            dest=Path(temp,'runtime')
            restore.extract(self.bundle(),dest)
            self.assertEqual((dest/'epusdt/orders.db').read_bytes(),b'abc')
            with self.assertRaises(FileExistsError):
                restore.extract(self.bundle(),dest)

    def test_bad_archive(self):
        with TemporaryDirectory() as temp:
            dest=Path(temp,'runtime')
            for stream in (self.bundle('runtime/../oops'),self.bundle('/etc/passwd'),self.bundle(link=True)):
                with self.assertRaises(ValueError):
                    restore.extract(stream,dest)
                self.assertFalse(dest.exists())


if __name__=='__main__':
    unittest.main()
