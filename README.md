# 柳州模拟器 · Liuzhou Nerves

一款跑在本机的 **Windows XP 风格精神科门诊模拟游戏**：你是门诊医生，接诊患者、看病例、开处方、做检查与量表、安排复诊、进货经营、攒声望，并接受鱼峰区卫健委的随机稽查。

处方点评、病例生成、患者反馈与用药助手由你自己的 OpenAI 兼容大模型 API 驱动（DeepSeek 等）；不配 API 时部分核心功能会被拦截并提示配置。

- 语言：中文（简体）
- 平台：Windows（`start.bat`）；任何装有 Node.js 18+ 的系统可手动运行
- 依赖：零 npm 依赖（仅 Node.js 内置模块 + 浏览器）
- 当前版本：**V1.4.12（Ion Pump）**

> ⚠️ 本游戏为虚构模拟内容，**不构成任何医疗建议**。游戏中的药物剂量、评分、稽查与处罚均为游戏机制，请勿据此用药或处理真实事务。

---

## 玩法概览

- **接诊**：每天刷出患者，病例包含主诉、现病史、既往史、查体、经济情况、诊断与风险；复杂病例占比随声望提高。
- **开方**：可选择最多 4 种药（剂量、频次、疗程、盒数），处置项目（CBT、心理教育、rTMS 等）可自由添加；中成药按说明书每次量与频次计算盒数；处方行显示「≈X 天」可用天数。
- **点评与患者反馈**：AI 从疗效 / 经济 / 合理性评分，并给患者一句带五色情绪（绿蓝黄橙红）的反馈；患者可能因副作用、无效、难沟通、价格而叠加不满，甚至向卫健委投诉。
- **费用与医保**：药品、检查、处置、量表都有 **甲/乙/丙** 医保分类（报销系数 1.0 / 0.6 / 0）；按患者医保比例（职工 70%、居民 50%、学生 60%、自费 0）折算。
- **DRG/DIP 双轨**：轨道一控制总金额（超额计入稽查重点）；轨道二把医保报销上限设为「总金额 × 患者报销比例」，超出部分由机构承担。
- **复诊**：到期复诊会回到门诊（只处理当天到期的），默认预填上次方案；可能出现好转、副作用、无效或未到。
- **稽查**：随机 5–20 天一次（投诉会提前），报告为红头文书，含具体病例、评析与整改要求；可写申诉材料进行复核（7 天内，可从轻/部分/全额退还）。
- **经营**：采购价格随数量平滑下降；现金、库存与收入在 HUD 展示。
- **处方模板**：可手动保存；同一方案出现第 3 次自动存为模板；套用会同时预填药品与处置。
- **彩蛋**：广西本地背景病例、特殊病例与一些不太严肃的「神药」，欢迎自行探索。

## 快速开始

### 方式一：便携版（Windows，推荐给玩家）

1. 从 GitHub Releases 下载 `LiuzhouNerves-win64-<版本>.zip`（或 `-lite.zip`）
2. 解压到任意位置
3. 双击 `start.bat`，浏览器打开 <http://localhost:7788>

便携版内含 Node.js 运行时；请保持黑色服务窗口开着，关闭即退出（存档不会丢）。

### 方式二：从源码运行

需要 **Node.js 18+**（未使用任何第三方依赖）：

```bash
node server.js
# 然后打开 http://localhost:7788
```

Windows 也可双击 `start.bat`（会优先使用 `node\node.exe`，否则用 `node` 命令）。

## 批处理脚本（.bat）用法

仓库里有 4 个批处理脚本，作用各不相同：

### `start.bat` — 启动游戏

**源码版（仓库里的这个）**
1. 双击运行；脚本会先找 `node\node.exe`，没有则用系统 PATH 里的 `node`
2. 若提示找不到 Node.js，请安装 Node.js 18+ 或改用 Release 的便携版（便携版自带 `node\node.exe`）
3. 启动后当前窗口就是服务器日志窗口：不要关；看到 `Server stopped.` 说明服务已停
4. 随后浏览器手动打开 <http://localhost:7788>（源码版会先尝试打开浏览器）
5. 关掉窗口 = 停止游戏；存档在 `%APPDATA%\LiuzhouNerves`，不会丢

**便携版包内的 `start.bat`（和源码版不完全一样）**
1. 优先用包内 `node\node.exe`，零安装即可运行
2. 若 7788 端口已有游戏在运行，只会打开浏览器并提示「already running」，不会重复启动
3. 否则以最小化方式启动一个服务器窗口，等 2 秒后打开浏览器；启动脚本本身随即退出
4. 那个最小化的「Liuzhou Nerves Server」窗口要保持开启，关闭即退出游戏

**`start.ps1`**：PowerShell 等价启动器；如果双击被策略拦截，可在该目录执行
`powershell -ExecutionPolicy Bypass -File .\start.ps1`

### `reset.bat` — 清空存档（不可撤销）

- **游戏正在运行时**：调用 `POST /api/reset {"full":true}`，清空进度并删除 API Key（包括加密保存的 Key），然后刷新网页即可重新开始
- **游戏未运行时**：直接删除 `%APPDATA%\LiuzhouNerves` 里的 `save.json / config.json / saves/`，以及游戏目录里的 `save.json / config.json`；再双击 `start.bat` 即新档
- 作用范围：进度、药房、量表、槽位、API Key（等于游戏内「完整重置」）；不会删除游戏文件
- 也可以只删 `save.json` 达到「保留 API Key 只重开进度」；不想保留 Key 就删 `config.json`

### `make-testkey.bat` — 生成测试密钥（管理员用）

1. 需要本机有 Node.js（源码版用 PATH 中的 `node`；便携版优先 `node\node.exe`）
2. 双击后按提示操作：输入 API Key、前缀（默认 `LNTEST-`），脚本会调用 `make-testkey.js`
3. 也可直接传参（在命令行里）：

```bat
make-testkey.bat sk-xxxxx --prefix "JR2026-"
make-testkey.bat sk-xxxxx --prefix "JR2026-" --write
```

4. 输出形如 `JR2026-#<密文>.<HMAC8>`；加 `--write` 会同时在当前目录写入 `testkey.txt`
5. `testkey.txt` 生成后需**重启服务**，测试者向导里的「调用测试 API Key」才会出现/可用
6. 测试密钥只是本机混淆 + 完整性校验，**不是加密**；拿到 `testkey.txt` 的人可在本机使用这份测试 Key，请勿公开或提交到仓库

### 一览

| 脚本 | 用途 | 谁用 |
|---|---|---|
| `start.bat` | 启动游戏服务器并打开浏览器 | 玩家 / 开发者 |
| `reset.bat` | 完全重置进度与 API Key（或删存档文件） | 玩家想重开时 |
| `make-testkey.bat` | 生成给受邀测试者的测试密钥 | 管理员 |
| `start.ps1` | PowerShell 版启动脚本 | 被 cmd 策略拦截时 |

## 配置 AI

AI 功能通过 **OpenAI 兼容接口** 调用，默认地址 `https://api.deepseek.com/v1`、模型 `deepseek-chat`。

1. 首次启动会弹出欢迎向导：可选择测试者（若有管理员发放的测试密钥）、访客（填自己的 Key）或离线进入。
2. 之后可在「设置」里修改接口地址、API Key 与模型。
3. 保存 API Key 时需要设置一个 **主密码**：Key 会以 **AES-256-GCM + scrypt** 加密保存在本机 `config.json`，不再明文存储；下次启动需输入主密码解锁。
4. 主密码只保存在内存中，**忘记主密码只能重新填写 API Key**。

**离线模式**下，「开方点评 / 患者评价」「用药助手」不再使用预设文案，而是弹出离线提醒并提供「去配置 API」入口；离线仍可查看病例、做检查与量表等。

默认配置：

| 项目 | 说明 |
|---|---|
| 接口地址 | 任意 OpenAI 兼容 `/v1/chat/completions` 地址 |
| 默认示例 | `https://api.deepseek.com/v1` + `deepseek-chat` |
| API Key | 仅保存在本机，加密存储；请求经本机服务转发 |

## 数据与隐私

- 存档与配置优先保存在 `%APPDATA%\LiuzhouNerves`（`save.json`、`config.json`、`saves/`）；若该目录不可写，会回退到游戏目录。
- API Key 在主密码设置后**不再明文保存**；界面只显示掩码 `sk-…xxxx`。
- 游戏不收集遥测；只有你配置 API 后，AI 请求才会发送到你自己填写的接口服务。
- 请勿把 `config.json`、`save.json`、`testkey.txt`、`saves/` 提交到 Git（已在 `.gitignore` 中忽略）。

## 管理测试密钥（可选）

给受邀测试者使用。测试密钥是「本机混淆 + 完整性校验」，**不是机密性加密**：

```bash
node make-testkey.js sk-xxxxx --prefix "JR2026-"        # 输出 JR2026-#密文.HMAC
node make-testkey.js sk-xxxxx --prefix "JR2026-" --write  # 同时写入 testkey.txt
```

格式：`<前缀>#<base64url(密文)>.<base64url(HMAC 前 8 字节)>`。生成 `testkey.txt` 后重启服务，向导的测试者选项即可使用。测试密钥同样需要设置主密码后加密保存。

## 项目结构

```
liuzhou-nerves/
├─ server.js              # 后端（Node 内置 http/fs/crypto；状态、药品库、病例、评分、稽查全部逻辑）
├─ start.bat / start.ps1  # Windows 启动脚本
├─ reset.bat              # 清理存档（调用 /api/reset 或删除存档文件）
├─ make-testkey.js/.bat   # 生成测试密钥
├─ make-package.ps1       # 打包完整便携版（含 Node 运行时）
├─ make-package-lite.ps1  # 打包精简版
├─ public/
│  ├─ index.html          # 主界面（XP 风格）
│  ├─ app.js              # 前端逻辑（窗口、处方、模板、菜单、向导）
│  ├─ style.css           # XP 主题与公文排版
│  ├─ CHANGELOG.md        # 更新日志（从 V1.3.22 起）
│  ├─ fonts/              # Fandol Fang 开源仿宋（含 COPYING/README）；系统字体 .ttf 不提交
│  └─ bg/                 # 背景图（发布前请确认版权）
└─ package.json
```

## 开发与打包

- 后端零依赖，入口 `server.js`；前端直接由 `public/` 静态文件提供。
- 打包脚本会自动寻找 Node（本地 `node\node.exe` 或 PATH 中的 `node`）；输出到 `dist/`。
- `make-package.ps1` 生成完整版；`make-package-lite.ps1` 生成精简版（去掉未使用的背景源图）。
- 发布包内含开源仿宋字体 **Fandol Fang**（GPLv3 + 字体例外，见 `public/fonts/COPYING` 与 `README`）；黑体/华文中宋使用系统自带字体。**Windows 系统字体 .ttf 不随仓库/发布包分发**。背景图保留，发布前请确认你有权分发。
- 版本号位于 `server.js` 的 `APP_VERSION` / `VER_NAME`，打包压缩包名会自动带版本号。

```powershell
# 打包（PowerShell）
./make-package.ps1
./make-package-lite.ps1
```

## 更新日志

详见 [public/CHANGELOG.md](public/CHANGELOG.md)。版本按 `Vx.y.z（代号）· 时间` 记录；从 V1.4.9a 起有精确时间。

## 已知限制

- 主要面向 Windows 便携游玩；Linux/macOS 需自行安装 Node.js 后运行 `node server.js`。
- AI 输出可能出错；点评、患者反馈与稽查报告均为游戏设定，不应用于现实医疗判断。
- 没有内置「放弃存档」以外的账号/云同步；存档只在本地。
- 仿宋使用内置 Fandol Fang；黑体与公文标题依赖系统字体，个别系统上会显示为微软雅黑/宋体。

## 许可

目前**未指定开源许可证**（All rights reserved）。如果你希望以 MIT、CC BY-NC-SA 或其他协议发布，请在仓库中添加 `LICENSE` 后使用。

如使用或转发，请保留本仓库署名与免责声明；游戏中的患者、机构与事件均为虚构。

## 致谢

- 界面与字体排版参考 Windows XP / 中文公文格式；仿宋字体使用 Fandol Fang（GPLv3 + 字体例外，Fandol team）；
- LLM 能力由任意 OpenAI 兼容服务提供（默认示例为 DeepSeek）。
