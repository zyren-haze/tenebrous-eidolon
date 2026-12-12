#!/bin/bash
# Selene 开通服务 · 一键安装
# 用法（在服务器上以 root 身份执行）：
#   bash install.sh
# 或者：
#   curl -fsSL 链接 | bash

set -e

DIR=/root/selene
mkdir -p "$DIR"
cd "$DIR"

echo ""
echo "=== 1/4 下载程序 ==="
SRC_LOCAL="$(dirname "$0")/server.js"
if [ -f "$SRC_LOCAL" ]; then
  cp "$SRC_LOCAL" server.js
  echo "用本地文件"
else
  OK=0
  for U in \
    "https://cdn.jsdelivr.net/gh/zyren-haze/tenebrous-eidolon@main/selene/server/server.js" \
    "https://raw.githubusercontent.com/zyren-haze/tenebrous-eidolon/main/selene/server/server.js"
  do
    if curl -fsSL --max-time 30 "$U" -o server.js; then OK=1; echo "下载完成：$U"; break; fi
  done
  if [ "$OK" != "1" ]; then
    echo "下载失败。网络连不上 GitHub，换个时间再试，或者手动把 server.js 传上来。"
    exit 1
  fi
fi

echo ""
echo "=== 2/4 安装 Node ==="
if command -v node >/dev/null 2>&1 && [ "$(node -v | sed 's/v//' | cut -d. -f1)" -ge 16 ]; then
  echo "已有 node $(node -v)"
else
  echo "正在装 node，可能要一两分钟…"
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1 || {
    apt-get update -y >/dev/null 2>&1
    apt-get install -y nodejs >/dev/null 2>&1
  }
  apt-get install -y nodejs >/dev/null 2>&1 || true
  echo "node $(node -v 2>/dev/null || echo '装失败')"
fi

echo ""
echo "=== 3/4 生成管理密码 ==="
if [ -f .env ]; then
  ADMIN_KEY=$(grep '^ADMIN_KEY=' .env | cut -d= -f2-)
  echo "沿用已有的密码"
else
  ADMIN_KEY=$(head -c 32 /dev/urandom | base64 | tr -dc 'a-zA-Z0-9' | head -c 12)
  echo "ADMIN_KEY=$ADMIN_KEY" > .env
  echo "新密码已生成"
fi
chmod 600 .env

echo ""
echo "=== 4/4 启动 ==="
if command -v pm2 >/dev/null 2>&1; then
  pm2 delete selene >/dev/null 2>&1 || true
else
  npm install -g pm2 >/dev/null 2>&1
fi

ADMIN_KEY="$ADMIN_KEY" pm2 start server.js --name selene --update-env >/dev/null
pm2 save >/dev/null 2>&1
pm2 startup >/dev/null 2>&1 || true

sleep 1
IP=$(curl -s --max-time 8 ifconfig.me || curl -s --max-time 8 ip.sb || echo "你的服务器IP")

echo ""
echo "============================================"
echo "  装好了"
echo ""
echo "  管理页："
echo "  http://$IP:8080/admin?key=$ADMIN_KEY"
echo ""
echo "  App 里填的服务地址："
echo "  http://$IP:8080"
echo ""
echo "  管理密码：$ADMIN_KEY"
echo "  （已经存到 /root/selene/.env，忘了可以看）"
echo "============================================"
echo ""
echo "如果网页打不开，去云服务器控制台的安全组里放行 8080 端口。"
echo ""