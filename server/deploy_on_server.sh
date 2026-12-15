#!/usr/bin/env bash
# 服务器一键部署：在解压后的项目根目录执行。
# 用法：cd investment && bash server/deploy_on_server.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> 检查行情缓存"
if [ ! -d .pp_cache ] || [ -z "$(ls -A .pp_cache 2>/dev/null)" ]; then
  echo "!! 项目根目录缺少 .pp_cache，回测与宏观数据会为空。"
  echo "   首次部署请用完整部署包（含 .pp_cache），或从仓库 checkout 一份。"
  exit 1
fi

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

# 自动生成密钥：把占位符换成随机串，无需手工编辑。
# 注意 DATABASE_URL 里内嵌了同一个数据库密码，必须同步替换，否则应用连不上库。
if grep -q 'change-this' server/.env; then
  echo "==> 检测到占位符，自动生成密钥并写入 server/.env"
  SECRET=$(openssl rand -hex 24)
  AKEY=$(openssl rand -hex 24)
  DBPASS=$(openssl rand -hex 24)
  sed -i \
    -e "s|^SECRET_KEY=.*|SECRET_KEY=$SECRET|" \
    -e "s|^API_KEY=.*|API_KEY=$AKEY|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$DBPASS|" \
    -e "s|postgresql+psycopg2://research:[^@]*@|postgresql+psycopg2://research:$DBPASS@|" \
    server/.env
  echo "已生成 SECRET_KEY / API_KEY / POSTGRES_PASSWORD，并同步 DATABASE_URL。"
  echo "请妥善保存 server/.env（含 API_KEY，回测页网址要用）："
  grep -E '^(SECRET_KEY|API_KEY|POSTGRES_PASSWORD|DATABASE_URL)=' server/.env
fi

# 二次校验：确认没有残留占位符
if grep -q 'change-this' server/.env; then
  echo "!! server/.env 仍有未替换的占位符，请检查："
  grep -n 'change-this' server/.env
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
API_KEY_VALUE=$(grep -E '^API_KEY=' .env | head -1 | cut -d= -f2-)
echo "  研究台：  http://<公网IP>:8000/"
echo "  回测页：  http://<公网IP>:8000/backtest?api_key=$API_KEY_VALUE"
echo "  （公网 IP 在云厂商控制台查看，不要用 hostname -I 的内网地址）"
echo ""
echo "  回测是写操作，需要在 URL 里带 api_key（上面地址已拼好，收藏它即可）。"
echo "  查看状态：cd server && docker compose ps"
echo "  查看日志：cd server && docker compose logs -f"
