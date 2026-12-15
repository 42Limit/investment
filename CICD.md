# 自动部署（CI/CD）

配好之后，本地 `git push` 就会依次触发：

1. **tests 流水线**跑 84 项测试
2. 全过则 **deploy 流水线**自动打包、传到服务器、重建容器、健康检查

不用再手动传包、解压、启动。测试挂了不会部署，坏代码上不了服务器。

服务器**不需要访问 GitHub**：Actions 在境外 checkout 打包，用 SSH 连到服务器送过去，绕开国内访问 GitHub 不稳的问题。

## 你需要做的（一次性，约 2 分钟）

### 在 GitHub 网页加三个 Secret

打开这个地址（先登录 GitHub）：

```
https://github.com/42Limit/investment/settings/secrets/actions
```

点右上角的 **New repository secret**，依次添加三个：

**第一个**
Name 填 `SERVER_HOST`
Secret 填 `115.191.33.205`

**第二个**
Name 填 `SERVER_USER`
Secret 填 `root`

**第三个**
Name 填 `SERVER_PASSWORD`
Secret 填你登录服务器用的那个 root 密码（就是你 scp 时输入的那个）

三个都点 Add secret 保存。

### 触发一次

本地执行：

```
git push origin main
```

然后打开 `https://github.com/42Limit/investment/actions`，会看到 tests 先跑，跑完自动接 deploy。deploy 成功时最后会打印 `部署完成`。

## 以后日常使用

改完代码只需：

```
git push origin main
```

测试和部署全自动，不用再碰服务器。

## 部署时的数据保护

每次部署只覆盖代码，下面两样会保留：

**`server/.env`** — 服务器上的密钥不会被仓库模板覆盖。

**`.pp_cache`** — 从 FRED 刷新过的新行情不会被包里的旧快照覆盖。

另外 data-service 现在**启动时会后台自动刷新宏观数据**（并发拉全部 23 个指标），所以每次重新部署后数据会自动更新到最新，不用再手动调刷新接口。

## 手动触发

代码没变但想重新部署：Actions 页选 **deploy** → **Run workflow**。

## 出问题看哪里

Actions 页点失败的 deploy → 展开"部署并验证"那步看日志。常见两类：

**SSH 认证失败** — 三个 Secret 填错了，重点核对 SERVER_PASSWORD。

**健康检查失败** — 服务器 Docker 或镜像源问题，SSH 上服务器执行 `cd ~/investment/server && docker compose logs -f`。

## 安全提醒

服务器密码存在 GitHub Secret 里（加密存储，不会显示在日志）。对个人项目够用。如果以后仓库改成 public，建议改用 SSH 密钥方案。
