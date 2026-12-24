<div align="center">

# Boss Apply Agent

**面向 Boss 直聘的原子化、低耦合、可演进 Chrome 扩展（Manifest V3）**

[![Version](https://img.shields.io/badge/release-v0.1.0-0d9488?style=flat-square)](https://github.com/hoong07/boss-apply-agent/releases/latest)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Vitest](https://img.shields.io/badge/tests-35%20passed-16a34a?style=flat-square&logo=vitest&logoColor=white)](https://vitest.dev/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)

<p>
  <a href="https://github.com/hoong07/boss-apply-agent/releases/latest">下载 Release 安装包</a> ·
  <a href="#-使用指南">使用指南</a> ·
  <a href="#-三阶段演进路线">演进路线</a> ·
  <a href="#-安全与风控红线">安全合规</a>
</p>

</div>

---

> **合规声明**：本项目为 **100% 干净自研实现**，严格遵守平台安全合规红线——**绝不包含任何验证码/滑块绕过、登录态伪造或反风控对抗逻辑**。一旦命中风控或异常信号，立即熔断暂停并等待人工接管。

## ✨ 核心特性（Phase 1 MVP）

| 能力 | 说明 |
| --- | --- |
| **Dry-Run 试跑模式** | 先演练再实投：同步橙色高亮左侧职位卡片与右侧「立即沟通」按钮，不真实点击、不写去重库 |
| **限速安全节流** | 每轮上限 `1~100`（默认 `20`），随机冷却默认 `4~9s`，代码层强制下限 **`≥ 2s`** |
| **双重去重防重复** | 自动跳过页面「继续沟通」职位 + 本地 `chrome.storage.local` 持久化去重（支持过期清理与二次确认清空） |
| **详情防错配校验** | 左右标题、公司名与职位标识双重核验，超时/失配即拒绝并清理高亮，杜绝弱网错投 |
| **成功弹窗自动闭环** | 兼容多类可见弹窗容器与自定义固定浮层，识别「已向BOSS发送消息」后仅点击「留在此页」不跳聊天页 |
| **风控熔断保护** | 命中滑块、验证码、登录失效、操作频繁、今日上限或连续失败超阈值时，立即熔断进入 `paused_risk` |
| **Shadow DOM 悬浮栏** | 固定右下角、双向样式隔离，支持展开/折叠为迷你胶囊，点击工具栏扩展图标可快速显隐 |

---

## 📦 安装方式

### 方式一：直接下载 Release 安装包（推荐，免构建）

1. 前往 [**Releases 页面**](https://github.com/hoong07/boss-apply-agent/releases/latest) 下载最新版 **`boss-apply-agent-v0.1.0.zip`**。
2. 将压缩包解压到本地固定目录（例如 `D:\extensions\boss-apply-agent`，**安装后请勿删除或移动该目录**）。
3. 打开 Chrome 浏览器，访问 `chrome://extensions/`。
4. 开启右上角 **「开发者模式」** 开关。
5. 点击左上角 **「加载已解压的扩展程序」**，选择刚刚解压出的目录（里面应直接包含 `manifest.json`）。
6. 在浏览器右上角扩展菜单中将 **Boss Apply Agent** 固定（Pin）到工具栏，方便随时切换面板显隐。

### 方式二：从源码构建

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/hoong07/boss-apply-agent.git
cd boss-apply-agent
npm install

# 2. 类型检查（TypeScript strict）
npm run typecheck

# 3. 运行单元测试（Vitest）
npm run test

# 4. 构建 Chrome 扩展产物 dist/
npm run build
```

构建脚本会自动执行双入口打包（Service Worker ESM + Content Script 自包含 IIFE），并校验 `dist/manifest.json`、入口文件及 `16 / 48 / 128 px` PNG 图标尺寸。构建完成后按上述步骤 3–6 加载 `dist/` 目录即可。

---

## 🚀 使用指南

1. **打开职位页并筛选**：登录 [Boss 直聘](https://www.zhipin.com/web/geek/jobs)，手动筛选好城市、薪资、经验、求职类型与关键词。
2. **先开 Dry-Run 试跑**：打开悬浮面板中的 **「Dry-Run 试跑模式」** 开关，点击 **「开始 Dry-Run 试跑」**，确认左侧卡片与右侧「立即沟通」按钮高亮精准、日志公司/标题无误。
3. **启动限速投递**：关闭 Dry-Run，按需调整参数后点击 **「开始限速投递」**（直接复用你的 Boss 账号默认招呼语）：
   - 单轮上限：默认 `20`（范围 `1~100`）
   - 随机延迟：默认 `4~9s`（硬性下限 `2s`）
4. **随时掌控进度**：
   - 运行中可随时点击红色 **「急停（立即中止）」** 立即停止；
   - 遇到弹窗无法自动关闭或触发风控时，扩展会自动暂停进入「风控熔断」状态，等待人工处理；
   - 点击「清空去重」会触发二次确认，避免误删历史记录。

> **升级提示**：下载新版 Release zip 覆盖原目录后（或重新 `npm run build`），到 `chrome://extensions/` 点击对应扩展卡片的 **刷新（🔄）** 图标，再刷新 Boss 直聘标签页即可生效。

---

## 🗺️ 三阶段演进路线

- [x] **Phase 1（当前 `v0.1.0` MVP）**：手动筛选 → Shadow DOM 悬浮栏限速投递 → 双重去重 → 详情防错配 → 成功弹窗自动闭环 → 风控熔断 → Dry-Run 试跑
- [ ] **Phase 2（筛选规则引擎）**：基于 `src/engine/hooks.ts` 预留的 `PreApplyHook` / `FilterDecision` 接入关键词正/反匹配、公司黑名单、薪资区间、HR 活跃度过滤
- [ ] **Phase 3（AI Agent Side Panel）**：基于 `src/shared/messages.ts` 预留的 `AI_EVALUATE_JOB_REQUEST` / `AI_PANEL_OPEN_REQUEST` 通道接入大模型评估与回复草稿助手

---

## 🏗️ 项目结构

```text
boss-apply-agent/
├── public/
│   ├── manifest.json           # Chrome Manifest V3 清单（最小权限）
│   └── icons/                  # 16×16 / 48×48 / 128×128 PNG 图标
├── scripts/
│   ├── generate-icons.mjs      # 生成精确尺寸 PNG 图标
│   └── build.mjs               # 双入口构建（SW ESM + Content IIFE）与 MV3 校验
├── src/
│   ├── shared/                 # 类型定义、安全常量与强类型消息协议
│   ├── adapter/                # Boss DOM 选择器唯一入口、SiteAdapter 与 BossAdapter
│   ├── engine/                 # ApplyEngine 状态机、节流器、风控熔断器、Phase 2 Hook
│   ├── storage/                # StorageAdapter、配置边界校验仓库、去重记录仓库
│   ├── background/             # 无状态 MV3 Service Worker（切换面板 + Badge 同步）
│   └── content/                # Shadow DOM 注入入口与 React 悬浮控制栏
└── tests/                      # Vitest 单测（35 cases）
```

---

## 🛡️ 安全与风控红线

- **风控即停**：检测到滑块、图形验证、登录失效、操作频繁、异常访问、今日沟通达上限或连续失败超阈值时，立即熔断进入 `paused_risk`。
- **温和节奏**：建议保持默认 `4~9s` 或更长随机间隔，单轮控制在小批量（10~30 个）。
- **选择器隔离**：若 Boss 直聘前端改版导致卡片/按钮未命中，只需在 `src/adapter/selectors.ts` 增补候选选择器，核心状态机与存储层无需改动。
- **反调试提醒**：Boss 直聘页面在部分弹窗状态下开启了 DevTools 检测，排查问题时请优先查看悬浮面板自带的实时诊断日志，勿尝试强开控制台或绕过检测。

---

## 📝 更新日志

### `v0.1.0`（2026-12-24）
- 完成 Phase 1 MVP 全部核心闭环（`d47ae2e`）
- 修复详情失配超时兜底误判（BUG-1）、Dry-Run 同步高亮右侧「立即沟通」按钮（BUG-2）、348px 面板双行头部换行（BUG-3）（`7f4ba56`）
- 修复发送成功弹窗漏识别与同源风控短路漏洞，落地 3 项边界策略与纯本地超时诊断日志（BUG-4）（`0dba6fc`）
- Vitest 单测覆盖增至 4 个测试文件 / **35/35** 通过

---

## 📄 开源协议与免责声明

本项目基于 [**MIT License**](./LICENSE) 开源，仅供个人学习、工程实践与合规求职辅助使用。使用本工具时请遵守目标平台的使用条款，切勿将其改造为绕过验证码、风控或高频滥用工具；因使用本项目产生的任何账号风险或后果由使用者自行承担。
