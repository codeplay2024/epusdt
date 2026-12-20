# LTC 与 XMR 自动取址部署说明

本版只需更新 EPUSDT。发卡侧沿用已支持 LTC、XMR 的 PID 版本。请在独立测试服务器完成验收，本机无需启动任何钱包或节点。

使用一键安装时请按 [托管钱包说明](managed-wallets.md) 操作。下文安装及 RPC 设置仅适用于手动维护的服务。

## 1. 准备服务

每个币种连接一个收款钱包，多条自动地址源可用于不同 PID 的授权与统计，资金仍然进入对应币种的同一个钱包。如需资产物理隔离，请使用独立钱包和独立实例。RPC 只允许回环地址。容器内的 localhost 是容器本身，部署时须保证钱包 RPC 与 EPUSDT 位于相同网络命名空间。

以下是小流量实例的起配估算，预留系统、索引、日志和增长空间。实际占用取决于钱包历史、节点版本、缓存与业务量。

| 服务 | 处理器 | 内存 | SSD |
|---|---|---|---|
| Litecoin Core 裁剪 | 2 核 | 4 GB | 40–60 GB |
| Monero 钱包配远程节点 | 2 核 | 2–4 GB | 10–20 GB 起 |
| 两种钱包与收款程序合机，XMR 远程 | 4 核 | 8 GB | 100 GB 起 |
| 自建 Monero 裁剪节点 | 额外 2–4 核 | 额外 4–8 GB | 额外 300 GB 起 |

### Litecoin

1. 从 [Litecoin 官网](https://litecoin.org/) 获取适合服务器的 Litecoin Core，核对签名。使用独立的非 root 服务账户。保护数据目录、配置文件和钱包备份。钱包应有可派生新收款地址的密钥池，优先使用支持派生的观察钱包，普通静态观察地址不能自动派生。
2. 在该账户的数据目录建立 litecoin.conf。以下为示意，凭据必须自行替换。建议使用 rpcauth 并在 EPUSDT 中配置相应的原始 RPC 密码。只允许本机收款服务访问。
   
```ini
server=1
rpcbind=127.0.0.1
rpcallowip=127.0.0.1
rpcport=9332
rpcuser=REPLACE_WITH_RPC_USER
rpcpassword=REPLACE_WITH_UNIQUE_RANDOM_PASSWORD
prune=10000
```

3. 用 systemd 托管 litecoind。检查 litecoin-cli getblockchaininfo 显示主网 main，同步结束，区块和头高度一致。裁剪的数字是区块文件目标 MiB，不等于节点总磁盘上限。仍需下载、验证历史数据。恢复旧钱包时可能需要重下已裁掉的数据。不要同时开启 txindex。
4. 用 Litecoin Core 的钱包管理功能创建或加载 receiving 钱包并保证重启后自动加载。RPC 需要 getwalletinfo、getnewaddress、getblockchaininfo、getaddressinfo、getreceivedbyaddress、listunspent、gettransaction 和 getblockheader。自动取址选择 bech32 的 43 位 ltc1q 主网地址。确认前不要转走收到的输出。当前接口不直接兼容 Electrum 或公共浏览器 API。
5. 在 EPUSDT 填写 http://127.0.0.1:9332/wallet/receiving 和 RPC 用户名、密码。路径末尾应替换成实际加载的钱包名。

[Litecoin Core 节点参数](https://github.com/litecoin-project/litecoin/blob/master/doc/man/litecoind.1) · [钱包接口](https://github.com/litecoin-project/litecoin/blob/master/src/wallet/rpcwallet.cpp)

### Monero

1. 从 [官方渠道](https://www.getmonero.org/downloads/) 获取并校验 Monero CLI。使用独立服务账户，准备能正常生成子地址的主网观察钱包，妥善备份钱包文件和子地址索引。不要在发卡后台填写查看密钥、私钥或助记词。观察钱包不能据此准确判断已经花费的余额。
2. 选择自己控制的远程 monerod 或可信服务商的 HTTPS 节点。钱包从适当的恢复高度扫描属于自己的交易，不需要在本机保存完整链。恢复高度不可晚于第一笔应识别的付款。第三方节点可能漏报或延迟，也能观察连接信息。对可靠性要求高可用自己控制的远端节点或自建裁剪节点。
3. 以下为 monero-wallet-rpc 的配置示例。使用只允许服务账户读取的配置文件和密码文件，通过 systemd 指定 --config-file 启动。需替换所有示例路径、节点和凭据。远程守护程序地址与本地钱包 RPC 地址用途不同。
   
```ini
wallet-file=/srv/monero/receiving
password-file=/srv/monero/wallet-password
rpc-bind-ip=127.0.0.1
rpc-bind-port=18083
rpc-login=REPLACE_USER:REPLACE_RPC_PASSWORD
daemon-address=https://YOUR_NODE_HOST:PORT
untrusted-daemon=1
```

4. 检查钱包同步高度，允许 get_height、get_address_index、get_address、create_address、store 和 get_transfers。自动生成后会先保存再展示。钱包必须有写入自身文件的权限。保持 RPC 身份验证，禁止公网开放钱包端口。
5. 后台填写 http://127.0.0.1:18083/json_rpc、RPC 用户名和密码、钱包账户索引（首个账户为 0）。不要填钱包文件解锁密码。若自建 monerod，可启用 prune-blockchain=1。钱包仍需要同步。

[Monero 钱包服务](https://docs.getmonero.org/interacting/monero-wallet-rpc-reference/) · [钱包接口](https://docs.getmonero.org/rpc-library/wallet-rpc/) · [自建节点](https://docs.getmonero.org/running-node/monerod-systemd/)

## 2. 在 EPUSDT 后台启用

1. 先备份原程序、数据库、配置文件和钱包。保持原启动参数及工作目录，替换程序重启。地址分配和交易凭证与订单库一起备份，不可单独回滚。
2. 到「收款地址 → LTC 与 XMR 钱包 RPC」，分别点「设置钱包 RPC」。保存会进行只读连接检查，成功后立即生效，不会试转账。有未过期的待付款订单时暂时不能修改该币种 RPC。后台配置优先于原 .env，未设置时沿用 LTC_RPC_URL、LTC_RPC_USER、LTC_RPC_PASSWORD 和对应的 XMR 配置。保存的凭据位于运行目录 native-LTC.json、native-XMR.json 中，文件权限 0600，未加密。不得将运行目录映射为静态文件或公开备份。
3. 分别点「报价小数位」，LTC 可选 0–8，XMR 可选 0–12，默认 8、12。保存即时生效，不需要重新输入 RPC 密码，已建单的金额不变。0 位表示整币，过低的位数可能显著抬高小额订单的报价。
4. 点「添加自动地址源」，填写备注。新来源默认停用。到「API 密钥」中将该来源和对应币种分配给自定义 PID，再回收款地址启用。全部可用的 PID 使用没有被绑定的已启用来源。RPC 开头的标识不是付款地址。仅在下单时生成真实地址。相同订单重试沿用已有地址。
5. 原手工池仍可使用。要保证每一单都走自动生成，请仅启用相应的自动地址源，停用同 PID 同币种的手工地址。避免将其他系统的钱包地址混用。启用建单限流，以免大量未付订单生成过多子地址。备份时保留钱包文件、子地址索引及订单分配记录。
6. 在「汇率」确认 ltc、xmr 有可用报价，固定汇率单位是每一单位计价币可兑换的币数。在「链与代币」分别开启链和原生币，合约留空。链上精度固定为 LTC 8、XMR 12，请勿用它设置报价精度。通用「扫描节点」页不反映这两套钱包的独立轮询进度。
7. 在发卡「支付方式」中核对 EPUSDT PID 和密钥，查询可用方式。新按钮使用 l 和 x，接口分别使用 litecoin/LTC 与 monero/XMR。动态菜单存在短时缓存，建单时重新验证授权。

## 核验规则

- 发卡机器人直连 GMPay 充值的两个新币种预留至少 60 分钟，以网关和发卡侧较早的截止时间为准。保持服务器时间同步。收银台占位单和切链沿用原订单时限，短时限不适合慢链。旧渠道的时限保持原样。
- 报价按后台所选位数向上取整。原始实收金额不做取整。LTC 单个未花费输出需达到应付金额，核对主链区块、交易和钱包接收时间，至少 6 次确认。XMR 单个入账记录必须足额且已解锁，至少 10 次确认，核对账户、子地址、时间、高度和双花标记。不会累加多笔小额支付。不要使用多单合并转账，同一交易哈希最多结算一单。
- 超付在后台订单详情中区分应付和链上实收。签名回调保持原报价，发卡系统只按原订单金额记账，不自动退差额。逾期、解锁过晚、时钟偏差或链上异常可能导致已转账但没有自动入账，需要人工核查钱包和订单。不要让用户重复付款。
- 先核对同 PID 两笔等额订单地址不同、跨 PID 钱包隔离、二维码钱包预填金额、同一 PID 重试复用同一单、停用币种时不再建单。再做小额足额和超付验收，核对签名回调只记一次原金额。检查欠付、重复回调、过期、节点断联时余额没有变化。上线前还要复测原有 TRON、BSC 渠道。
