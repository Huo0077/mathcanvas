# MathCanvas 轻量化与资源占用根治实施计划与进度台账

- **适用版本**：MathCanvas v6.2.0
- **基线提交**：`main @ 707d0095`
- **保护分支**：`backup/pre-perf-v6.2.0`（指向 `707d0095`）
- **基线标签**：`perf-baseline-v6.2.0`
- **离线镜像备份**：`D:\draw\_backups\mathcanvas-pre-perf-707d0095.bundle`（29.51 MB，`git bundle verify` 已通过）
- **基线指标快照**：`D:\draw\_backups\metrics\baseline.json`
- **实施分支**：`perf/lean-modular-runtime`

---

## 一、执行纪律

1. **先备份、再改动**：每个区块（Block 1 ～ Block 6）开始前必须在干净工作树上打回滚标签 `backup/before-block-N`。
2. **每区块强制审查门禁**：每个区块完成后暂停推进，提交改动清单、全量自动化门禁结果、构建产物对比表、零回归专项核查与提交锚点，经人工确认后再进入下一区块。
3. **刻意不动区（防回归红线）**：
   - Rust SQLite 仓储已开启 `WAL` 与 `busy_timeout = 5000`，不改动。
   - `apps/web/src/useDraftPersistence.ts` 的即时持久化逻辑受严格防丢时序与 E2E 用例保护，不引入延迟防抖。
   - Cargo Release 保持默认 `panic = "unwind"`，确保 `startup_diagnostics::install_panic_hook()` 与全部测试行为不变。

---

## 二、Block 0 基线实测数据（2026-12-13）

| 指标项 | 基线实测值 |
|---|---|
| `npm run typecheck` | PASS（0 errors，覆盖全部 6 个 workspace + `e2e` + `scripts`） |
| `npm test`（Vitest） | 577 / 577 文件通过，**6,191 passed**, 0 failed, 1 todo |
| `npm run test:rust`（Cargo） | 17 套件，**327 passed**, 0 failed, 4 ignored |
| 首屏同步入口 JS（`assets/index-*.js`） | **3,617.55 KB**（3,704,370 B；gzip **1,121.98 kB**） |
| `assets/geometry.worker-*.js` | **807.93 KB**（827,321 B，且与主包重复打包） |
| `assets/engineeringExporters-*.js` | **423.64 KB**（433,808 B；gzip 179.75 kB） |
| 首屏同步 CSS（`assets/index-*.css`） | **268.33 KB**（274,768 B；gzip **48.73 kB**） |
| 字体文件（STIX Two Text × 10） | **257.58 KB**（263,760 B，含西里尔/越南文/latin-ext） |
| `assets/pde.worker-*.js` | **2.33 KB**（2,385 B） |
| 前端产物总大小 | **5,379.98 KB**（5,509,099 B） |
| 桌面 Release 二进制（`mathcanvas-desktop.exe`） | **18.11 MB**（18,992,128 B） |
| `index-*.js` 内含符号核查 | `WebGLRenderer`: 38、`ds_action`: 57、`lean4`: 3、`higher-math-ds-live`: 3、`feTurbulence`: 1 |

---

## 三、区块计划与审查台账

| 区块 | 目标内容 | 前置备份标签 | 提交 Hash | 入口 JS（KB） | 入口 CSS（KB） | 状态 |
|---|---|---|---|---:|---:|---|
| **Block 0** | 基线测量、三重备份与独立工作分支建立 | `perf-baseline-v6.2.0` | `faa66c48` | 3,617.55 | 268.33 | 已通过 |
| **Block 1** | 2D 坐标外置与 `GraphicsView` 悬停止血、静态噪点贴图替代 `feTurbulence`、移除常驻无限 GPU 动画与死 CSS、非 CAD 投影剪枝、核心面板 `React.memo` | `backup/before-block-1` | `e9bdc0c3` | 3,617.80 | 270.21 | 已通过（`feTurbulence`=0，闲置无限动画=0） |
| **Block 2** | 剥离首屏评测夹具 `examRunCli`、拆分 `compileInProcess`、STIX 字体子集裁剪（10→4 省 168 KB）、纯计算包声明 `sideEffects: false` | `backup/before-block-2` | `45676b28` | 3,582.11 | 259.27 | 已通过（`examRunCli` 独立拆块，字体省 168 KB） |
| **Block 3** | 6 大非首屏工作区 `React.lazy`（Three.js / 高数 / 金融 / 数电 / CAD / 设置）、非首屏 CSS 随组件拆包、Vite 分包（`index.html` 零提前预加载） | `backup/before-block-3` | `2d22efca` | 2,255.11 | 185.52 | 已通过（`WebGLRenderer`=0，`App.test` 116/116） |
| **Block 4** | 引入 `agentBridge` 彻底隔离 AI 子系统、`AgentWorkspace` / `CopilotDrawer` / `agent.css` 懒加载、四域 AI 引擎按需拆分、`geometry.worker` 空闲自动销毁 | `backup/before-block-4` | `e68eb8b4` | 862.19 | 159.62 | 已通过（首屏 JS 降 76.2%，5 项重符号全清零） |
| **Block 5** | 补齐 WebGL 卸载显存清理与 `forceContextLoss`、截图前同步渲染钩子 + 关闭 `preserveDrawingBuffer`、`pde.worker` 按需启停与 Transferable 零拷贝、动画切后台自动暂停、撤销栈大场景内存保护 | `backup/before-block-5` | `dcd151f9` | 862.19 | 159.62 | 已通过（`preserveDrawingBuffer`=0，PDE/截图单测全绿） |
| **Block 6** | Rust 移除第二套 Tokio 运行时并改代理为首次用 AI 时惰性启动、Cargo `[profile.release]` 瘦身（exe 18.11 MB → 12.99 MB）、全量回归验证 | `backup/before-block-6` | 已完成 | 862.31 | 159.62 | 已通过（580/580 Vitest + 327/327 Rust 全绿） |

---

## 四、最终优化前后全维度量化对照（2026-12-13 实测）

| 维度 | 基线（`707d0095`） | 完成后（`perf/lean-modular-runtime`） | 实测变化 |
|---|---:|---:|---|
| 首屏同步 JS 入口包（`assets/index-*.js`） | **3,617.55 KB**（gzip 1,121.98 kB） | **862.31 KB**（gzip 263.70 kB） | **-76.2%**（gzip **-76.5%**） |
| 首屏同步 CSS（`assets/index-*.css`） | **268.33 KB**（gzip 48.73 kB） | **159.62 KB**（gzip 29.35 kB） | **-40.5%**（gzip **-39.8%**） |
| STIX 字体打包（`.woff2`） | 10 文件 / **257.58 KB** | 4 文件 / **89.26 KB** | **-65.3%**（-168.32 KB） |
| `index.html` 首屏预加载模块 | 单体 3.62 MB 全量加载 | 仅 `index.js` + `vendor-react` + `index.css` | **0 个**非首屏工作区/AI/Three.js 预加载 |
| 首屏入口重符号数（WebGL/AI/Lean/评测/滤镜） | `WebGLRenderer`: 38 / `ds_action`: 57 / `lean4`: 3 / `higher-math-ds-live`: 3 / `feTurbulence`: 1 | **全部 0** | **100% 清除** |
| 桌面 Release 二进制（`mathcanvas-desktop.exe`） | **18.11 MB**（18,992,128 B） | **12.99 MB**（13,621,760 B） | **-28.3%**（-5.12 MB） |
| 闲置时 GPU 无限动画 / 2D 晃鼠标重渲染 | 无限脉冲动画 + 120Hz `App` & `GraphicsView` 全树重渲染 | 0 常驻无限动画 + 非创建态 0 重渲染 | 彻底根治闲置与悬停发热 |
| 不用 AI 时的后台线程与端口 | 主包载入 3.95 MB AI 源码；开机多建 1 套 Tokio 多线程池并监听回环端口；Worker 永不销毁 | 零 AI 代码载入、零多余 Tokio 线程、零开机代理端口；Worker 空闲 180s 自动回收 | 按需唤醒、用完即释放 |
| 自动化测试回归验证 | Vitest 577 文件 / Rust 327 passed | Vitest **580 / 580 文件（6,195 passed）** / Rust **327 passed** / `typecheck` 0 errors | **零回归**（新增 4 项生命周期回归单测） |
