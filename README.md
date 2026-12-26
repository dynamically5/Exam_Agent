# 考研刷题 Agent

基于 React、TypeScript、Vite、IndexedDB 和 Cloudflare Worker 的本地学习工具。

## 当前运行方式

- 前端在 Windows 电脑浏览器中运行，数据保存在浏览器 IndexedDB。
- AI 聊天、手写图片 OCR、笔记结构化整理等网络功能通过 Worker 调用 DeepSeek。
- 本项目不依赖 Supabase、R2 或云端数据库。

## 环境要求

- Windows 10/11
- Node.js（建议使用当前 LTS 版本）
- npm

## 首次安装

### 1. 安装前端依赖

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
```

编辑 `frontend/.env.local`，填写 Worker 地址和访问令牌。

### 2. 配置并启动 Worker

```powershell
cd ..\worker
npm install
Copy-Item .dev.vars.example .dev.vars
```

编辑 `worker/.dev.vars`，填写 DeepSeek API Key，并设置 `APP_ACCESS_TOKEN`。该令牌必须与 `frontend/.env.local` 中的 `VITE_APP_ACCESS_TOKEN` 完全一致。

在 `frontend/.env.local` 中将 `VITE_WORKER_URL` 设置为 `http://localhost:8787`。

启动 Worker：

```powershell
npm run dev
```

### 3. 启动前端

另开一个 PowerShell 窗口：

```powershell
cd frontend
npm run dev
```

按终端显示的地址打开网页，通常为 `http://localhost:5173`。

## 常用命令

在 `frontend` 目录执行：

```powershell
npm run dev      # 开发运行
npm run build    # TypeScript 检查并构建
npm run preview  # 预览构建结果
npm run lint     # 代码检查
```

在 `worker` 目录执行：

```powershell
npm run dev      # 本地启动 Worker
npm run deploy   # 部署到 Cloudflare Workers（需要先配置 Cloudflare）
```

## 数据与安全提醒

- 笔记、知识点、章节、错题、聊天记录等保存在当前浏览器的 IndexedDB 中。清理浏览器站点数据可能导致本地数据丢失，请定期导出备份。
- `frontend/.env.local`、`worker/.dev.vars` 是本机私密配置，不要上传或分享。仓库只保留 `.example` 模板。
- `VITE_APP_ACCESS_TOKEN` 会被前端构建工具写入浏览器代码，因此它不能视为真正的服务端秘密；不要把这个个人工具公开部署给不可信用户。DeepSeek API Key 只放在 Worker 的服务端变量中。
- 本地 Worker 不需要开通 Cloudflare R2。
