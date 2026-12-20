"""Consume a decrypted archive in a fresh staging directory only."""
import os
import sys
import tarfile
import tempfile
from pathlib import Path


def extract(stream, destination):
    if os.path.lexists(destination):
        raise FileExistsError()
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        with tarfile.open(fileobj=stream, mode="r|") as tar:
            for item in tar:
                parts = Path(item.name).parts
                if not parts or parts[0] != 'runtime' or '..' in parts or not (item.isdir() or item.isfile()):
                    raise ValueError("拒绝链接、特殊文件或越界路径")
                target = Path(temp, *parts)
                target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                if item.isdir():
                    target.mkdir(mode=0o700, exist_ok=True)
                else:
                    with tar.extractfile(item) as src, target.open('xb') as out:
                        while block := src.read(1024*1024):
                            out.write(block)
                    target.chmod(0o600)
        while stream.read(1024*1024):
            pass
        source = Path(temp, 'runtime')
        if not (source/'epusdt/.env').is_file():
            raise ValueError("缺少运行配置")
        for path in (source/'epusdt/wallet-control').glob('*/health.json'):
            path.unlink()
        if os.path.lexists(destination):
            raise FileExistsError()
        source.rename(destination)


if __name__ == '__main__':
    os.umask(0o077)
    extract(sys.stdin.buffer, Path(sys.argv[1]))
