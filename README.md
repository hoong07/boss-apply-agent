# Boss Apply Agent（Phase 1 MVP）

面向 Boss 直聘的**原子化、低耦合、可演进** Chrome 扩展（Manifest V3）求职辅助工具。

> 本仓库为 100% 干净自研实现，严格遵守平台安全合规红线：**绝不包含任何验证码/滑块绕过、登录态伪造或反风控对抗逻辑**。

## 三阶段演进架构

- **Phase 1（当前交付 MVP）**：用户在 Boss 职位页手动完成筛选后，通过右下角悬浮控制栏（Shadow DOM 隔离）执行限速自动投递，复用账号默认招呼语；内置页面 + 本地双重去重、随机节流保护、风控熔断暂停与 Dry-Run 试跑模式。
- **Phase 2（预留扩展点）**：通过 `src/engine/hooks.ts` 的 `PreApplyHook` / `FilterDecision` 扩展点接入自动化规则过滤（关键词/薪资/活跃度/公司黑名单）。
- **Phase 3（预留扩展点）**：通过 `src/shared/messages.ts` 预留的 `AI_EVALUATE_JOB_REQUEST` / `AI_PANEL_OPEN_REQUEST` 通道扩展 AI Agent Side Panel 岗位匹配评估。

## 目录结构

```text
boss-apply-agent/
├── public/
│   ├── manifest.json           # Chrome Manifest V3 清单（最小权限）
│   └── icons/                  # 16×16 / 48×48 / 128×128 真实 PNG 图标
├── scripts/
│   ├── generate-icons.mjs      # 生成精确尺寸 PNG 图标
│   └── build.mjs               # 双入口构建（SW ESM + Content IIFE）与 MV3 产物自检
├── src/
│   ├── shared/                 # 类型定义、安全常量与强类型消息协议
│   ├── adapter/                # Boss DOM 选择器表、SiteAdapter 接口与 BossAdapter 实现
│   ├── engine/                 # 状态机 ApplyEngine、节流器、风控熔断器、Phase 2 Hook
│   ├── storage/                # StorageAdapter、配置边界归一化仓库、已投递去重仓库
│   ├── background/             # 无状态 MV3 Service Worker（图标点击切换面板 + Badge 同步）
│   └── content/                # Shadow DOM 注入入口与 React 悬浮控制栏
├── tests/                      # Vitest 核心单测套件
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## 快速开始（安装与构建）

```bash
# 1. 安装依赖
npm install

# 2. 类型检查（TypeScript strict）
npm run typecheck

# 3. 运行单元测试（Vitest）
npm run test

# 4. 构建可直接加载的 Chrome 扩展产物 dist/
npm run build
```

`npm run build` 会自动执行双入口构建（将 Content Script 打包为自包含 IIFE，避免 MV3 报错 `Cannot use import statement outside a module`），并在构建结束时校验 `dist/manifest.json`、入口文件及 PNG 图标尺寸。

## 在 Chrome 中加载扩展

1. 打开 Chrome 浏览器，地址栏输入 `chrome://extensions/` 并回车。
2. 打开页面右上角的 **「开发者模式」** 开关。
3. 点击左上角 **「加载已解压的扩展程序」**。
4. 选择本项目的 `dist/` 目录（例如 `D:\project\boss-apply-agent\dist`）。
5. 建议在浏览器右上角扩展列表中将 **Boss Apply Agent** 固定（Pin）到工具栏，点击图标即可随时显隐悬浮面板。

## 推荐使用流程

1. 登录 [Boss 直聘](https://www.zhipin.com/web/geek/job) 并手动设置城市、薪资、经验、关键词等筛选条件。
2. **首次使用请先开启「Dry-Run 试跑模式」**：点击「开始 Dry-Run 试跑」，观察页面卡片高亮与实时日志是否准确识别职位（Dry-Run 不会真实点击「立即沟通」，也不会写入去重表）。
3. 确认正常后关闭 Dry-Run，设置单轮上限（默认 `20`，范围 `1~100`）与随机延迟区间（默认 `4~9s`，代码中强制兜底不低于 `2s`），点击 **「开始限速投递」**。
4. 运行期间可随时点击红色 **「急停」** 按钮毫秒级中止；点击「清空去重」需二次确认防止误删。

## 安全与风控提示

- **风控熔断机制**：一旦检测到滑块验证、图形验证码、登录失效、操作频繁、异常访问、今日沟通达上限或连续投递失败超阈值，引擎将立即熔断进入 `paused_risk` 状态，停止后续点击并提示人工接管。
- **节流安全下限**：随机冷却时间在配置层与执行层双重强校验，绝不会低于 `2000ms`；建议保持默认 `4~9s` 或更温和的节奏，单轮控制在小批量（10~30 个）。
- **站点 DOM 维护**：若 Boss 直聘前端页面改版导致卡片或按钮选择器失效，只需在 `src/adapter/selectors.ts` 中增补候选选择器即可，核心状态机与存储层无需改动。
