#!/usr/bin/env bash
# 服务器一键部署：在解压后的项目根目录执行。
# 用法：cd investment && bash server/deploy_on_server.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> 检查 Docker"
if ! command -v docker >/dev/null 2>&1; then
  echo "未检测到 docker，请先安装："
  echo "  curl -fsSL https://get.docker.com | sudo sh"
  echo "  sudo usermod -aG docker \$USER   # 重新登录后生效"
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "未检测到 docker compose 插件，请安装 docker-compose-plugin"
  exit 1
fi

echo "==> 准备 .env"
if [ ! -f server/.env ]; then
  cp server/.env.example server/.env
  echo "已由 .env.example 生成 server/.env"
fi

# 检查占位符：生产环境不能带着默认密钥上线
if grep -qE '^(SECRET_KEY|API_KEY|POSTGRES_PASSWORD)=change-this' server/.env; then
  echo ""
  echo "!! server/.env 里还有未替换的占位符密钥："
  grep -nE '^(SECRET_KEY|API_KEY|POSTGRES_PASSWORD)=change-this' server/.env
  echo "请先编辑 server/.env 替换这些值，再重新运行本脚本。"
  echo "生成随机密钥可用：openssl rand -hex 24"
  exit 1
fi

echo "==> 构建并启动服务"
cd server
docker compose up -d --build

echo "==> 等待网关就绪"
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if ! curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then
  echo "网关未就绪，查看日志：cd server && docker compose logs -f gateway"
  exit 1
fi

echo ""
echo "==> 部署完成"
API_KEY_VALUE=$(grep -E '^API_KEY=' server/.env | head -1 | cut -d= -f2-)
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
[ -z "$IP" ] && IP="服务器IP"
echo "  研究台：  http://$IP:8000/"
echo "  回测页：  http://$IP:8000/backtest?api_key=$API_KEY_VALUE"
echo ""
echo "  回测是写操作，需要在 URL 里带 api_key（上面地址已拼好，收藏它即可）。"
echo "  查看状态：cd server && docker compose ps"
echo "  查看日志：cd server && docker compose logs -f"
