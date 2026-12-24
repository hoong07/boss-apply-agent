<div align="center">

# Boss Apply Agent

**面向 Boss 直聘的原子化、低耦合、可演进 Chrome 扩展（Manifest V3）**

[![Version](https://img.shields.io/badge/release-v0.2.0-0d9488?style=flat-square)](https://github.com/hoong07/boss-apply-agent/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Vitest](https://img.shields.io/badge/tests-66%20passed-16a34a?style=flat-square&logo=vitest&logoColor=white)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)

<p>
  <a href="#-核心特性">核心特性</a> ·
  <a href="#-安装与构建">安装与构建</a> ·
  <a href="#-phase-2-使用指南">使用指南</a> ·
  <a href="#-三阶段演进路线">演进路线</a> ·
  <a href="#-安全与风控红线">安全合规</a>
</p>

</div>

---

> **合规声明**：本项目为 **100% 干净自研实现**，严格遵守平台安全合规红线——**绝不包含任何验证码/滑块绕过、登录态伪造或反风控对抗逻辑**。一旦命中风控或异常信号，立即熔断暂停并等待人工接管。

## ✨ 核心特性

### Phase 1（MVP 基础闭环）
| 能力 | 说明 |
| --- | --- |
| **Dry-Run 试跑模式** | 同步橙色高亮左侧职位卡片与右侧「立即沟通」按钮，不真实点击、不写去重库 |
| **限速安全节流** | 每轮上限 `1~100`（默认 `20`），随机冷却默认 `4~9s`，代码层强制下限 **`≥ 2s`** |
| **双重去重防重复** | 自动跳过页面「继续沟通」职位 + 本地 `chrome.storage.local` 持久化去重（支持过期清理与二次确认清空） |
| **详情防错配校验** | 左右标题、公司名与职位标识双重核验，超时/失配即拒绝并清理高亮，杜绝弱网错投 |
| **成功弹窗自动闭环** | 兼容多类可见弹窗容器与自定义固定浮层，识别「已向BOSS发送消息」后仅点击「留在此页」不跳聊天页 |
| **风控熔断保护** | 命中滑块、验证码、登录失效、操作频繁、今日上限或连续失败超阈值时，立即熔断进入 `paused_risk` |

### Phase 2（自动筛选规则引擎 + Side Panel + 可拖拽悬浮窗）
| 能力 | 说明 |
| --- | --- |
| **两段式过滤管线** | Stage 1 列表卡片初筛（零点击开销）+ Stage 2 详情面板精筛（拦截后强制 `400~800ms` 呼吸间隔） |
| **6 项原子规则** | 公司黑名单、岗位标题正/反关键词、薪资下限双模式（实习日薪 元/天 & 全职月薪 K，跨单位防误杀）、HR 活跃度、JD 正文正/反关键词（`any/all`）、卡片命中轻标记 |
| **字段缺失策略** | 全局默认 `allow`（放行并记提示），每条规则支持独立切换为 `skip` 严格跳过 |
| **规则 JSON 导入导出** | 带 `schemaVersion` 与字段级严格校验，支持一键复制、下载 `.json`、覆盖导入与合并去重导入 |
| **Chrome Side Panel** | 点击工具栏扩展图标直接打开侧边栏：筛选规则、拦截统计、导入导出、AI 助手（Phase 3 预留） |
| **可拖拽悬浮控制栏** | 保留 `348px` 双行头部排版；展开态拖拽头部、折叠态拖拽胶囊（`4px` 点击/拖拽阈值），自动视口钳制并持久化位置，支持 Side Panel 一键复位 |
| **卡片命中轻标记** | 被拦截卡片叠加轻量 `已过滤 · 原因` 角标并微降透明度（绝不 `display: none` 隐藏），通过 `WeakMap` 无痕还原 |

---

## 📦 安装与构建

### 方式一：直接下载 Release 安装包（推荐，免构建）

1. 前往 [**Releases 页面**](https://github.com/hoong07/boss-apply-agent/releases/latest) 下载最新版 **`boss-apply-agent-v0.2.0.zip`**。
2. 解压到本地固定目录（升级时可直接覆盖原目录，然后到 `chrome://extensions/` 点击刷新 🔄）。
3. 打开 `chrome://extensions/`，开启右上角 **「开发者模式」**，点击 **「加载已解压的扩展程序」** 选择解压目录（内含 `manifest.json`）。

### 方式二：从源码构建

```bash
# 1. 安装依赖
npm install

# 2. 类型检查（TypeScript strict）
npm run typecheck

# 3. 运行单元测试（Vitest）
npm run test

# 4. 构建 Chrome 扩展产物 dist/（SW ESM + Content IIFE + Side Panel HTML）
npm run build
```

`npm run build` 会执行三入口打包并自动校验：
- `dist/manifest.json`（MV3、最小权限 `storage / tabs / sidePanel`、无 `default_popup`）
- `dist/background.js`（无状态 ESM，包含 `openPanelOnActionClick`）
- `dist/content.js`（自包含 IIFE，无顶层 `import/export`）
- `dist/sidepanel/index.html`（严格 CSP：零内联 `<script>`、零内联事件处理器）
- `dist/icons/icon-{16,48,128}.png`（精确尺寸校验）

### 在 Chrome 中加载

1. 打开 `chrome://extensions/`，开启右上角 **「开发者模式」**。
2. 点击 **「加载已解压的扩展程序」**，选择本项目的 `dist/` 目录。
3. 在浏览器工具栏固定 **Boss Apply Agent** 图标：点击图标即可打开 **Side Panel 配置中心**。

---

## 🚀 Phase 2 使用指南

1. **打开侧边栏配置规则**：点击浏览器工具栏扩展图标打开 Side Panel → 在 **「筛选规则」** Tab 按需启用 Stage 1 / Stage 2 规则（支持逗号/换行批量粘贴去重，变更实时同步到页面悬浮窗）。
2. **开启自动筛选总开关**：可在 Side Panel 顶部或页面悬浮窗快捷开关切换，关闭时完全退回 Phase 1 透传模式。
3. **自由拖拽与复位悬浮窗**：按住悬浮窗头部或折叠胶囊即可拖拽位置（自动限制在视口内并记住位置）；如果找不到悬浮窗，可在 Side Panel 点击 **「切换页面悬浮栏」** 或 **「重置悬浮窗位置」**。
4. **先试跑再实投**：建议先开启 Dry-Run 试跑，查看 **「拦截统计」** Tab 与卡片上的 `已过滤 · ...` 轻标记，确认命中精准后再关闭 Dry-Run 启动限速投递。
5. **备份与迁移规则**：在 **「导入导出」** Tab 一键复制或下载 `.json` 配置，支持「合并去重导入」与「覆盖导入」。

---

## 🗺️ 三阶段演进路线

- [x] **Phase 1（`v0.1.0` MVP）**：手动筛选 → Shadow DOM 悬浮栏限速投递 → 双重去重 → 详情防错配 → 成功弹窗自动闭环 → 风控熔断 → Dry-Run 试跑
- [x] **Phase 2（`v0.2.0` 当前）**：两段式自动筛选规则引擎（6 项原子规则 + 薪资/活跃度解析 + JSON 导入导出）→ Chrome Side Panel 配置中心 → 可拖拽悬浮窗 → 卡片轻标记
- [ ] **Phase 3（AI Agent Side Panel）**：基于 `AsyncDetailFilterRule` 槽位与 `AI_EVALUATE_JOB_REQUEST` 消息协议接入大模型匹配评估与招呼语草稿助手

---

## 🏗️ 项目结构

```text
boss-apply-agent/
├── public/
│   ├── manifest.json             # Chrome Manifest V3 清单（storage / tabs / sidePanel）
│   └── icons/                    # 16×16 / 48×48 / 128×128 PNG 图标
├── scripts/
│   ├── generate-icons.mjs        # 生成精确尺寸 PNG 图标
│   └── build.mjs                 # 三入口构建（SW ESM + Content IIFE + Side Panel）与 MV3 校验
├── src/
│   ├── shared/                   # 基础类型、筛选 Schema（filterTypes.ts）、安全常量与消息协议
│   ├── adapter/                  # Boss DOM 选择器表、SiteAdapter 与 BossAdapter
│   ├── engine/                   # ApplyEngine、薪资/活跃度解析器、两段式过滤管线、节流与熔断器
│   ├── storage/                  # StorageAdapter、投递/去重/筛选配置/统计/位置仓库与 JSON 导入导出
│   ├── background/               # 无状态 Service Worker（openPanelOnActionClick + Badge + 路由）
│   ├── content/                  # Shadow DOM 注入入口、可拖拽悬浮窗与拖拽位置 Hook
│   └── sidepanel/                # Chrome Side Panel（筛选规则 / 拦截统计 / 导入导出 / AI 占位）
└── tests/                        # Vitest 单元测试套件
```

---

## 🛡️ 安全与风控红线

- **风控即停**：检测到滑块、图形验证、登录失效、操作频繁、异常访问、今日沟通达上限或连续失败超阈值时，立即熔断进入 `paused_risk`。
- **温和节奏**：投递间隔代码层强制 `≥ 2s`（默认 `4~9s`）；Stage 2 精筛拦截后强制插入 `400~800ms` 随机呼吸间隔，支持 `AbortSignal` 急停。
- **不隐藏原卡片**：卡片命中轻标记仅叠加只读角标与降低透明度，通过 `WeakMap` 精准恢复原样式，严禁 `display: none`。
- **过滤不污染去重**：被自动筛选跳过的职位不写 `appliedRepo`、不计失败次数、不触发连续失败熔断。

---

## 📄 开源协议与免责声明

本项目基于 [**MIT License**](./LICENSE) 开源，仅供个人学习、工程实践与合规求职辅助使用。使用本工具时请遵守目标平台的使用条款，切勿将其改造为绕过验证码、风控或高频滥用工具；因使用本项目产生的任何账号风险或后果由使用者自行承担。
