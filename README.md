<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.svg" alt="MathCanvas Logo" width="92" height="92" />

# MathCanvas

**面向中学与大学全学段数学教学、立体几何探究、高等数学可视化、数字电路、财务分析与工程绘图的 AI 原生交互式跨端工作台**

[![Release](https://img.shields.io/github/v/release/Huo0077/mathcanvas?style=flat-square&logo=github&color=2563eb&label=Release)](https://github.com/Huo0077/mathcanvas/releases/tag/v6.2.1)
[![CI](https://img.shields.io/github/actions/workflow/status/Huo0077/mathcanvas/ci.yml?branch=main&style=flat-square&logo=githubactions&label=CI)](https://github.com/Huo0077/mathcanvas/actions/workflows/ci.yml)
[![Unified Release](https://img.shields.io/github/actions/workflow/status/Huo0077/mathcanvas/android-release.yml?style=flat-square&logo=tauri&label=Win%20%26%20Android%20Build)](https://github.com/Huo0077/mathcanvas/actions/workflows/android-release.yml)
[![Stars](https://img.shields.io/github/stars/Huo0077/mathcanvas?style=flat-square&color=f59e0b)](https://github.com/Huo0077/mathcanvas/stargazers)

![Platforms](https://img.shields.io/badge/Platforms-Windows%20x64%20%7C%20Android%20ARM64%20%7C%20Web-0ea5e9?style=flat-square)
![Stack](https://img.shields.io/badge/Stack-React%20%C2%B7%20TypeScript%20%C2%B7%20Three.js%20%C2%B7%20Tauri%202%20%C2%B7%20Rust-1e293b?style=flat-square)

<p>
  <b>简体中文</b>
  &nbsp;|&nbsp;
  <a href="README.en.md">English</a>
</p>

<p>
  <a href="#-全平台整合下载v621"><b>📥 下载整合版 v6.2.1</b></a>
  &nbsp;·&nbsp;
  <a href="#-界面展示">📸 界面展示</a>
  &nbsp;·&nbsp;
  <a href="#-为什么选择-mathcanvas">🎯 工具对比</a>
  &nbsp;·&nbsp;
  <a href="#-核心特性">✨ 核心特性</a>
  &nbsp;·&nbsp;
  <a href="#-系统架构">🏗️ 系统架构</a>
  &nbsp;·&nbsp;
  <a href="#-快速开始">🚀 快速开始</a>
  &nbsp;·&nbsp;
  <a href="https://huo0077.github.io/mathcanvas/">🌐 在线官网</a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md">🤝 参与贡献</a>
</p>

</div>

---

> **MathCanvas** 将 **自然语言 4 大领域 AI 同屏共创**、**动态几何约束联动**、**二维解析 / 函数分析**、**大学高等数学可视化实验**、**数字电路原理图与零叠线布线**、**机构级财务分析作图（14 种财报/研报图表）**、**三维立体空间建模** 与 **工程制图四视图投影** 整合在同一个流畅的跨端工作台中。你可以像在传统几何与 EDA/BI 软件里那样直接交互编辑，也可以用自然语言多轮对话驱动内置 AI 助手自动路由并精准作图、验算与调优。
>
> **持续更新与问题反馈**：MathCanvas 持续高频迭代中。如遇软件 Bug 或有题目无法画出，欢迎直接提交 [GitHub Issue](https://github.com/Huo0077/mathcanvas/issues/new/choose) 或发邮件至 **[dogf9066@gmail.com](mailto:dogf9066@gmail.com)**。

---

## 📥 全平台整合下载（v6.2.1）

**`v6.2.1`** 为 **Windows x64 + Android ARM64 全平台整合版**（轻量化低占用架构升级：首屏 JS 直降 79%、桌面包体瘦身 28%、零空闲 GPU 轮询与 Rust 代理按需懒启动；修复「马鞍面画不了」与经典三维曲面/LaTeX 路由，补齐高等数学 11/11 工具闭环、数电 QM 精确综合/冒险判定、财务并行多工具折叠与高考几何证书修复），所有安装包与 SHA-256 校验文件统一托管于 [GitHub Releases](https://github.com/Huo0077/mathcanvas/releases/tag/v6.2.1)：

| 平台 | 安装包类型 | 适用场景 | 直链下载 |
| --- | --- | --- | --- |
| **Windows x64** | **NSIS 标准安装程序**（推荐） | 日常使用，含开始菜单快捷方式与标准卸载 | [MathCanvas_6.2.1_x64-setup.exe](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.1/MathCanvas_6.2.1_x64-setup.exe) |
| **Windows x64** | **绿色免安装便携版** | U 盘随身携带、机房免管理员权限即点即用 | [MathCanvas_6.2.1_x64.exe](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.1/MathCanvas_6.2.1_x64.exe) |
| **Windows x64** | **MSI 安装包** | 学校机房域控批量分发 / 静默部署 | [MathCanvas_6.2.1_x64_en-US.msi](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.1/MathCanvas_6.2.1_x64_en-US.msi) |
| **Android ARM64** | **正式签名 APK**（推荐） | Android 7.0+ 手机 / 平板，内置品牌自适应图标与 Material 3 触控重排 | [MathCanvas-6.2.1-android-arm64.apk](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.1/MathCanvas-6.2.1-android-arm64.apk) |

- **校验文件**：[SHA256SUMS-windows.txt](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.1/SHA256SUMS-windows.txt) · [SHA256SUMS-android.txt](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.1/SHA256SUMS-android.txt) · [查看全部历史 Releases](https://github.com/Huo0077/mathcanvas/releases)
- **软件官网门户**：仓库根目录自带纯静态展示门户 [`portal/`](portal/index.html)（含使用说明、实机操作演示视频 `portal/assets/media/demo-workflow.webm`、多工作区交互画廊及 GitHub Releases 直链下载，可直接部署至任意静态 Web 服务器）。

---

## 📸 界面展示

### AI 同屏共创 · 立体几何与构造面自动联动

![MathCanvas 立体几何与 AI 助手同屏共创界面](docs/media/hero-3d-ai-aec.png)

### 六大专业工作区与模型设置中心

| 机构级财务分析（14 图 · 双轴组合与出版画框） | 大学高等数学（11 大交互模块 · 拉格朗日等高线） |
| :---: | :---: |
| ![财务分析双轴柱线组合图与标注层](docs/media/workbench-finance.png) | ![高等数学拉格朗日乘数法等高线相切与 KKT 诊断](docs/media/workbench-calculus.png) |

| 数字电路 EDA（8px 零叠线 A\* 布线与卡诺图） | 立体几何多选与视图联动 |
| :---: | :---: |
| ![数字电路全加器零叠线布线与卡诺图](docs/media/workbench-digital.png) | ![立体几何交互与视图联动](docs/media/workbench-3d-dihedral.png) |

| 平面圆锥曲线与渐近线求解 | 工程制图（CAD 四视图自动投影） |
| :---: | :---: |
| ![平面圆锥曲线渐近线与切圆](docs/media/workbench-2d-conics.png) | ![工程制图四视图投影](docs/media/workbench-cad-views.png) |

| 13 家模型预设与模型列表一键拉取 |
| :---: |
| ![模型服务设置与预设](docs/media/settings-providers.png) |

---

## 🎯 为什么选择 MathCanvas？

| 核心能力对比 | **MathCanvas v6.2** | GeoGebra | Desmos | MATLAB / Python |
| --- | :---: | :---: | :---: | :---: |
| **自然语言 4 领域 AI 同屏共创（多轮+证书门禁）** | ✅ 几何 / 高数 / 数电 / 财务统一路由 | ❌ 需手动逐条输入指令 | ❌ 仅支持手工输入解析式 | ❌ 需手写绘图代码 |
| **立体几何翻折、以线推面与精确空间角** | ✅ 二面角 / 线面角 / 异面角直出根式 `sin`/`cos` | ⚠️ 偏数值近似，辅助面构造繁琐 | ❌ 3D 几何能力受限 | ❌ 静态脚本绘图 |
| **零代码大学高数 / 线代 / 概率与 60fps PDE 仿真** | ✅ 11 大交互可视化实验模块 + 独立双通道 AI | ⚠️ 覆盖零散，无内置 PDE 仿真 | ❌ 聚焦一维/二维函数 | ⚠️ 商业授权昂贵或需编程 |
| **交互式数字电路原理图、卡诺图与双通道数电 AI** | ✅ 8px 零叠线 A\* 布线 + 冒险一键消除 + 离线/模型综合 | ❌ | ❌ | ❌ |
| **机构级财务分析与研报作图（14 图 + 出版画框）** | ✅ 双轴组合 / 堆叠 / 估值散点 / 瀑布 / 会计括号 / 透明 PNG | ❌ | ❌ | ⚠️ 需手写 Matplotlib 脚本 |
| **3D 模型一键投影标准工程制图四视图** | ✅ 主/俯/左/轴测同步 + SVG/DXF/PDF/HTML | ❌ | ❌ | ❌ |
| **轻量级跨端原生离线安装包** | ✅ Tauri 2（~10 MB）+ Android 签名 APK | ✅ | 🌐 网页 / 移动端为主 | ❌ 桌面体积数 GB |

**🔍 高频适用人群与检索场景**：
- **高中与竞赛师生**：立体几何外接球/内切球、翻折动态轨迹、二面角/线面角/异面直线夹角根式验证、圆锥曲线渐近线与焦点弦切线探究、课堂交互课件一键导出自包含 HTML。
- **大学生与考研学子**：高等数学极值拐点、参数与极坐标、拉格朗日乘数法等高线相切与 2D↔3D 抬升、二元曲面鞍点与切平面、常微分方程斜率场与自治系统相平面、热传导/波动/泊松偏微分方程实时仿真、泰勒与傅里叶级数逼近、二重积分黎曼柱、矩阵特征值/SVD 几何变形、中心极限定理抽样实验。
- **电子信息与计算机师生**：交互式数字逻辑电路原理图绘制、8px 零叠线避障自动布线、多输出真值表/格雷码卡诺图/时序波形反推、Quine–McCluskey + Petrick 化简、静态 1 冒险一键消除与美标/国标符号切换。
- **财务分析、行研与商科师生**：双轴营收毛利率组合图（含预测斜纹柱）、堆叠/100% 堆叠结构图、同业估值散点图（OLS $R^2$ 与均值四象限）、利润桥瀑布、预算偏差 IBCS、收支桑基、估值足球场、杜邦 ROE 连环替代、三表联动勾稽、会计负数括号与透明背景高清 PNG 一键贴入 PPT/Word。
- **工程制图与软件研发者**：三维多面体直出 A4 标准工程四视图（DXF/SVG/PDF），以及基于 React + TypeScript + Three.js + Tauri 2 + Rust 的多领域确定性计算内核架构实践。

---

## ✨ 核心特性

### 1. 四大领域统一 AI 助手、多轮上下文与数学核验证书门禁
- **统一跨领域路由（零劫持）**：无论当前停留在哪个工作区，直接用自然语言提问即可自动路由至 **中学几何/CAD**、**大学高等数学**、**数字电路** 或 **财务分析**，同时保持当前工作区的多轮追问粘性。（*说明：识图能力将在后续版本正式接入，当前已通过 `IMAGE_READER_UI_ENABLED = false` 隐藏前端识图 UI 入口。*）
- **多轮对话记忆、实时快照与真实中止**：高等数学、数字电路与财务分析三大双通道引擎均支持多轮对话历史记忆、当前画布精确状态快照回传（支持“结合当前图解释，不要重画”只读追问）以及用户实时停止取消；修改画布均附带底部轻量化 **一键撤销** 提示条与 `Ctrl+Z` 历史栈。
- **几何读题主动补线与「以线推面」**：中学几何与立体几何题自动提取并补全题设线段与动点约束（中点、定比分点、动点连线 `AE`、`CE`），自动推导构造空间面（如 `面 AEC`），经独立数学核验证书检验后落盘，预览态与提交后图元框默认展开全部 **顶点 / 棱 / 面**。
- **全工作区一致的同屏 Copilot**：6 大工作区（含工程制图 CAD）均支持同屏展开 `✨ AI 助手` 抽屉，顶栏显示当前领域徽章并自适应提供专属输入提示与快捷指令。

### 2. 六大专业工作区 + 模型设置中心
- **平面几何（含函数与圆锥曲线）**：点、线、圆、圆弧、椭圆/双曲线/抛物线方程直出、渐近线与切圆自动推导、函数求导/切线/定积分区域，以及曲线轨道动点实时联动、离线 `STIX Two Text` 数学字体与全图元自动取景。
- **立体几何（3D 实时交互）**：常用立体向导、点绑棱/面/实体、两线定面、单顶点拖拽与多面体自动三角化、透明面/隐藏边/法向量/旋转环/展开图双向联动，以及**二面角、线面角（含垂线/射影/直角标记）、空间直线夹角（含异面直线平移辅助线）** `sin` / `cos` 精确值一键复制。
- **高等数学（11 大大学数学交互模块 + 独立双通道 AI）**：一元极值/拐点/渐近线与定积分、参数方程与极坐标曲线、拉格朗日乘数法等高线相切与 2D↔3D 抬升联动、ODE 斜率场 RK45、二维自治相平面稳定性、显式 3D 曲面鞍点与切平面、WebWorker 60fps 二维热传导/波动/泊松 PDE 仿真、Jet 自动微分泰勒与傅里叶轮盘合成、直角/极坐标二重积分与散度旋度探针、二阶矩阵同伦变换/特征值/SVD 及 6 大概率分布与中心极限定理抽样实验，全部直通独立双通道高数 AI Agent 与实时画布快照多轮问答。
- **数字电路（三区极简交互 EDA 与双通道数电 AI）**：多输入多输出原理图编辑（无限平移/锚定缩放、磁吸双向连线、引脚对齐参考线、框选多选、美标/国标符号一键切换、SVG/PNG 导出）、`8px` 零叠线 A\* 多网络避障正交布线、Quine–McCluskey + Petrick 卡诺图/真值表/时序波形实时反推、静态 1 冒险一键补冗余项消除，并内置离线确定性秒出 + 大模型工具闭环双通道数电 AI 助手。
- **财务分析（机构级财报/研报 14 图作图工作台与双通道财务 AI）**：移除常驻案例画廊，左侧聚焦 4 大业务图组共 **14 种专业图表**（**双轴柱线组合 `CMB`（默认，零基准线对齐 + 预测斜纹柱）**、**堆叠/100% 堆叠 `STK`**、多期 CAGR `TRD`、利润桥瀑布 `P&L`、预算偏差 `IBCS`、收支桑基 `FLOW`、**同业估值散点 `SCT`（均值四象限 + OLS $R^2$）**、估值足球场 `VAL`、DCF / IRR `NPV`、杜邦 ROE 树 `ROE`、盈亏平衡 `CVP`、EBIT-EPS `CAP`、期权 BSM `OPT`、Marimekko `MKO`）+ **财务三表实时联动** + **画布标注层**（参考线 / 预测阴影区 / 业务批注）；右侧「格式与轴」支持会计负数括号 `(120)`、小数精度、Y 轴断轴锯齿、底部来源与脚注画框、5 套专业配色（商务蓝 / 麦肯锡 / 研报红灰 / IBCS 专业 / 黑白打印）、Excel/CSV 粘贴导入、透明背景 PNG 一键复制/导出及自然语言秒级格式微调 AI。
- **工程制图（CAD）**：由 3D 文档一键自动投影生成标准四视图（主视/俯视/左视/轴测），支持图层管理、2D 工程标注、同屏 `✨ AI 助手` 及 SVG / DXF / PDF / 自包含 HTML 交互快照导出。
- **Agent 与多模型服务设置**：内置 **13 家主流模型预设**（DeepSeek、OpenAI、Claude、Gemini、通义千问、智谱 GLM、Kimi、硅基流动、豆包、OpenRouter、Ollama、LM Studio 及自定义 OpenAI 兼容接口），支持一键「自动获取」可用模型列表与丰富的偏好设置。

### 3. Android 移动端深度重构与原生集成
- **Material Design 3 画布优先布局**：窄屏自动切换底部导航栏（释放 100% 屏宽）、精简双行顶栏与单行横向滑动工具条、画布毛玻璃悬浮胶囊、圆角 Bottom Sheet 抽屉与 Android 系统返回键逐级回退。
- **全手势与原生导出分享**：2D 单指平移 / 双指捏合缩放、3D 单指旋转 / 双指缩放平移；通过受控 `@JavascriptInterface` 与 Android 10+ `MediaStore.Downloads` 零权限直出公共 `下载/MathCanvas/` 目录并唤起系统分享面板。
- **跨端本地加密存密**：Windows 使用系统凭据管理器，Android 使用应用私有 `ChaCha20 + HMAC-SHA256` 加密凭据库（禁用 `allowBackup`），API Key 绝不落明文文件。

---

## 🏗️ 系统架构

```mermaid
flowchart LR
  subgraph UI["多端交互层（apps/web · apps/desktop）"]
    Web["React + TypeScript 六大工作台<br/>2D SVG · 3D Three.js · CAD · 高等数学 · 数字电路 · 财务分析"]
    Host["Tauri 2 + Rust 宿主壳<br/>Windows 凭据库 · Android 加密库 · SQLite · 原生导出"]
  end

  subgraph Core["确定性多领域计算内核（packages/* · apps/web/src/*）"]
    SG["@draw/scene-graph<br/>响应式依赖图 · 事务 · 单步撤销"]
    GK["@draw/geometry-kernel<br/>2D/3D 几何求解 · 11 模块高数 RPN/RK45/PDE"]
    Domain["专用领域引擎<br/>8px 零叠线 A* 数电 EDA · 机构级 14 图财务内核"]
    DSL["@draw/dsl<br/>版本化图元模型 · .mgeo 编解码"]
  end

  subgraph AI["四大领域统一 AI 路由与可信核验层"]
    Router["agentDomainRouter + 多轮记忆<br/>几何/CAD · 高数双通道 · 数电双通道 · 财务双通道"]
    Cert["数学核验证书门禁 &amp; 确定性工具闭环<br/>隔离草稿预览 · 题设逐条验算 · 一键撤销"]
  end

  Web <--> Host
  Web <--> SG
  Web <--> Domain
  SG <--> GK
  SG <--> DSL
  Web <--> Router
  Router --> Cert
  Cert --> SG
  Cert --> Domain
```

### 仓库目录结构

| 目录 | 职责说明 |
| --- | --- |
| `apps/web` | React + TypeScript 六大前端工作台（2D/3D 几何、CAD、11 模块高等数学、数字电路 EDA、机构级 14 图财务分析）、统一 4 领域 AI 抽屉、设置中心与移动端 Material 3 适配 |
| `apps/desktop` | Tauri 2 + Rust 原生宿主壳（Windows / Android 加密凭据库、模型列表拉取、SQLite 文档持久化、原生文件导出与系统分享） |
| `packages/dsl` | 版本化几何文档模型、图元 Schema 校验与 `.mgeo` 编解码 |
| `packages/geometry-kernel` | 2D/3D 数值与解析几何求解器、11 模块大学高等数学纯计算内核（RPN 字节码 / RK45 / PDE / SVD / 概率）、最大内切球与空间角测量引擎 |
| `packages/scene-graph` | 响应式依赖图、宿主/面片拓扑复用、文档事务与撤销/重做栈 |
| `packages/agent-core` | Agent 动作契约、约束/义务验证、离线高数规划与数学核验证书门禁 |
| `docs` | 架构文档、实时状态与版本发布归档（索引见 [`docs/README.md`](docs/README.md)） |
| `portal` | 纯静态软件官网门户（支持直接部署至任意静态 Web 服务器与 GitHub Pages） |
| `e2e` & `scripts` | Playwright 全链路 E2E 测试、Android 打包加固脚本与文档一致性门禁 |

---

## 🚀 快速开始

### 方式一：本地 Web 工作台开发

需安装 Node.js（推荐 `v22+`）与 npm：

```bash
# 1. 安装依赖
npm install

# 2. 启动工作台（默认访问 http://localhost:5173）
npm run dev
```

> Windows PowerShell 若策略限制直接调用 `npm`，请使用 `npm.cmd install` 与 `npm.cmd run dev`。

### 方式二：构建多端原生应用（Windows / Android / Linux，Tauri 2）

需安装 Rust `1.77.2+` 工具链（桌面壳细节见 [桌面端说明](apps/desktop/README.md)）：

```bash
# 启动桌面端开发调试
npm run dev --workspace @draw/desktop

# 构建 Windows 安装包（NSIS + MSI + 便携版）
npm run bundle --workspace @draw/desktop

# 构建并签名 Android ARM64 APK（需 JDK 17/21、Android SDK/NDK 27+ 与 aarch64-linux-android target）
npm run android:init --workspace @draw/desktop
npm run android:build:local --workspace @draw/desktop
```

<details>
<summary><b>⌨️ 点击展开：日常快捷键与画布手势速查</b></summary>

| 功能 | 操作方式 |
| --- | --- |
| 选择与联动编辑 | 单击图元选中，直接拖动点或控制点；`Shift` 点击多选 |
| 绑定动点到线 / 面 / 立体 | 多选「点 + 目标宿主」后在右侧属性栏一键绑定；或选中面/棱点 **「在此面添加动点」** |
| 两线定面 | 在立体几何中多选两条共端点相交线段/棱，右侧属性栏点击 **「作空间面」** |
| 移动与缩放画布 | 中键拖动（2D 下 `Space`+左键拖动）；滚轮缩放；3D 下左键拖空白旋转、右键平移；触屏支持 2D/3D 双指捏合缩放与平移 |
| 测量空间角与三角值 | 选两个面点 **「测量二面角」**、选 1 线 + 1 面/平面点 **「测量线面角」**（展示垂线与射影）、选两条线点 **「测量直线夹角」**（异面直线自动平移展示），右侧查看弧度/角度、`sin`/`cos` 与精确复制 |
| 数字电路 EDA 原理图编辑 | 拖引脚直连、器件对齐参考线、`Shift+拖` 框选多选、方向键微调、一键美标/国标切换与静态 1 冒险消除 |
| 财务分析作图与导出 | 左侧切换 14 种机构图表与画布标注层，右侧「格式与轴」切换会计括号/断轴/来源脚注，顶栏一键复制或导出透明背景 PNG |
| 快速搜索命令 / 撤销重做 | `Ctrl+K` 调起命令搜索；`Ctrl+Z` / `Ctrl+Y` / `Esc` |
| 保存、打开与多格式导出 | 顶部菜单「文件」支持 `.mgeo` 项目文档、SVG / DXF / PDF / 透明 PNG / CSV 与自包含 HTML 交互快照 |

</details>

---

## 🧪 研发与质量门禁

```bash
npm run typecheck   # 全仓 TypeScript 类型检查
npm run test:docs   # 文档、链接与版本真值一致性门禁
npm run lint        # ESLint 静态检查
npm run build       # 构建所有工作区包
npm test            # 全量单元测试
npm run test:e2e    # Playwright 浏览器端到端测试
npm run test:rust   # Rust 原生宿主单元测试
```

CI / 发布流水线：
- [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：常规 PR / 主分支构建、类型检查、Rust 测试与 E2E 门禁
- [`.github/workflows/multiplatform-build.yml`](.github/workflows/multiplatform-build.yml)：多平台构建验证
- [`.github/workflows/android-release.yml`](.github/workflows/android-release.yml)：`v*` 版本标签自动并行构建 **Windows x64 三件套 + Android ARM64 签名 APK** 并整合发布至 GitHub Releases

---

## 🤝 参与贡献与安全政策

- 欢迎阅读 [贡献指南（CONTRIBUTING.md）](CONTRIBUTING.md) 参与开发、提交 PR 或通过 [Issue 模板](https://github.com/Huo0077/mathcanvas/issues/new/choose) 反馈难以画出的数学题。
- 安全设计与漏洞报告流程请见 [安全政策（SECURITY.md）](SECURITY.md)。

---

## 📚 文档与版本导航

- **最新发布说明与版本信息**：最新版本标签为 **`v6.2.1`**（[发布说明](docs/release/v6.2.1.md)），完整变更记录见 [CHANGELOG](CHANGELOG.md)，学术与课程引用元数据见 [CITATION.cff](CITATION.cff)。
- **工程进度与技术文档**（总览见 [`docs/README.md`](docs/README.md)）：
  - [当前状态（唯一实时状态入口）](docs/current-status.md)
  - [功能目录](docs/feature-catalog.md)
  - [项目进度日志](docs/project-progress.md)
  - [下一轮工作导航](docs/agent-next-round-progress.md)
  - [Agent 发布前门禁](docs/acceptance/agent-release-gate.md)
  - [系统架构说明](docs/architecture.md)

---

## ⭐ Star History 与版权声明

如果 **MathCanvas** 对你的数学学习、课堂教学、考研复习或技术研究有所帮助，欢迎点击右上角 **Star ★** 支持作者持续迭代！

[![Star History Chart](https://api.star-history.com/svg?repos=Huo0077/mathcanvas&type=Date)](https://star-history.com/#Huo0077/mathcanvas&Date)

<p align="center"><sub>Copyright © Huo0077. All rights reserved. 著作权归作者所有。</sub></p>
