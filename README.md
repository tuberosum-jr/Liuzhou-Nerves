# 柳州模拟器 · Liuzhou Nerves Expansion

一款跑在本机的 **Windows XP 风格多科室门诊模拟游戏（Expansion 实验分支）**：你是门诊医生，接诊患者、看病例、开处方、做检查与量表、安排复诊、进货经营、攒声望，并接受鱼峰区卫健委的随机稽查。

> **分支说明**：这是从 Liuzhou Nerves 本体分出的独立实验分支 **Liuzhou Nerves Expansion**，版本 **V0.0.7-alpha-1427（Rotary Tiller）**。
> - **对应本体：Liuzhou Nerves V1.4.16-alpha-1427（Cryo Pump）**；选择精神科时，病例、药品、量表、评分与稽查完整沿用该本体版本
> - 独立版本线：`V0.0.0` 起；发行 tag 用 `expansion-v...`，**不占用本体的 Latest 标记**，也不跟随本体的高速更新节奏
> - 进入游戏时先选择科室：**精神科**（对应上述本体版本）、**预设其他科室（含全科）**或**自定义科室**；非精神科的基础用药、处置、检查由 LLM 生成（需要 API Key / 测试密钥），首次生成请耐心等待
> - 独立更新日志：[public/EXPANSION_CHANGELOG.md](public/EXPANSION_CHANGELOG.md)（每条注明对应的本体版本）；本体 `CHANGELOG.md` 保持不变

处方点评、病例生成、患者反馈与用药助手由你自己的 OpenAI 兼容大模型 API 驱动（DeepSeek 等）；不配 API 时部分核心功能会被拦截并提示配置。

- 语言：中文（简体）
- 平台：Windows（`start.bat`）；任何装有 Node.js 18+ 的系统可手动运行
- 依赖：零 npm 依赖（仅 Node.js 内置模块 + 浏览器）
- 当前版本：**V0.0.7-alpha-1427（Rotary Tiller）**；对应本体 **V1.4.16-alpha-1427（Cryo Pump）**

> ⚠️ 本游戏为虚构模拟内容，**不构成任何医疗建议**。游戏中的药物剂量、评分、稽查与处罚均为游戏机制，请勿据此用药或处理真实事务。

---

## 玩法概览

- **科室选择**：开局先选科室。精神科沿用本体 V1.4.16-alpha-1427；其他预设科室（全科、心内、消化、神内、内分泌、呼吸、儿科、急诊）与自定义科室由 LLM 生成基础用药/处置/检查；非精神科病例由 LLM 按科室语境生成。本科室用药类目为「本科室基础用药（LLM 生成）」。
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
- **GitHub 仓库**：<https://github.com/tuberosum-jr/Liuzhou-Nerves> ｜ **发布页**：<https://github.com/tuberosum-jr/Liuzhou-Nerves/releases>（游戏内「帮助 → 关于」也可检查更新）

> 🧪 **本项目是 vibe coding（氛围编程）的产物**：代码、文案与病例大量由 AI 生成，再由人工测试、筛选与调整。欢迎 Issue / PR 反馈问题，但请自行评估代码质量与使用风险。

## 快速开始

### 方式一：便携版（Windows，推荐给玩家）

1. 从 GitHub Releases 下载 `LiuzhouNerves-Expansion-win64-<版本>.zip`
2. 解压到任意位置
3. 双击 `start.bat`：启动器会从 7788 起自动寻找空闲端口并打开对应浏览器地址（同时运行本体或已有实例时不会开错）

便携版内含 Node.js 运行时；请保持黑色服务窗口开着，关闭即退出（存档不会丢）。

### 方式二：从源码运行

需要 **Node.js 18+**（未使用任何第三方依赖）：

```bash
node server.js
# 然后打开 http://localhost:7788
```

Windows 也可双击 `start.bat`（会优先使用 `node\node.exe`，否则用 `node` 命令）。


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

## 在网站 / VPS 上运行（多访客）

适用 Ubuntu 24.04 + Node.js 18+ 的 VPS（单实例 1 vCPU / 1 GB 可运行；零 npm 依赖）。**一个 Node 进程服务所有在线玩家**，不为每个玩家启动子进程或监听新端口；每个浏览器会话通过 HttpOnly Cookie `ln_sid` 识别，在本进程内有独立的存档、设置、主密码和**自己的 API Key**（不会读取站长本机的 config/save）。无账号系统：清空 Cookie 或换设备会失去原会话访问权。

- 最终访问地址：**https://play.medqaje.org/liuzhou-nerves-expansion/**（`BASE_PATH=/liuzhou-nerves-expansion/`）
- 服务端监听：`HOST=127.0.0.1`、`PORT=3102`（外层网关使用 3001，不要占用）
- 数据目录：`DATA_DIR=/var/lib/medqaje-game/liuzhou-nerves-expansion`

```bash
HOST=127.0.0.1 PORT=3102 BASE_PATH=/liuzhou-nerves-expansion/ DATA_DIR=/var/lib/medqaje-game/liuzhou-nerves-expansion node web-server.js
# 或 npm run web
```

详细部署（架构、网关前缀/Cloudflare、systemd、数据目录初始化/备份/恢复、会话上限与安全）见 [docs/WEB_DEPLOY.md](docs/WEB_DEPLOY.md)。

## 管理测试密钥（可选）

给受邀测试者使用。测试密钥是「本机混淆 + 完整性校验」，**不是机密性加密**：

```bash
node make-testkey.js sk-xxxxx --prefix "DD2026-"        # 输出 DD2026-#密文.HMAC
node make-testkey.js sk-xxxxx --prefix "DD2026-" --write  # 同时写入 testkey.txt
```

格式：`<前缀>#<base64url(密文)>.<base64url(HMAC 前 8 字节)>`。生成 `testkey.txt` 后重启服务，向导的测试者选项即可使用。测试密钥同样需要设置主密码后加密保存。

## 联系与申请测试密钥

- 邮箱：**huangjr26@outlook.com**、**tuberosum@foxmail.com**
- 申请测试密钥或有反馈意见可发邮件至上述邮箱；**不常查看邮箱，建议两个邮箱都发一遍**。
- 申请测试密钥请提供：常用通信方式，以及个人基本信息（称呼、所在地区/学校或单位、申请用途等）。

## 项目结构

```
liuzhou-nerves/
├─ server.js              # 后端入口（状态、药品库、病例、评分、稽查等路由与逻辑）
├─ lib/                   # 解耦模块：drugs(药品目录)/cases(病例模板)/defaults(默认状态)/billing(计费)/audit(稽查)/llm(客户端)/key-vault/testkey/jsonfile/util/revisit
├─ lib/departments.js     # Expansion：科室预设/自定义与 LLM 起步配置提示词
├─ start.bat / start.ps1  # Windows 启动脚本
├─ reset.bat              # 清理存档（调用 /api/reset 或删除存档文件）
├─ make-testkey.js/.bat   # 生成测试密钥
├─ make-package.ps1       # 打包完整便携版（含 Node 运行时）
├─ web-server.js          # 网站/VPS 多访客入口（每访客独立会话与 API Key）
├─ docs/WEB_DEPLOY.md     # 网站部署说明（systemd / Nginx / HTTPS / 多访客限制）
├─ public/
│  ├─ index.html          # 主界面（XP 风格）
│  ├─ app.js              # 前端逻辑（窗口、处方、模板、菜单、向导）
│  ├─ style.css           # XP 主题与公文排版
│  ├─ CHANGELOG.md        # 本体更新日志（从 V1.3.22 起，保持不变）
│  ├─ EXPANSION_CHANGELOG.md # Expansion 独立更新日志（注明对应本体版本）
│  ├─ fonts/              # Fandol Fang 开源仿宋（含 COPYING/README）；系统字体 .ttf 不提交
│  └─ bg/                 # 背景图（发布前请确认版权）
└─ package.json
```

## 开发与打包

- 后端零依赖，入口 `server.js`；前端直接由 `public/` 静态文件提供。
- 打包脚本会自动寻找 Node（本地 `node\node.exe` 或 PATH 中的 `node`）；输出到 `dist/`。
- `make-package.ps1` 生成便携发行版（含 Node 运行时与 Fandol Fang 字体）。
- 发布包内含开源仿宋字体 **Fandol Fang**（GPLv3 + 字体例外，见 `public/fonts/COPYING` 与 `README`）；黑体/华文中宋使用系统自带字体。**Windows 系统字体 .ttf 不随仓库/发布包分发**。背景图保留，发布前请确认你有权分发。
- 版本号位于 `server.js` 的 `APP_VERSION` / `VER_NAME`，打包压缩包名会自动带版本号。

```powershell
# 打包（PowerShell）
./make-package.ps1
```

## 更新日志

详见 [public/EXPANSION_CHANGELOG.md](public/EXPANSION_CHANGELOG.md)（Expansion 独立更新日志，注明每组版本对应的本体版本）。本体沿用 [public/CHANGELOG.md](public/CHANGELOG.md)。

## 已知限制

- 主要面向 Windows 便携游玩；Linux/macOS 需自行安装 Node.js 后运行 `node server.js`。
- AI 输出可能出错；点评、患者反馈与稽查报告均为游戏设定，不应用于现实医疗判断。
- 没有内置「放弃存档」以外的账号/云同步；存档只在本地。
- **Expansion V0.0.7-alpha-1427 实验性**：非精神科（预设含全科、自定义科室）为「LLM 生成基础配置 + AI 病例」的基础模式；评分/点评提示词已做科室语境替换，但可能残留精神科措辞或不够贴合专科。用药助手、量表生成、引进检查/处置等辅助功能仍偏精神科语境。
- 非精神科需要可用的 LLM API（API Key/测试密钥）+ 网络；生成失败时会提示重试或改选精神科。精神科模式离线也可正常游玩。
- 旧存档（本体进度）首次进入也会先选科室：选精神科可继续原进度；选其他科室会确认后重新开档（API 配置保留）。
- 仿宋使用内置 Fandol Fang；黑体与公文标题依赖系统字体，个别系统上会显示为微软雅黑/宋体。

## 图片素材声明（侵删致歉）

本项目的背景图片（`public/bg/`）整理自互联网或动画作品截图，仅用于个人学习与非商业演示，**版权归原作者及权利方所有**。本项目无意侵犯任何人的权益；如您是图片的权利人并认为使用不当，请通过本仓库的 Issue 与我们联系，我们会在核实后第一时间删除或替换相关图片，并对此深表歉意。

字体方面：仿宋使用开源字体 **Fandol Fang**（GPLv3 + 字体例外，随仓库附带许可证）；本项目不分发 Windows 系统字体。若背景图片无法确认授权，发布前请替换为自制或 CC0 素材。

## 许可

目前**未指定开源许可证**（All rights reserved）。如果你希望以 MIT、CC BY-NC-SA 或其他协议发布，请在仓库中添加 `LICENSE` 后使用。

如使用或转发，请保留本仓库署名与免责声明；游戏中的患者、机构与事件均为虚构。

## 致谢

- 界面与字体排版参考 Windows XP / 中文公文格式；仿宋字体使用 Fandol Fang（GPLv3 + 字体例外，Fandol team）；
- LLM 能力由任意 OpenAI 兼容服务提供（默认示例为 DeepSeek）。
