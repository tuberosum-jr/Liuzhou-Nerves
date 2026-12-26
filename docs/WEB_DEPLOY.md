# 在网站 / VPS 上运行（Liuzhou Nerves Expansion 开放版）

> 实际部署信息（已与站点方对齐）：
> - 最终访问地址：**https://play.medqaje.org/liuzhou-nerves-expansion/**
> - 浏览器侧路径前缀（`BASE_PATH`）：**`/liuzhou-nerves-expansion/`**
> - 进程监听：**`127.0.0.1:3102`**（`HOST=127.0.0.1`、`PORT=3102`）；外层网关使用 3001，不要把 3001 当作本进程端口
> - 数据目录（`DATA_DIR`）：**`/var/lib/medqaje-game/liuzhou-nerves-expansion`**
> - 主线 Liuzhou Nerves 使用同一套格式，但端口 3101、路径 `/liuzhou-nerves/`、数据目录 `/var/lib/medqaje-game/liuzhou-nerves`，单独运行一个进程

## 架构（符合托管要求）

- **一个 Node 进程服务所有在线玩家**；不为每个玩家启动子进程，也不监听额外端口
- 每个浏览器会话通过 HttpOnly Cookie `ln_sid` 识别；`web-server.js` 在**同一个进程内**为该会话创建独立的 `server.js` 模块实例（独立 state/config/主密码/API Key）
- 每个会话的数据隔离在 `DATA_DIR/sessions/<ln_sid>/`：`save.json`、`config.json`（API Key 由访客自己的主密码加密）、`saves/`
- 仅共享代码/静态资源/只读常量；没有共享的玩家状态
- **移动端提示页**：入口页面请求在创建会话前按 User-Agent 判断；手机/平板 UA 直接返回 HTTP 200 的深灰居中提示页（仅固定文案“对不起，目前该游戏未作移动端适配，请使用 PC 游玩”），不加载 `app.js`、不分配 Cookie、不创建游戏会话、不写 `DATA_DIR`
- 开启“请求桌面网站”的设备：前端内联兜底检测（窄屏 ≤1024px 且触屏）显示同一提示页，不加载 `app.js`、不调用 `/api`；会话延迟到首次 `/api/...` 请求才创建
- 会话空闲后从内存卸载（数据保留）；内存中的会话数有上限（超出回收最久未用会话）；过期目录按 TTL 清理
- **不使用 WebSocket / Socket.IO**：页面、静态资源、`/api/...`、`/healthz` 全部为标准 HTTP
- 无账号系统：清空 Cookie、换浏览器或换设备会失去原会话访问权；玩家各自填写自己的 API Key
- 依赖为零第三方的 Node 内置模块；无需在 VPS 上执行构建/安装依赖（`npm install` 也不需要）

## 启动

```bash
cd /opt/liuzhou-nerves-expansion   # 项目根目录（包含 server.js、public/、web-server.js）
HOST=127.0.0.1 \
PORT=3102 \
BASE_PATH=/liuzhou-nerves-expansion/ \
DATA_DIR=/var/lib/medqaje-game/liuzhou-nerves-expansion \
node web-server.js
```

或 `npm run web`（环境变量默认值与上面一致；部署时仍建议显式写出）。

- `DATA_DIR/sessions/<sid>/` 在首次真正创建会话（第一次 `/api/...` 请求）时才创建；入口页面、静态资源、`/healthz` 和移动端拦截都不会写 `DATA_DIR`
- 外层网关将 `https://play.medqaje.org/liuzhou-nerves-expansion/...` 去掉 `/liuzhou-nerves-expansion` 前缀后转发到 `127.0.0.1:3102` 的根路径；本进程内部页面 `/`、`/api/...`、`/healthz` 等都按根路径提供
- 为便于本地直连测试，`web-server.js` 也兼容未去前缀的请求（访问 `/liuzhou-nerves-expansion/...` 也能工作）
- 健康检查：`GET /healthz`（或经网关的 `/liuzhou-nerves-expansion/healthz`）返回 200 JSON，不创建会话
- 进程收到 `SIGTERM`/`SIGINT` 时优雅退出（存档在每次操作时已落盘）；单实例运行，不要同时启动多个指向同一 `DATA_DIR` 的进程

## 环境变量

| 变量 | 默认值（开放版） | 说明 |
|---|---|---|
| `HOST` | `127.0.0.1` | 监听地址；不要绑定 `0.0.0.0` |
| `PORT` | `3102` | 监听端口（主线为 `3101`）；**不要占用 3000/3001** |
| `BASE_PATH` | `/liuzhou-nerves-expansion/` | 浏览器侧路径前缀，必须与网关前缀一致；前端 API/静态资源/`<base>` 会使用它 |
| `DATA_DIR` | `/var/lib/medqaje-game/liuzhou-nerves-expansion` | 持久化数据根目录；主线为 `/var/lib/medqaje-game/liuzhou-nerves` |
| `LN_MAX_SESSIONS` | `25` | 内存中最多保留的会话模块数（1 GB 内存 VPS 建议 20–30；超出回收最久未用会话，数据仍在磁盘） |
| `LN_SESSION_IDLE_MIN` | `45` | 空闲多少分钟后从内存卸载会话模块（数据保留） |
| `LN_SESSION_TTL_DAYS` | `30` | 多少天未访问的会话目录会被自动清理（可按需调大） |

浏览器侧前缀由 `web-server.js` 通过 `BASE_PATH` 注入 `index.html`（`<base>` 与 `window.__LN_BASE__`），前端 `api()` 会自动请求 `${BASE_PATH}api/...`；静态资源使用相对路径。不需要构建步骤。若以后更改最终路径，只需同时改网关前缀与 `BASE_PATH`。

## 数据目录：初始化、备份、恢复

```
$DATA_DIR/
  sessions/
    <32位十六进制 ln_sid>/
      save.json         # 当前存档
      config.json       # 访客 API Key（各自主密码加密）+ 接口设置
      saves/            # 存档槽位
```

初始化：
```bash
sudo mkdir -p /var/lib/medqaje-game/liuzhou-nerves-expansion
sudo chown -R liuzhou:liuzhou /var/lib/medqaje-game/liuzhou-nerves-expansion
# 启动 web-server.js 即可（会自动创建 sessions/）
```
运行用户需要对 `DATA_DIR` 有读写权限。若 `server.js` 检测到 `LN_DATA_DIR`（会话目录）不可写会直接退出，不会回退到共享的源码目录。

备份（建议停机或低峰执行，保证文件一致）：
```bash
sudo systemctl stop liuzhou-nerves-expansion-web
sudo tar -C /var/lib/medqaje-game -czf /root/liuzhou-nerves-expansion-$(date +%F).tgz liuzhou-nerves-expansion
sudo systemctl start liuzhou-nerves-expansion-web
```
不想停机时至少保证同一会话的文件不并发写；推荐停服/低峰做快照。

恢复：
```bash
sudo systemctl stop liuzhou-nerves-expansion-web
sudo rm -rf /var/lib/medqaje-game/liuzhou-nerves-expansion
sudo tar -C /var/lib/medqaje-game -xzf /root/liuzhou-nerves-expansion-YYYY-MM-DD.tgz
sudo chown -R liuzhou:liuzhou /var/lib/medqaje-game/liuzhou-nerves-expansion
sudo systemctl start liuzhou-nerves-expansion-web
```
访客浏览器需保留原 `ln_sid` Cookie 才能回到原会话；换浏览器/清 Cookie 会得到新会话。

## systemd 示例

`/etc/systemd/system/liuzhou-nerves-expansion-web.service`：

```ini
[Unit]
Description=Liuzhou Nerves Expansion web (liuzhou-nerves-expansion)
After=network.target

[Service]
Type=simple
User=liuzhou
WorkingDirectory=/opt/liuzhou-nerves-expansion
ExecStart=/usr/bin/node /opt/liuzhou-nerves-expansion/web-server.js
Environment=HOST=127.0.0.1
Environment=PORT=3102
Environment=BASE_PATH=/liuzhou-nerves-expansion/
Environment=DATA_DIR=/var/lib/medqaje-game/liuzhou-nerves-expansion
Environment=LN_MAX_SESSIONS=25
Environment=LN_SESSION_IDLE_MIN=45
Environment=LN_SESSION_TTL_DAYS=30
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd -r -s /usr/sbin/nologin liuzhou  # 若还没有该用户
sudo systemctl daemon-reload
sudo systemctl enable --now liuzhou-nerves-expansion-web
sudo systemctl status liuzhou-nerves-expansion-web
journalctl -u liuzhou-nerves-expansion-web -f
```

## 网关 / Cloudflare Tunnel 对接

- 站点最终地址由外层网关/Cloudflare Tunnel 提供，**源站是 HTTP**，本进程只监听 `127.0.0.1:3102`
- 网关需把 `/liuzhou-nerves-expansion` 前缀去掉后转发到本进程根路径（页面 `/`、静态资源、`/api/...`、`/healthz`）
- 网关应传递 `X-Forwarded-Proto: https`（用于 Cookie 的 `Secure` 属性）；Cookie 的 `Path` 会设为 `/liuzhou-nerves-expansion`
- 请确保转发时保留 `Host`/`X-Forwarded-For`（日志/调试用）
- AI 点评、病例生成、稽查等请求可能耗时数十秒，请把网关读超时放宽（例如 120–300 秒）
- 不需要 WebSocket 升级；本游戏没有 WebSocket/Socket.IO 端点
- 单实例即可；不要为多实例共享同一个 `DATA_DIR`（会并发写同一会话文件）

## 安全与运维

- 站点匿名可用：访客各自填写 API Key，各自的存档和 Key 互不可见。限制 `LN_MAX_SESSIONS`，避免公网滥用耗尽 1 GB 内存
- `DATA_DIR` 包含访客 API Key 密文和存档，按敏感数据保护（目录权限、备份加密）
- 无账号找回；提醒玩家不要清理站点 Cookie，换设备前自行保留存档
- 需要确认 Node 版本 ≥ 18（托管机器 Node 24 可直接运行）；零 npm 依赖
- 健康检查：`curl http://127.0.0.1:3102/healthz`
- 关闭服务：`sudo systemctl stop liuzhou-nerves-expansion-web`（发送 SIGTERM，进程会正常退出）

## 本地快速验证

```bash
# 用临时数据目录与独立端口，避免影响本机存档
BASE_PATH=/ DATA_DIR=/tmp/ln-web-test PORT=7840 HOST=127.0.0.1 node web-server.js
# 或保留默认前缀测试：
# 访问 http://127.0.0.1:3102/liuzhou-nerves-expansion/ （web-server 兼容未去前缀）
```

## 与本机版本的关系

本机单用户仍用 `start.bat` / `node server.js`，存档在 `%APPDATA%\LiuzhouNerves`（Linux 桌面为 `~/.config/LiuzhouNerves`），与网站会话完全隔离。`web-server.js` 使用同一套 `server.js` + `public/`，因此本机与网站的功能、版本一致。
