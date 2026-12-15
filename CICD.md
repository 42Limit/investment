# 自动部署（CI/CD）

配好之后，本地 `git push` 就会依次触发：

1. **tests 流水线**跑 84 项测试
2. 测试全过，**deploy 流水线**自动打包源码、传到服务器、重建容器、健康检查

不用再手动 scp 传包、解压、启动。测试挂了则不会部署，坏代码上不了服务器。

## 原理

GitHub Actions 在境外运行，它 checkout 代码、打包后用 SSH 连到你的服务器，把包 scp 过去并执行 `docker compose up -d --build`。

**服务器不需要访问 GitHub**——这是关键。国内服务器访问 GitHub 经常不通，这个方案完全绕开了它，只要求服务器能被外部 SSH 连上（你的服务器 22 端口已经验证可用）。

部署时会保护两样东西：

**密钥** `server/.env` — 服务器上的版本会被保留，不会被仓库里的模板覆盖。

**行情缓存** `.pp_cache` — 你手动刷新过的新数据会被保留，不会被仓库里的旧快照覆盖（用备份还原实现）。

## 一次性配置

### 第一步：服务器生成 SSH 密钥对

SSH 登录服务器，执行：

```
ssh-keygen -t ed25519 -N '' -f /root/.ssh/cicd_key
cat /root/.ssh/cicd_key.pub >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
cat /root/.ssh/cicd_key
```

最后一条会输出**私钥**，整段复制下来（以 `-----BEGIN OPENSSH PRIVATE KEY-----` 开头）。这就是要存到 GitHub 的凭证，别泄露。

### 第二步：GitHub 仓库添加三个 Secret

打开 `https://github.com/42Limit/investment/settings/secrets/actions`，点 **New repository secret**，依次添加：

**SERVER_HOST** — 值填服务器公网 IP：`115.191.33.205`

**SERVER_USER** — 值填：`root`

**SERVER_KEY** — 值填第一步复制的整段私钥（含开头结尾的横线）

三个都加好后，CI/CD 就配完了。

### 第三步：验证

本地做任何一次提交并 push：

```
git commit --allow-empty -m "trigger deploy"
git push origin main
```

到仓库的 **Actions** 页，会看到 tests 先跑，跑完自动触发 deploy。deploy 成功的话最后会打印 `部署完成` 和健康检查结果。

## 日常使用

以后改完代码，只需要：

```
git push origin main
```

测试和部署全自动。你不用碰服务器。

## 手动触发

如果代码没变但想重新部署，在 Actions 页选 **deploy** 工作流，点 **Run workflow**。

## 注意事项

**首次部署** — deploy 流水线假设服务器上已有完整项目目录（你现在就是）。全新服务器要先用完整部署包手动部署一次。

**服务器 IP 变了** — 去 GitHub Secrets 改 `SERVER_HOST`。

**私钥泄露** — 服务器上删掉 `authorized_keys` 里对应公钥，GitHub 里换新的 `SERVER_KEY`。

**部署失败** — 到 Actions 页点失败的 deploy，展开"部署并验证"那步看日志。最常见是 Docker 镜像拉取超时或者构建出错。
