# 在网站 / VPS 上运行（多访客）

适用：**能运行 Node.js 18+ 的 Linux VPS / Node 主机**。当前项目需要本机 Node 后端（`server.js`）与前端静态文件（`public/`）；纯静态托管或 WordPress 无法直接运行。

## 它如何隔离访客

`web-server.js` 是面向公网的多访客入口：

- 每个浏览器会话通过 HttpOnly Cookie `ln_sid`（32 位随机十六进制）识别
- 会话首次访问时，启动独立的 `server.js` 子进程，并把 `LN_DATA_DIR` 指向该会话自己的目录
- 因此每个访客有**独立存档、独立 API Key 配置、独立主密码、独立存档槽**；不会读取站长本机的 `save.json` / `config.json` / `testkey.txt`，也不会与其他访客混用
- 每个访客需要自己填写 API Key（或你自己的 `LN_TESTKEY` 环境变量作为统一的测试 Key，若你确实想提供）
- 会话空闲后自动停止子进程，数据保留在磁盘；带同一 Cookie 再次访问会读回
- **没有账号系统**：清空 Cookie、换浏览器/设备会失去原会话的访问权，无法找回；请提醒玩家
- 同一时间运行的子进程数有上限，超出会回收最久未使用的子进程（数据仍在磁盘，回来时恢复）

## 快速启动

```bash
# 在项目根目录
PORT=8080 HOST=127.0.0.1 LN_WEB_DATA=/var/lib/liuzhou-nerves/sessions node web-server.js
# 或
npm run web
```

- 健康检查：`GET /healthz`（不创建会话）
- 本地测试可用 `http://127.0.0.1:8080`
- 运行 `web-server.js` 后，**无需**再单独启动 `server.js`（它按会话自动拉起子进程）
- 必须从项目根目录运行（脚本按自身目录定位 `server.js`），也可以直接写绝对路径

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8080` | 对外监听端口 |
| `HOST` | `0.0.0.0` | 监听地址；放在 Nginx 后面建议 `127.0.0.1` |
| `LN_WEB_DATA` | `./data/web-sessions` | 会话数据根目录；生产环境建议放在项目目录外的持久化位置并纳入备份 |
| `LN_MAX_SESSIONS` | `25` | 同时运行的子进程上限；每会话约 50–120 MB 内存，按 VPS 内存调整 |
| `LN_SESSION_IDLE_MIN` | `45` | 多少分钟无请求后停止子进程（存档保留） |
| `LN_SESSION_TTL_DAYS` | `30` | 多少天未访问的会话目录会被清理（设为较大值并备份更稳妥） |
| `NODE_BIN` | 当前 node | 启动会话子进程所用的 node 可执行文件 |

如果管理员要提供统一测试密钥，可在启动 `web-server.js` 前设置 `LN_TESTKEY`（值由 `make-testkey.js` 生成）；未设置时每个访客只能填写自己的 API Key。

## 数据与备份

```
$LN_WEB_DATA/
  <ln_sid>/
    save.json         # 当前存档
    config.json       # API Key（以访客主密码加密）与接口设置
    saves/            # 存档槽位
```

- 备份 `$LN_WEB_DATA` 即可备份所有访客的存档（其中 API Key 已用各自主密码加密；仍请限制服务器访问权限）
- 删除某个 `ln_sid` 目录即可清空该访客的全部数据（对应 Cookie 下次访问会得到全新会话）
- `getent passwd liuzhou` 确认运行用户，再 `chown -R liuzhou:liuzhou /var/lib/liuzhou-nerves`

## systemd 示例

`/etc/systemd/system/liuzhou-nerves-web.service`：

```ini
[Unit]
Description=Liuzhou Nerves web (multi-visitor)
After=network.target

[Service]
Type=simple
User=liuzhou
WorkingDirectory=/opt/liuzhou-nerves
ExecStart=/usr/bin/node /opt/liuzhou-nerves/web-server.js
Environment=PORT=8080
Environment=HOST=127.0.0.1
Environment=LN_WEB_DATA=/var/lib/liuzhou-nerves/sessions
Environment=LN_MAX_SESSIONS=25
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now liuzhou-nerves-web
sudo systemctl status liuzhou-nerves-web
journalctl -u liuzhou-nerves-web -f
```

## Nginx + HTTPS 示例

前端 API 使用 `/api/...` 绝对路径，因此**请挂在域名根路径或独立子域名**（例如 `game.example.com`），不要挂在 `/game/` 子路径下，除非自行改写前端。

```nginx
server {
    listen 80;
    server_name game.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name game.example.com;

    ssl_certificate     /etc/letsencrypt/live/game.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/game.example.com/privkey.pem;

    client_max_body_size 2m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
```

要点：
- 必须走 **HTTPS**（Cookie 才会带上 `Secure`，也保护 API Key 传输）；`X-Forwarded-Proto` 必须传给 Node
- `proxy_read_timeout` 建议放宽（AI 点评/病例/稽查请求可能要几十秒）
- 防火墙只开放 80/443，8080 只监听 `127.0.0.1`
- 只运行**一个** `web-server.js` 进程（多实例共享同一 `LN_WEB_DATA` 可能产生并发写同一会话文件的冲突）；需要更强扩展再考虑外部会话存储/数据库
- 建议为 `ln_sid` Cookie 设置固定的 HTTPS 域名；换域名会丢会话

## 安全与运维注意

- 站点是匿名可用的：任何访客都能自助开新会话（用自己的 API Key）。限制并发子进程数，避免公网滥用耗尽内存；如需严格控制，可在 Nginx 加访问控制或邀请码（当前版本未内置账号/邀请码系统）
- 访客 API Key 只存于其会话目录的 `config.json`，由访客自己的主密码加密；站长应把 `$LN_WEB_DATA` 当作敏感数据保护并做好备份
- 无账号找回：Cookie 丢失即失去原会话；告知玩家不要清理站点 Cookie，换设备前用游戏内「存档与读取」/手动导出（当前项目没有云同步）
- 首次访问会创建子进程，可能有 1–2 秒等待属正常
- 服务器需要能访问 GitHub API（自动更新检查）；失败会静默
- 会话子进程输出被管理进程丢弃，只保留最近 stderr 用于启动失败诊断；需要排查时查看 `journalctl`
- 文件权限：`LN_WEB_DATA` 需对运行用户可读写；`server.js` 若检测到 `LN_DATA_DIR` 不可写会直接退出（不会回退到共享的源码目录）

## 与本机版本的关系

本机单用户仍用 `start.bat` / `node server.js`，存档在 `%APPDATA%\LiuzhouNerves`（或 Linux 的 `~/.config/LiuzhouNerves`），与网站会话完全隔离。`web-server.js` 使用同一套 `server.js` + `public/`，所以游戏功能/版本与本机版一致。

## 常见问题

- **页面 502 / “会话服务暂时不可用”**：会话子进程启动失败；看 `journalctl` 中“session server failed to start”的 stderr，确认 node 可用、`LN_WEB_DATA` 可写、项目根目录有 `server.js`
- **Cookie 没保存**：确认 HTTPS、Nginx 未改写 Cookie、浏览器没禁用 Cookie（无 Cookie 会每次都是新存档）
- **内存占用高**：降低 `LN_MAX_SESSIONS`，或缩短 `LN_SESSION_IDLE_MIN`；每个活跃访客一个子进程
- **数据被清理**：调大 `LN_SESSION_TTL_DAYS`，并定期备份 `$LN_WEB_DATA`
