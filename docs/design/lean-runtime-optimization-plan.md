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

---

## 五、第二阶段：核心巨型文件模块化重构与防“屎山”守卫（R0–R5，2026-12-13 完成）

### 重构执行台账

| 阶段 | 重构目标与产出 | 前置备份标签 | 提交 Hash | 核心变化 |
|---|---|---|---|---|
| **R0** | 清零全仓 12 个文件遗留的 18 条 ESLint `no-unused-vars` 警告 | `backup/before-refactor-r0` | `ce17042a` | `npm run lint` 0 errors / **0 warnings** |
| **R1** | 拆分 `FinanceRightInspector.tsx`（2,344 行）为 `inspectors/` 下 7 个子模块，同时消除“切换图表却同步重算 10 套金融模型”的性能浪费 | `backup/before-refactor-r1` | `2730d917` | 2,344 行 → **282 行**（**-88.0%**） |
| **R2** | 从 `CalculusWorkbench.tsx`（3,178 行）抽离 `CalculusExtrema1DPanels.tsx`、`CalculusPhase2Panels.tsx`、`calculusFormatters.ts` | `backup/before-refactor-r2` | `8c821805` / `6241b96c` | 3,178 行 → **2,243 行**（**-29.4%**，3 个子模块独立可维护） |
| **R3** | 彻底拆解全仓最大单文件 `dsActionTools.ts`（7,365 行，单函数 4,604 行）为 `dsAction/` 下 14 个无环职责模块（Schema / 方程解析 / 提示词物化 / 脚手架 / 实体解析 / 7 组动作处理器 / 会话上下文） | `backup/before-refactor-r3` | `1a39609a` | 7,365 行 → **675 行**（**-90.8%**），并修复 `geometryWorkerHost.obligationIR.test.ts` 冷加载超时抖动 |
| **R4** | 拆解 `packages/agent-core` 两大核心引擎：`diagramObligations.ts`（3,756 行）→ `obligations/` 7 模块；`diagramVerification.ts`（3,362 行）→ `verification/` 7 模块；在 `eslint.config.mjs` 加入 `max-lines: 850` 防屎山守卫 | `backup/before-refactor-r4` | `c592050c` | `diagramObligations` **-89.8%**（→ 384 行）；`diagramVerification` **-80.3%**（→ 664 行）；所有新拆模块原生通过 850 行红线 |
| **R5** | 全仓顺序回归验收与台账归档 | `backup/before-refactor-r5` | `refactor-complete-v6.2.0` | 全 6 项门禁 100% 绿灯 |

### 最终全仓门禁验收结果（R5）

- `npm run lint`：**0 errors, 0 warnings**（含 `max-lines: 850` 守卫规则，存量历史大文件单独列清“只减不增”清单）
- `npm run typecheck`：**0 errors**（全 6 workspaces + `e2e` + `scripts`）
- `npm run build --workspace @draw/web`：入口 JS **862.23 KiB**、入口 CSS **159.62 KiB**、仅预加载 `vendor-react`、5 项重符号全部为 **0**
- `npm test`：**580 / 580 文件，6,195 passed / 0 failed**（1 todo）
- `npm run test:docs`：**8 / 8 文件，22 passed / 0 failed**（含无 BOM 与 UTF-8 完整性检查）
- `npm run test:rust`：**17 测试套件，327 passed / 0 failed**（4 ignored）

---

## 六、最终全链路复核与二次瘦身（Post-Audit Polish，2026-12-13）

通过生成首屏入口 chunk 的完整 sourcemap 进行逐字节审计，发现并根除了 4 处隐蔽依赖泄漏与 1 条遗留构建警告：

1. **剥离 `@draw/agent-core` 首屏传递依赖（199.4 KB / 12 文件 → 32.8 KB / 5 个纯工具叶模块，-83.5%）**：
   - 将 `MAX_DEPTH` / `isPlainObject` 抽为独立叶模块 `packages/agent-core/src/plainObject.ts`（切断 `hashing.ts` → `schemaReaders.ts` → `actionRegistry.ts` → `function-evidence.ts` 整条传递链）
   - 将 `factBelongsToDocument` 抽为独立叶模块 `packages/agent-core/src/factScope.ts`（切断 `agentStore.ts` → `contextBuilder.ts` → `sceneObservation.ts` / `skills/catalog.ts` / `skills/manifest.ts` / `actionRegistry.ts`）
   - 将 `CAPABILITY_REGISTRY_REVISION` 抽为独立叶模块 `packages/agent-core/src/capabilityRevision.ts`（避免读取单个字符串常量拉入 82 条能力描述符表）
2. **批量删除动作叶模块化**：抽离 `packages/scene-graph/src/actions/deleteMany.ts`（`compileDeleteManyAction`），手工删除命令与 `actions/index.ts` 共用同一份实现（严格遵守 §7.4），彻底解除 `structureCommands.ts` 对 `CAPABILITY_REGISTRY_REVISION` 与全量 `compileActions` 的静态耦合。
3. **消除最后 1 条 Vite 构建警告**：`geometryWorkerHost.ts` 仅被懒加载的 `agentRuntime.ts` 引用，统一对 `draftStore` 的引用方式，消除混合静/动态导入告警。
4. **移除 `App.tsx` 中已空置的 `<PaperTexture />` 死挂载**。

**复核后最新实测指标**：
- 首屏同步 JS 入口包：`index-*.js` 进一步降至 **815.63 KiB（gzip 247.67 kB）**，较基线 `3,617.55 KB` 累计缩减 **-77.5%**（gzip **-77.9%**）
- Vite 构建混合导入警告：**0**
- 所有重构目录（`dsAction/`、`obligations/`、`verification/`、`finance/inspectors/`）循环依赖数：**0**
- 回归验证：`npm run lint`（0/0）、`npm run typecheck`（0）、17 份关联回归测试（268/268 passed，含 `App.test.tsx` 116 项与 `scripts/docs-consistency` 8/8）全部通过。

---

## 七、第三阶段：剩余巨型文件清零、导出懒加载与全仓注释治理（O1–O5，2026-12-13 完成）

| 阶段 | 执行内容 | 前置备份标签 | 提交 Hash | 实测成果 |
|---|---|---|---|---|
| **O1** | SVG / CSV / HTML 导出序列化器改为点击导出时按需 `import()`；抽离 `apps/web/src/services/unexportableTypes.ts` 消除 `htmlExporter` 对 `@draw/agent-core` 的传递依赖；清理 `main.tsx` 过期注释 | `backup/before-opt-o1` | `bc55b125` | 入口 JS 再降至 **805.26 KiB（gzip 244.17 kB，较基线 -77.7% / -78.2%）** |
| **O2** | 拆解 `packages/agent-core/src/planCompiler.ts`（4,131 行）为 `compiler/` 下 7 个无环职责模块并移出 ESLint 豁免清单 | `backup/before-opt-o2` | `b52b5f62` | 4,131 行 → **210 行（-94.9%）**，36 份 `planCompiler` 测试套件（203/203）全绿 |
| **O3** | 拆解 `packages/geometry-kernel/src/witness/constructors.ts`（3,486 行）为 `witness/` 下 5 个模块并移出 ESLint 豁免清单 | `backup/before-opt-o3` | `37b4cfe6` | 3,486 行 → **578 行（-83.4%）**，65 份内核套件（904/904）全绿；**全仓 >3,000 行巨型文件清零（6 → 0）** |
| **O4** | 全仓注释治理（基于 TypeScript AST 100% 语义等价证明）：精炼 287 个源码文件中长篇 AI 开发日记式注释、清零全部过期 `file.ts:line` 硬编码行号引用、修复重复/粘连 JSDoc 注释、删除已空置的 `PaperTexture.tsx` | `backup/before-opt-o4` | `0bbf1ec1` | 注释行数 **33,140（18.6%）→ 22,413（13.3%）**（净减 **10,727 行**）；过期行号引用 **21 → 0**；日记式注释行 **1,202 → 65（-94.6%）**；重复/粘连注释 **7 → 0** |
| **O5** | 全仓 6 项门禁终极顺序验收 | `backup/before-opt-o5` | `polish-complete-v6.2.0` | `lint` 0/0、`typecheck` 0、`vite build` 0 警告（805.26 KiB）、Vitest **580/580（6,195 passed）**、`test:docs` **8/8（22 passed）**、Rust **327/327** 全部绿灯 |

---

## 八、第四阶段：架构级解耦与自动化边界守卫（A1–A4，2026-12-13 完成）

| 阶段 | 架构升级内容 | 前置备份标签 | 提交 Hash | 实测成果 |
|---|---|---|---|---|
| **A1** | 彻底清零全仓 6 条静态循环依赖：`solver/witnessSearch.ts` 改为调用单次无救援编译 `compiler/compileOnce`（消除 `@draw/agent-core` 全部 5 条环）；抽离 `apps/web/src/threeSceneTypes.ts`（消除 `@draw/web` 唯一 1 条环） | `backup/before-arch-a1` | `485f0788` | **全仓 5 大包 / 575 个源码文件：0 条静态循环依赖** |
| **A2** | 通过 `agentBridge.ts` 轻量发布订阅原子解耦 `agentStore.ts`、`useActiveGhostDraft.ts` 与 `useAgentDocumentBinding.ts`，彻底剥离首屏对 AI 会话仓与历史持久化（~125 KB）的静态依赖 | `backup/before-arch-a2` | `cd1974d1` | 首屏入口 JS 突破 800 kB 红线降至 **777.13 KiB（gzip 235.85 kB）**，0 Vite 警告 |
| **A3** | 将 `packages/scene-graph/src/actions/index.ts`（1,937 行）拆分为 5 个按族划分的动作模块并移出 ESLint 豁免清单；`derivedSphereDrawing.ts` 改为直接调用 `compileDerivedSphereAction` 释放 tree-shaking | `backup/before-arch-a3` | `0fa95133` | `actions/index.ts` **1,937 行 → 168 行（-91.3%）**；首屏入口 JS 再降至 **733.23 KiB（gzip 225.76 kB，较基线 -79.7% / -79.9%，压缩近 5 倍）** |
| **A4** | 新增永久架构边界回归测试 `scripts/docs-consistency/architecture-boundaries.test.ts`（守卫全仓 0 循环依赖、`App.tsx` 首屏隔离与 0 个 >3,000 行巨型文件），通过全仓 6 项终极门禁 | `backup/before-arch-a4` | `arch-complete-v6.2.0` | 全仓 581 文件 / 6,202+ 项测试、9/9 文档架构守卫、327/327 Rust 测试全绿 |

---

## 九、第五阶段：全仓注释精修、双套件 Release 真机实测与 `v6.2.1` 正式发布收口（2026-12-14 ~ 2026-12-15 完成）

| 阶段 | 执行内容 | 提交 Hash | 实测成果 |
|---|---|---|---|
| **G1（高考几何真机实测与修复）** | 新增 `gaokaoDsLiveEval.ts` 10 道高考立体几何与平面几何 Release 真机实测套件；修复多子问证书域判定、2D `construct_base` 守卫与已知中点中线残差 | `1019e431` / `dd707fe8` | 真实 `deepseek-v4-flash` Release 端 **10/10** `awaiting_confirmation`、**10/10** 核验与证书全通过、**10/10** 精确数学答案 |
| **G2（全仓注释修复与可读性精修）** | 修复全仓 185+ 处截断/错位 JSDoc 注释，为 62 个新拆解核心模块补充简明中文模块头，逐文件校验 AST 完全一致 | `6a942f08` | **168/168 文件 100% AST 等价**，全仓 583 份 TS/TSX 与 Rust 源码 **0 损坏注释** |
| **G3（全板块全面审查与三维曲面修复）** | 根治「马鞍面画不了」4 处串联断点（跨区路由、命名曲面/LaTeX 解析、曲面重置、WebView2 滚轮缩放）；升级高数 11/11 工具闭环（补齐 `doubleIntegral` 执行器与极坐标雅可比修正、参数/极坐标、2D PDE、CLT、确定性兜底）；修复数电表决器误改全加器与 `minterms` QM 精确综合；修复财务并行多工具折叠与 4 图联动；新增 `allDomainsDsLiveEval.ts` 12 题套件 | `10ca1326` | 真实 `deepseek-v4-flash` Release 端三轮实测 `8/12 → 11/12 →` **12/12（100%）全通过**；入口 JS **750.92 kB（gzip 225.79 kB）**；Release `mathcanvas-desktop.exe` **13.01 MB** |
| **G4（合入主线并发布 `v6.2.1`）** | fast-forward 合并 28 个提交至 `main`（保留本地 `backup/pre-perf-v6.2.0` 回滚点），同步全仓版本号/发布说明/README/官网并推送 `v6.2.1` 标签触发 Windows + Android 并行发布 | `441cebcb` | `main` 与 `origin/main` 同步、`v6.2.1` 标签已推送、`test:docs` **9/9（29 passed）** 全绿 |





