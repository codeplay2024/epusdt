#!/usr/bin/env bash
# 一键安装 / 更新 / 重启。只运行这一个脚本：
#   bash 一键安装.sh
#
# docker-entrypoint.sh 是容器内部启动脚本，不要手动运行。
set -euo pipefail

cd "$(dirname "$0")"

info() { printf '\033[1;36m[操作]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[错误]\033[0m %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "未检测到 docker，请先安装 Docker。"
docker compose version >/dev/null 2>&1 || fail "未检测到 docker compose 插件（需要 Docker Compose v2）。"

export EPUSDT_IMAGE="${EPUSDT_IMAGE:-epusdt-local:latest}"
export EPUSDT_PORT="${EPUSDT_PORT:-8030}"
# 容器内监听端口以 docker-compose.yaml 的 HTTP_LISTEN 为准，避免以后改端口时漏改脚本。
CONTAINER_PORT="$(sed -n 's/.*HTTP_LISTEN:[[:space:]]*"0.0.0.0:\([0-9][0-9]*\)".*/\1/p' docker-compose.yaml | head -n 1)"
CONTAINER_PORT="${CONTAINER_PORT:-8030}"

env_file="runtime/epusdt/.env"

source deploy/install.sh
in_container() { compose exec -T epusdt "$@"; }

already_installed() {
  [[ -f "${env_file}" ]] && grep -qx 'install=false' "${env_file}"
}

read_app_uri() {
  if [[ -f "${env_file}" ]]; then
    sed -n 's/^app_uri=//p' "${env_file}" | tail -n 1
  fi
}

wait_for() {
  local url="$1"
  local label="$2"
  local ready=0
  local _
  for _ in $(seq 1 60); do
    if in_container wget -q -T 2 -O /dev/null "${url}" 2>/dev/null; then
      ready=1
      break
    fi
    sleep 1
  done
  if [[ "${ready}" != 1 ]]; then
    echo "----- 容器状态 -----" >&2
    compose ps >&2 || true
    echo "----- 最近日志 -----" >&2
    compose logs --tail 80 epusdt >&2 || true
    fail "${label} 60 秒内未就绪"
  fi
}

build_image() {
  info "使用本地源码构建镜像 ${EPUSDT_IMAGE} ..."
  compose build
}

start_container() {
  info "启动容器 epusdt（仅本机 127.0.0.1:${EPUSDT_PORT}）..."
  mkdir -p runtime/epusdt
  compose up -d --no-build --pull never --force-recreate
}

choose_action() {
  local choice="${1:-}"
  if [[ -z "${choice}" ]]; then
    [[ -t 0 ]] || fail "请传入序号，例如：bash 一键安装.sh 1"
    # 菜单必须打到 stderr。stdout 会被 action="$(choose_action)" 收走，否则屏幕上看不到选项。
    echo "请选择要执行的操作：" >&2
    echo "  1，全新安装，适合全新环境" >&2
    echo "  2，更新源码，适合中途更新了源码" >&2
    echo "  3，重启容器，适合更改了 .env" >&2
    echo "  4，安装 LTC 裁剪节点及钱包" >&2
    echo "  5，安装 XMR 钱包和自动节点池" >&2
    echo "  6，查看服务状态和资源" >&2
    echo "  7，校验首次钱包备份" >&2
    echo "  8，停机并加密导出迁移包" >&2
    echo "  9，在新服务器恢复迁移包" >&2
    read -r -p "请输入序号：" choice
  fi
  case "${choice}" in
    [1-9]) printf '%s' "${choice}" ;;
    *) fail "无效序号：${choice}。请输入 1 到 9。" ;;
  esac
}

do_fresh_install() {
  if already_installed; then
    fail "检测到已经安装完成。更新源码请选 2，只改配置请选 3。"
  fi

  build_image
  start_container

  info "等待容器内的安装服务就绪 ..."
  wait_for "http://127.0.0.1:${CONTAINER_PORT}/api/install/defaults" "安装服务"

  host_port="${EPUSDT_PORT##*:}"
  app_uri="http://127.0.0.1:${host_port}"

  info "在容器内部提交安装配置 ..."
  body=$(printf '{"app_uri":"%s","http_bind_addr":"0.0.0.0","http_bind_port":%s,"runtime_root_path":"/app/runtime"}' "${app_uri}" "${CONTAINER_PORT}")
  response=$(in_container wget -q -T 30 -O - \
    --header 'Content-Type: application/json' \
    --post-data "${body}" \
    "http://127.0.0.1:${CONTAINER_PORT}/api/install") || fail "安装请求失败，请查看日志：docker compose logs epusdt"
  password=$(printf '%s' "${response}" | sed -n 's/.*"init_password":"\([^"]*\)".*/\1/p')

  info "等待主服务启动 ..."
  wait_for "http://127.0.0.1:${CONTAINER_PORT}/payments/gmpay/v1/config" "主服务"

  echo
  info "安装完成。本次只会创建 1 个容器：epusdt"
  echo "  扫描服务已内置在这个容器里，不会再单独创建扫描容器。"
  echo "  用户名：  admin"
  if [[ -n "${password}" ]]; then
    echo "  初始密码：${password}"
    echo "  请立即登录后台修改密码；该密码只显示这一次。"
  else
    echo "  初始密码：未返回（管理员密码此前已被修改过）。"
  fi
  echo "  默认商户 API Key（PID 1000）的密钥请登录后台查看。"
  echo
  echo "  配置文件：${env_file}"
  echo "  如需换成域名，先改这个文件里的 app_uri，再重新运行本脚本并选 3。"
  echo "  服务只监听本机 127.0.0.1:${EPUSDT_PORT}，请通过反向代理和域名访问。"
}

do_update_source() {
  already_installed || fail "还没有完成安装。全新环境请选 1。"

  build_image
  start_container

  info "等待主服务启动 ..."
  wait_for "http://127.0.0.1:${CONTAINER_PORT}/payments/gmpay/v1/config" "主服务"

  echo
  info "源码已更新，容器已按新镜像重新启动。"
  echo "  数据目录 runtime/epusdt/ 会保留，订单、钱包、配置都不会因为这次更新被清空。"
  echo "  当前对外地址：$(read_app_uri)"
}

do_restart() {
  already_installed || fail "还没有完成安装。全新环境请选 1。"
  compose ps --status running --services | grep -qx 'epusdt' || fail "容器 epusdt 当前没有在运行。请先选 2 启动并更新，或检查 docker compose ps。"

  info "正在重启容器 epusdt ..."
  compose restart epusdt

  info "等待主服务启动 ..."
  wait_for "http://127.0.0.1:${CONTAINER_PORT}/payments/gmpay/v1/config" "主服务"

  echo
  info "容器已重启，新的 .env 配置已生效。"
  echo "  当前对外地址：$(read_app_uri)"
}

action="$(choose_action "${1:-}")"
case "${action}" in
  1) do_fresh_install; wallet_menu ;;
  2) do_update_source ;;
  3) do_restart ;;
  4) install_wallet LTC ;;
  5) install_wallet XMR ;;
  6) compose ps; df -h .; free -h ;;
  7) verify_backups ;;
  8) export_runtime ;;
  9) import_runtime ;;
esac
