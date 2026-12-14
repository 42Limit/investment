# 服务器部署指南

适用环境：Linux 服务器，已安装或准备安装 Docker。部署的是微服务版（六个容器）。

## 一、安装 Docker

如果服务器还没有 Docker，执行：

```
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
```

第二条命令把当前用户加入 docker 组，**需要重新登录才生效**。重新登录后用 `docker --version` 验证。

## 二、上传部署包

本地执行（把 IP 换成服务器地址，用户名按需调整）：

```
scp dist/investment-deploy.tar.gz user@服务器IP:~/
```

服务器上解压：

```
tar -xzf ~/investment-deploy.tar.gz
cd ~/investment
```

## 三、一键部署

```
bash server/deploy_on_server.sh
```

你不需要手动设置任何密码。

脚本会检查 Docker，然后自动生成 `SECRET_KEY`、`API_KEY`、`POSTGRES_PASSWORD` 三个随机串写进 `server/.env`，同时同步更新 `DATABASE_URL` 里内嵌的数据库密码（这里必须用同一个密码，否则应用连不上数据库）。随后构建镜像、启动六个容器、等待网关就绪，最后打印带 api_key 的访问地址。

生成的值会打印在屏幕上，其中 API_KEY 就是回测页网址里那一串，记下来。

整个 `.env` 都保存在服务器上，不要再传到别处。

## 四、验证

脚本结束时打印两个地址：

**研究台** `http://服务器IP:8000/` — 直接打开，能看到宏观数据和周期定位。

**回测页** `http://服务器IP:8000/backtest?api_key=一串字符` — 注意 URL 里带 api_key，收藏这个完整地址。回测是写操作，网关要求鉴权，前端会自动把这个 key 存到浏览器 localStorage，之后刷新页面也保留。

其他检查命令：

```
cd server
docker compose ps          # 六个容器都应该是 Up
docker compose logs -f     # 看实时日志
docker compose restart     # 重启全部服务
```

## 五、防火墙

只对外开放 **8000** 端口。数据库 5432 和 Redis 6379 已经配置成只在 Docker 内部网络暴露，不需要也不应该对外开放。

如果服务器有 firewalld 或 ufw，放行 8000：

```
sudo ufw allow 8000/tcp
```

## 六、数据与升级

行情缓存数据在 `.pp_cache/`（随包附带），数据库在 Docker 卷 `pgdata`，Redis 数据在 `redisdata`。这两个卷独立于容器，升级或重建容器不会丢数据。

升级流程：上传新包解压到新目录、改好 .env、停旧服务、起新服务。数据卷名字不变，所以数据库内容会保留。

## 七、常见问题

**容器反复重启** — 先看日志 `docker compose logs gateway`。常见原因是端口被占用，或内存不足导致数据库启动失败。密钥已由脚本自动生成，不用再手动改。

**回测报 401** — 访问地址没带 api_key。用 `http://服务器IP:8000/backtest?api_key=你设的key` 重新打开一次，前端会记住。

**宏观数据为空** — 首次启动后 data-service 需要联网拉 FRED 数据，等一两分钟再看。服务器必须能访问 fred.stlouisfed.org。

**网关 502** — 后端服务没就绪。`docker compose ps` 看哪个没起来，再看它的日志。
