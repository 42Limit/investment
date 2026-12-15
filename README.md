# 宏观研究台

一个本地优先的投资研究工作台：宏观周期定位、指数对标、永久投资组合回测、持仓看板。

现在同时提供两种运行形态：原来的单机版，以及可上服务器的微服务版。两者共用同一套计算内核，互不干扰。

## 运行方式

### 单机版（最快）

双击项目根目录的 `start_backtest_ui.bat`，浏览器打开 `http://127.0.0.1:8765/backtest`。

另两个页面：`http://127.0.0.1:8765/` 是研究台，`/portfolio` 是持仓看板。

### 微服务版（本地开发，无需 Docker）

进入 `server/` 目录，双击 `start_local.bat`，或在终端执行：

```
cd server
bash run_local.sh
```

网关地址是 `http://127.0.0.1:8000`，三个页面路径与单机版相同。

### 微服务版（服务器部署）

先复制配置模板：

```
cd server
cp .env.example .env
```

**必须修改** `.env` 中的 `SECRET_KEY`、`API_KEY`、`POSTGRES_PASSWORD`。这三个还是占位符时网关会拒绝启动。

然后启动全部六个服务：

```
docker compose up -d --build
```

打开 `http://服务器IP:8000/`。数据库和 Redis 的数据分别存在 Docker 卷 `pgdata` 和 `redisdata` 中。

## 自动化测试

一条命令跑全部四套测试：

```
cd server
python run_all_tests.py
```

四套分别是：内核算法自检 41 项、微服务单元测试 21 项、Playwright 接口测试 10 项、Playwright UI 测试 11 项。接口和 UI 测试会自动拉起三个 uvicorn 服务，跑完自动清理，不需要手动启动后台进程。

CI 已接入 GitHub Actions：push 到 `main` 或提 PR 时自动跑同一套测试。

配置好 SSH 密钥后，测试通过会自动部署到服务器，详见 `CICD.md`。

## 目录结构

根目录的 `webui_server.py` 是单机版服务，`permanent_portfolio.py`、`macro_data.py`、`index_data.py`、`long_history.py` 是四套计算内核，三个 HTML 加 JS/CSS 是前端。

`server/` 是微服务版：`gateway` 统一入口与鉴权，`data_service` 取数与缓存，`compute_service` 回测任务，`worker` 是 Celery 后台进程，`shared` 放配置、缓存、数据库和内核加载器，`e2e` 是 Playwright 测试。

`.pp_cache/` 故意纳入版本管理：里面有离线回测需要的行情快照，CI 测试必须用到。

## 前端（React）

三个页面已全部合并为同一个 **React 18 + Vite** 应用（源码在 `web/`），顶栏导航统一切换：

- 研究台（`/`）：概览、指标库、周期定位、研究信号、周期配置、宏观—资产、指数对标、数据字典
- 组合回测（`/backtest` 或导航项「组合回测」）
- 持仓工作台（`/portfolio` 或导航项「持仓」）：总览、投资课堂、持仓明细、资产配置、记录与流水、数据与设置

开发与构建：

- `cd web && npm install && npm run dev`（`/api` 代理到 `127.0.0.1:8000`）
- `cd web && npm run build`，产物内联成单文件 `web/dist/index.html`，网关 `/`、`/backtest`、`/portfolio` 优先托管它
- `web/dist/index.html` 需要提交进仓库，Dockerfile 直接拷贝，镜像构建不需要 Node
- 旧静态页（`macro_ui.html`、`backtest_ui.html`、`index.html` 等）保留作兜底，不再被正常路径引用

## 数据源与口径

宏观数据来自 FRED（圣路易斯联储），A 股 ETF 与场外基金经 akshare，场内 ETF 也可用新浪源。纳斯达克综合指数从 1971 年起可用，走 FRED 的 `NASDAQCOM` 序列。

论文口径的永久投资组合数据来自 Shiller、LBMA、Kenneth French，是月频总回报，末端 2023-08；与实时行情口径不可直接比较。

数据末端若早于请求结束日，报告会给出醒目警告，不会静默少算一段行情。

## 免责声明

以上内容基于公开数据和量化分析，仅供参考，不构成投资建议。市场有风险，投资需谨慎。过往表现不预示未来收益。
