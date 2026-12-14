# 发布到 GitHub 的准备清单

本仓库没有使用 git/gh 命令（本机未安装），以下步骤在装有 Git 的机器或 GitHub Desktop 里完成。

## 1. 首次发布前必须检查

- [ ] `config.json`、`save.json`、`testkey.txt`、`saves/`、`dist/`、`*.log` 不在提交里（`.gitignore` 已忽略）
- [ ] `public/fonts/` 下只有开源 Fandol Fang（`.otf` + `COPYING` + `README`）；**Windows 系统字体 `.ttf` 不要上传**（已按文件名忽略）
- [ ] `public/bg/` 背景图确认是你自制或有授权；否则删除/替换为 CC0 图片
- [ ] `server.js` 里没有残留真实 API Key（搜索 `sk-` 确认只有示例/空值）
- [ ] `public/CHANGELOG.md` 最新版本与实际版本一致
- [ ] 决定是否添加 `LICENSE`（当前未指定协议，README 已注明保留所有权利）

## 2. 初始化仓库并推送

**GitHub Desktop**（推荐给无 git 命令环境的用户）：

1. File → Add local repository → 选择 `liuzhou-nerves` 文件夹
2. 填写仓库名（如 `liuzhou-nerves`），不要勾选“Initialize with README”（已有）
3. 检查 Changes 里**没有** `config.json` / `save.json` / `testkey.txt` / `saves/` / `dist/` / `public/fonts`
4. Commit → Publish repository

**命令行**（已安装 git）：

```bash
cd liuzhou-nerves
git init
git branch -M main
git add .
git status                     # 确认敏感文件未被加入
git commit -m "chore: initial public release V1.4.12 (Ion Pump)"
git remote add origin https://github.com/<你的账号>/liuzhou-nerves.git
git push -u origin main
```

## 3. 生成发布包

在项目根目录（需要 Node.js 18+ 与 PowerShell）：

```powershell
./make-package.ps1        # 完整便携版（含 node 运行时，不含字体）
./make-package-lite.ps1   # 精简版（去掉未使用背景源图）
```

产物在 `dist/LiuzhouNerves-win64-<版本>.zip`（以及 `-lite.zip`）。

> 便携版包含 Node.js 运行时，体积较大；如果不想在仓库 Release 上传二进制，可只发布源码压缩包（GitHub 会自动提供）。

## 4. 创建 GitHub Release

1. 仓库页面 → Releases → Draft a new release
2. Tag：`v1.4.12`（与 `server.js` 中 `APP_VERSION` 对应）
3. Title：`V1.4.12 (Ion Pump)`
4. 描述：从 `public/CHANGELOG.md` 取 V1.4.12 小节粘贴；可加下载说明
5. 上传 `dist/LiuzhouNerves-win64-V1.4.12.zip` 与 `-lite.zip`
6. Publish release

若希望 GitHub 自动构建发布包，可后续添加 Actions（Windows runner 上运行两个 `make-package*.ps1`）；目前仓库未包含 workflow。

## 5. 发布后

- [ ] 在浏览器实测从 Release 下载、解压、`start.bat` 启动、完成一局（含 AI 点评需要配置 Key 或离线提示）
- [ ] 检查仓库首页 README 图片/链接是否可访问
- [ ] 不要为了演示把真实 Key 或存档提交进仓库
