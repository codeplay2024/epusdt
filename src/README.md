# EPUSDT 部署说明

把整个 `src` 文件夹复制到服务器后，进入该目录，只运行这一个脚本：

```sh
bash 一键安装.sh
```

它会提示选择：

```text
1，全新安装，适合全新环境
2，更新源码，适合中途更新了源码
3，重启容器，适合更改了 .env
```

`docker-entrypoint.sh` 是容器内部启动脚本，不要手动运行。

目标环境：Ubuntu + Docker Compose v2。

## 1. 全新安装

选择 `1`。脚本会构建本地镜像、启动容器，并完成首次安装。不用先复制或填写 `.env`。

全新安装只会创建 1 个容器：`epusdt`。扫描服务内置在这个容器里。

安装完成后会打印用户名 `admin` 和一次性初始密码。请立即登录并修改密码。

服务默认只监听本机 `127.0.0.1:8030`，不对公网开放。请用反向代理把域名转到这个地址。

以后如果要改端口，只改 `docker-compose.yaml` 里这两处，并保持端口号一致：

```yaml
- "127.0.0.1:${EPUSDT_PORT:-8030}:8030"
HTTP_LISTEN: "0.0.0.0:8030"
```

改完后重新运行 `bash 一键安装.sh`，选择 `2`。

## 2. 安装后再改配置或域名

只改这一个文件：

```text
runtime/epusdt/.env
```

换成正式域名时，把 `app_uri` 改成你的地址，例如：

```env
app_uri=https://pay.example.com
```

然后重新运行 `bash 一键安装.sh`，选择 `3`。

正式收款前先改好 `app_uri`，因为收银台链接会使用这个地址。

## 3. 以后更新源码

更新了代码后，重新运行 `bash 一键安装.sh`，选择 `2`。

这会按新源码重建镜像并重启容器。数据在 `runtime/epusdt/`，不会因为更新源码被清空。更新前仍建议先备份这个目录。

## 查看日志

```sh
docker compose logs -f epusdt
```

## 许可证

本项目基于 AGPL-3.0 发布。许可证全文见 [LICENSE](LICENSE)。ChainScanner 源码位于 `chainscanner/`，其许可证见该目录中的 `LICENSE` 与 `NOTICE`。

