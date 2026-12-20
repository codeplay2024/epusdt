# Sourced from 一键安装.sh. No wallet daemon runs in this terminal.
umask 077
compose() {
  local args=(-f docker-compose.yaml) coin
  for coin in LTC XMR; do
    if [[ -f runtime/wallets/$coin/enabled ]]; then args+=(-f "deploy/$coin.yaml"); fi
  done
  docker compose "${args[@]}" "$@"
}

requirements() {
  local symbol=$1 mincpu=2 minmem=3800 mindisk=40 free cpu ram
  [[ $(uname -m) == x86_64 ]] || fail "钱包镜像仅支持 Linux amd64"
  if [[ $symbol == XMR && ! -e runtime/wallets/LTC/enabled ]]; then
    minmem=1900; mindisk=15
  elif [[ $symbol == BOTH || $symbol == LTC && -e runtime/wallets/XMR/enabled ]]; then
    mindisk=60
  else
    if [[ $symbol == XMR ]]; then mindisk=20; fi
  fi
  cpu=$(nproc)
  ram=$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)
  free=$(df -Pk runtime | awk 'END {print int($4/1048576)}')
  info "可用 CPU $cpu，物理内存 $ram MiB，数据盘剩余 $free GiB"
  (( cpu >= mincpu && ram >= minmem && free >= mindisk )) ||
    fail "本脚本最低要求 $mincpu 核、$minmem MiB 内存、剩余 $mindisk GiB"
}

tools() {
  [[ $EUID == 0 ]] || fail "请使用 sudo bash 一键安装.sh"
  if ! command -v age >/dev/null || ! command -v python3 >/dev/null || ! command -v openssl >/dev/null; then
    apt-get update && apt-get install -y age python3 openssl || fail "请先安装 age、python3 和 openssl"
  fi
}

identity() {
  local dir=/root/.epusdt-backup
  mkdir -p "$dir"
  key="$dir/$(printf %s "$PWD" | sha256sum | cut -c1-16).key"
  if [[ ! -f $key ]]; then age-keygen -o "$key"; fi
  chmod 600 "$key"
  recipient=$(age-keygen -y "$key")
  info "备份解密文件 $key 请立即另存至离线安全位置，切勿发给他人"
}

install_wallet() {
  local coin=$1 w=runtime/wallets/$1 ctrl=runtime/epusdt/wallet-control/$1
  local cfg=runtime/epusdt/native-$1.json port mode file address view height
  already_installed || fail "请先安装或恢复 EPUSDT"
  tools
  if [[ -f $w/enabled ]]; then
    compose up -d --no-deps --build "wallet-${coin,,}"
    return
  fi
  [[ ! -e $cfg && ! -e $w && ! -e $ctrl ]] || fail "已有配置或钱包文件，拒绝覆盖。请先核对旧钱包和未付款订单。"
  if grep -Eiq "^[[:space:]]*${coin}_RPC_(URL|PASSWORD|USER)=.+" "$env_file"; then
    fail "检测到已有 RPC，请先核对原服务，禁止自动换钱包"
  fi
  if [[ ${prechecked:-} != BOTH ]]; then requirements "$coin"; fi
  identity
  read -rp "$coin 钱包 1 新建热钱包，2 接入已有钱包，其他取消：" mode
  case "$coin-$mode" in
    LTC-2)
      read -rp "兼容 Litecoin Core 的钱包备份 wallet.dat 路径（使用副本）：" file
      [[ -s $file && -f $file ]] || fail "文件无效" ;;
    XMR-2)
      read -rp "主网主地址：" address
      read -rsp "私有查看密钥（不输入消费密钥）：" view; echo
      read -rp "恢复区块高度，必须早于首笔收款，不确定填 0：" height
      [[ $address =~ ^4[1-9A-HJ-NP-Za-km-z]{94}$ && $view =~ ^[0-9a-fA-F]{64}$ && $height =~ ^[0-9]{1,8}$ ]] || fail "输入格式不正确" ;;
    LTC-1|XMR-1) info "创建本机热钱包，服务器失陷可能导致资金损失" ;;
    *) fail "已取消" ;;
  esac
  docker compose -f docker-compose.yaml -f "deploy/$coin.yaml" build "wallet-${coin,,}"
  mkdir -p "$w" "$ctrl"
  printf '%s\n' "$recipient" > "$w/recipient"
  openssl rand -hex 32 > "$w/rpc.password"
  if [[ $coin == XMR ]]; then
    port=18083/json_rpc
    openssl rand -hex 32 > "$w/wallet.password"
    if [[ $mode == 2 ]]; then
      printf '%s\n' "$address" "$view" "$height" > "$w/view"
      unset view
    fi
  else
    port=9332/wallet/receiving
    mkdir -p "$w/wallets/receiving"
    if [[ $mode == 2 ]]; then
      install -m 600 "$file" "$w/wallets/receiving/wallet.dat"
      touch "$w/imported"
    else
      rmdir "$w/wallets/receiving"
    fi
  fi
  touch "$w/create" "$ctrl/managed"
  printf '{"managed":true,"endpoint":"http://127.0.0.1:%s","user":"epusdt","password":"%s","account":0}\n' "$port" "$(<"$w/rpc.password")" > "$cfg.new"
  mv "$cfg.new" "$cfg"
  touch "$w/enabled"
  compose up -d --no-deps "wallet-${coin,,}"
  info "$coin 已后台启动，可关闭终端。请在扫描节点页查看进度，首份备份生成后选 7 验证。"
}

wallet_menu() {
  local choice
  [[ -t 0 ]] || return 0
  read -rp "1 仅 EPUSDT（默认） 2 加 LTC 3 加 XMR 4 两者都加：" choice
  case "$choice" in
    2) install_wallet LTC ;;
    3) install_wallet XMR ;;
    4) local prechecked=BOTH; requirements BOTH; install_wallet LTC; install_wallet XMR ;;
    1|'') ;;
    *) fail "无效选项" ;;
  esac
}

verify_backups() {
  local coin w file id names
  tools
  read -rp "离线保存的 age 身份文件绝对路径（直接回车使用本机默认文件）：" id
  if [[ -z $id ]]; then id="/root/.epusdt-backup/$(printf %s "$PWD" | sha256sum | cut -c1-16).key"; fi
  [[ -f $id ]] || fail "未找到身份文件"
  for coin in LTC XMR; do
    w=runtime/wallets/$coin
    [[ -f $w/enabled ]] || continue
    if [[ $(age-keygen -y "$id") != "$(<"$w/recipient")" ]]; then info "$coin 身份文件不匹配"; continue; fi
    file=$(find "$w/backups" -type f -name '*.age' -print 2>/dev/null | sort | tail -1 || true)
    if [[ -z $file ]]; then info "$coin 还没有快照，请稍后重试"; continue; fi
    names=$(age -d -i "$id" "$file" | tar -itf -)
    if [[ $coin == LTC ]]; then
      [[ $names == wallet.dat ]] || fail "LTC 快照文件清单不符"
    else
      [[ $names == $'receiving\nreceiving.keys\nwallet.password' ]] || fail "XMR 快照文件清单不符"
    fi
    cp "$w/recipient" "$w/verified"
    info "$file 已通过解密及文件清单校验，请另存快照和身份文件，并在隔离设备做恢复演练"
  done
}

export_runtime() {
  local out
  tools
  already_installed || fail "没有已安装的数据"
  read -rp "将停止本实例并保持停机，确认已停止接单并结清在途订单，输入 EXPORT：" answer
  [[ $answer == EXPORT ]] || fail "已取消"
  mkdir -p /root/epusdt-exports
  out=/root/epusdt-exports/epusdt-$(date -u +%Y%m%d-%H%M%S).tar.age
  local ids=()
  mapfile -t ids < <(compose ps -q)
  if (( ${#ids[@]} )); then docker update --restart=no "${ids[@]}" >/dev/null; fi
  compose stop -t 150
  [[ -z $(compose ps --status running --services) ]] || fail "仍有服务在运行"
  tar --hard-dereference -cf - runtime | age -p -o "$out.partial"
  info "请重新输入口令，校验加密归档"
  age -d "$out.partial" | tar -itf - >/dev/null
  mv "$out.partial" "$out"
  sha256sum "$out"
  info "旧机保持停机。请单独带走 /root/.epusdt-backup/ 下对应的身份文件，外部数据库另行迁移。"
}

import_runtime() {
  local file stage
  tools
  [[ ! -e runtime && ! -L runtime ]] || fail "请在没有 runtime 的全新解压目录恢复"
  read -rp "可信迁移包绝对路径：" file
  [[ -f $file ]] || fail "找不到迁移包"
  stage=$(mktemp -d ./.restore-XXXXXXXX)
  if ! age -d "$file" | python3 deploy/restore.py "$stage/runtime"; then
    fail "解密或归档验证失败。未启用数据，请检查受保护的暂存目录 $stage"
  fi
  [[ ! -e runtime && ! -L runtime ]] || fail "目录已存在，拒绝覆盖"
  mv -T "$stage/runtime" runtime
  rmdir "$stage"
  info "已恢复。请核对域名、反向代理、外部数据库与白名单，确认旧机停机后选 2 启动。"
}
