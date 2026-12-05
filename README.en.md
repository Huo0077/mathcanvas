<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.svg" alt="MathCanvas Logo" width="92" height="92" />

# MathCanvas

**AI-Native Interactive Workbench for 2D/3D Geometry, University Higher Mathematics, Digital Logic, Institutional Financial Charting & CAD Projection**

[![Release](https://img.shields.io/github/v/release/Huo0077/mathcanvas?style=flat-square&logo=github&color=2563eb&label=Release)](https://github.com/Huo0077/mathcanvas/releases/tag/v6.2.0)
[![CI](https://img.shields.io/github/actions/workflow/status/Huo0077/mathcanvas/ci.yml?branch=main&style=flat-square&logo=githubactions&label=CI)](https://github.com/Huo0077/mathcanvas/actions/workflows/ci.yml)
[![Unified Release](https://img.shields.io/github/actions/workflow/status/Huo0077/mathcanvas/android-release.yml?style=flat-square&logo=tauri&label=Win%20%26%20Android%20Build)](https://github.com/Huo0077/mathcanvas/actions/workflows/android-release.yml)
[![Stars](https://img.shields.io/github/stars/Huo0077/mathcanvas?style=flat-square&color=f59e0b)](https://github.com/Huo0077/mathcanvas/stargazers)

![Platforms](https://img.shields.io/badge/Platforms-Windows%20x64%20%7C%20Android%20ARM64%20%7C%20Web-0ea5e9?style=flat-square)
![Stack](https://img.shields.io/badge/Stack-React%20%C2%B7%20TypeScript%20%C2%B7%20Three.js%20%C2%B7%20Tauri%202%20%C2%B7%20Rust-1e293b?style=flat-square)

<p>
  <a href="README.md">简体中文</a>
  &nbsp;|&nbsp;
  <b>English</b>
</p>

<p>
  <a href="#-unified-downloads-v620"><b>📥 Download v6.2.0</b></a>
  &nbsp;·&nbsp;
  <a href="#-screenshots">📸 Screenshots</a>
  &nbsp;·&nbsp;
  <a href="#-why-mathcanvas">🎯 Why MathCanvas</a>
  &nbsp;·&nbsp;
  <a href="#-core-capabilities">✨ Core Capabilities</a>
  &nbsp;·&nbsp;
  <a href="#-quick-start">🚀 Quick Start</a>
  &nbsp;·&nbsp;
  <a href="https://huo0077.github.io/mathcanvas/">🌐 Official Website</a>
</p>

</div>

---

> **MathCanvas** brings **unified 4-domain natural-language AI co-creation**, **reactive 2D/3D dynamic geometry**, **conic sections**, **an 11-module university higher-mathematics visual lab**, **zero-stacking Digital Logic EDA**, **institutional 14-chart financial analysis**, and **4-view CAD engineering projection** into a single fast, native workbench for **Windows, Android, and Web**. Drag dynamic points on edges/faces/curves, inspect exact radical values (`sin` / `cos` of dihedral and line-plane angles), simulate 2D Heat/Wave/Poisson PDEs at 60fps, route obstacle-free digital circuits with Karnaugh maps, or export publication-grade financial charts with accounting parentheses and transparent PNGs directly into slides.
>
> **Feedback & Bug Reports**: MathCanvas is actively developed. Found a bug or a math problem that cannot be drawn yet? Open a [GitHub Issue](https://github.com/Huo0077/mathcanvas/issues/new/choose) or email **[dogf9066@gmail.com](mailto:dogf9066@gmail.com)**.

---

## 📥 Unified Downloads (v6.2.0)

All official Windows x64 and Android ARM64 installers (with SHA-256 checksums) are available on [GitHub Releases (`v6.2.0`)](https://github.com/Huo0077/mathcanvas/releases/tag/v6.2.0):

| Platform | Package Type | Best For | Direct Download |
| --- | --- | --- | --- |
| **Windows x64** | **NSIS Installer** (Recommended) | Everyday desktop use with Start Menu shortcut & uninstaller | [MathCanvas_6.2.0_x64-setup.exe](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.0/MathCanvas_6.2.0_x64-setup.exe) |
| **Windows x64** | **Portable Executable** | Zero-install USB / classroom PCs without admin rights | [MathCanvas_6.2.0_x64.exe](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.0/MathCanvas_6.2.0_x64.exe) |
| **Windows x64** | **MSI Package** | School lab / enterprise silent deployment | [MathCanvas_6.2.0_x64_en-US.msi](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.0/MathCanvas_6.2.0_x64_en-US.msi) |
| **Android ARM64** | **Signed Release APK** (Recommended) | Android 7.0+ phones & tablets with adaptive icon & Material 3 touch UI | [MathCanvas-6.2.0-android-arm64.apk](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.0/MathCanvas-6.2.0-android-arm64.apk) |

- **Checksums**: [SHA256SUMS-windows.txt](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.0/SHA256SUMS-windows.txt) · [SHA256SUMS-android.txt](https://github.com/Huo0077/mathcanvas/releases/download/v6.2.0/SHA256SUMS-android.txt) · [All Releases](https://github.com/Huo0077/mathcanvas/releases)

---

## 📸 Screenshots

### AI Co-Pilot + Reactive 3D Solid Geometry & Certificate Gate

![MathCanvas 3D Solid Geometry & AI Co-Pilot](docs/media/hero-3d-ai-aec.png)

### Six Specialized Workspaces & Multi-Provider Model Hub

| Institutional Financial Charting (14 Charts & Publication Frame) | University Higher Mathematics (11 Interactive Modules) |
| :---: | :---: |
| ![Institutional Financial Charting Workbench](docs/media/workbench-finance.png) | ![Higher Mathematics Lagrange Multipliers & KKT Lab](docs/media/workbench-calculus.png) |

| Digital Logic EDA (8px Zero-Stacking A\* & K-Map) | 3D Dihedral Angle & View Sync |
| :---: | :---: |
| ![Digital Logic Full Adder & Karnaugh Map](docs/media/workbench-digital.png) | ![3D Solid Geometry Workbench](docs/media/workbench-3d-dihedral.png) |

| 2D Conic Sections & Asymptotes | 4-View CAD Orthographic Projection |
| :---: | :---: |
| ![2D Conics Workbench](docs/media/workbench-2d-conics.png) | ![CAD Four-View Projection](docs/media/workbench-cad-views.png) |

| 13 Built-In LLM Provider Presets |
| :---: |
| ![Model Provider Settings](docs/media/settings-providers.png) |

---

## 🎯 Why MathCanvas?

| Capability | **MathCanvas v6.2** | GeoGebra | Desmos | MATLAB / Python |
| --- | :---: | :---: | :---: | :---: |
| **4-Domain Natural-Language AI Co-Pilot** | ✅ Geometry / Higher-Math / Digital / Finance | ❌ Manual commands | ❌ Formulas only | ❌ Requires coding |
| **3D Solid Folding, Auxiliary Planes & Exact Angles** | ✅ Exact radical `sin` / `cos` | ⚠️ Numerical mostly | ❌ Limited 3D | ❌ Scripted plots |
| **Zero-Code University Higher-Math & 60fps PDE Lab** | ✅ 11 interactive modules + Dual-Channel AI | ⚠️ Partial | ❌ 1D/2D focus | ⚠️ Paid / coding |
| **Digital Logic Schematic, K-Map & Dual-Channel AI** | ✅ 8px zero-stacking A\* routing + 1-click hazard fix | ❌ | ❌ | ❌ |
| **Institutional Financial Charting (14 Charts)** | ✅ Dual-Axis Combo / Stacked / Valuation Scatter / Transparent PNG | ❌ | ❌ | ⚠️ Requires Matplotlib scripts |
| **3D → Standard 4-View CAD Engineering Export** | ✅ SVG / DXF / PDF / HTML | ❌ | ❌ | ❌ |
| **Lightweight Native Desktop + Android Offline App** | ✅ Tauri 2 (~10 MB) + Signed APK | ✅ | 🌐 Web/Mobile | ❌ Multi-GB desktop |

---

## ✨ Core Capabilities

1. **Unified 4-Domain AI Co-Pilot, Multi-Turn Memory & Verification Gate**:
   - Unified domain router (`agentDomainRouter`) seamlessly dispatches natural-language prompts across **Geometry/CAD**, **Higher Mathematics**, **Digital Logic**, and **Financial Charting** with zero cross-domain hijacking, multi-turn conversation memory, real cancellation, and one-click undo.
   - Automatically infers auxiliary segments and spatial planes for geometry, previews every candidate primitive in an isolated ghost draft, and verifies premises via an independent mathematical certificate before commit.
2. **Six Specialized Workspaces**:
   - **Planar Geometry & Conics**: Points, lines, circles, arcs, ellipses, hyperbolas (with automatic asymptotes), parabolas, derivatives, tangents, definite integrals, offline STIX Two Text math typography, and curve-bound dynamic points.
   - **3D Solid Geometry**: Polyhedra wizard, point-on-edge/face/solid bindings, unfolded net animation, circumscribed/inscribed spheres, and one-click dihedral, line-plane, and skew-line angle measurements with exact radical expressions.
   - **University Higher Mathematics (11 Interactive Modules + Dual-Channel AI)**:
     1. 1D Extrema, Inflection Points, Asymptotes & 24×12 Gauss–Legendre Definite Integrals
     2. Parametric & Polar Curves (Cardioids, Roses, Cycloids, Lissajous, Spirals)
     3. 2D Lagrange Multipliers (`∇f = λ∇g` contour tangency + 2D↔3D surface lift)
     4. 1D ODE Slope Fields (Dormand–Prince RK45 IVP solver)
     5. 2D Autonomous Phase Planes & Vector Fields (Jacobian eigenvalues, stability, divergence & curl probe)
     6. Explicit 3D Surfaces `z = f(x, y)` (Hessian classification, saddle points, tangent planes & level slices)
     7. 60fps WebWorker 2D PDE Simulator (Heat, Wave & Poisson equations with Dirichlet/Neumann boundaries)
     8. Jet Automatic Differentiation Taylor Polynomials & Fourier Epicycle Synthesis
     9. Cartesian (`dx dy` / `dy dx`) & Polar (`r dr dθ`) Double Integrals with 3D Riemann Prisms
     10. `2×2` Linear Algebra Transformations (Homotopy animation, complex/real eigenvalues & SVD unit-circle deformation)
     11. Probability Distributions (Normal, Binomial, Poisson, Exponential, `χ²`, Student-`t`) & Central Limit Theorem Lab
   - **Digital Logic Circuits (Minimalist 3-Zone EDA & Dual-Channel AI)**: Multi-input/multi-output interactive schematic editor with infinite pan/zoom, magnetic wiring, ANSI/IEEE ↔ GB/IEC gate symbol switching, 8px zero-stacking obstacle-aware A\* multi-net routing, exact Quine–McCluskey + Petrick K-map/truth-table/waveform reverse analysis, 1-click static-1 hazard elimination, and dual-channel offline + LLM tool-calling Digital Logic AI Agent.
   - **Institutional Financial Charting (14 Charts & Dual-Channel Finance AI)**: Dual-Axis Bar+Line Combo (`CMB`, default, with aligned zero baselines & hatched Actual/Forecast bars), Stacked / 100% Stacked Columns (`STK`), Multi-Period CAGR (`TRD`), Profit Bridge Waterfall (`P&L`), IBCS Budget Variance (`IBCS`), Revenue/Cost Sankey (`FLOW`), Peer Valuation Scatter (`SCT`, mean 4-quadrants & OLS regression $R^2$), Valuation Football Field (`VAL`), DCF / IRR (`NPV`), DuPont ROE Tree (`ROE`), Break-Even CVP (`CVP`), EBIT-EPS (`CAP`), Option BSM (`OPT`), and Marimekko (`MKO`) — plus synced 3-statement modeling, canvas annotation overlays (reference lines, forecast bands, callouts), accounting parentheses `(120)`, axis break zigzags, source/footnote publication frames, 5 institutional palettes, and transparent PNG export/copy.
   - **Engineering Drafting (CAD)**: One-click front, top, left, and axonometric projections from 3D models, layers, dimensions, integrated Copilot drawer, and SVG / DXF / PDF / standalone interactive HTML exports.
   - **13 LLM Provider Presets & Native Encrypted Keyring**: DeepSeek, OpenAI, Claude, Gemini, Qwen, GLM, Kimi, SiliconFlow, Doubao, OpenRouter, Ollama, LM Studio, and custom OpenAI-compatible endpoints, backed by Windows Credential Manager and Android `ChaCha20 + HMAC-SHA256` encrypted storage.

---

## 🚀 Quick Start

```bash
# Install dependencies (Node.js 22+ recommended)
npm install

# Start the local Web workbench at http://localhost:5173
npm run dev

# Or launch the Tauri 2 native desktop app (requires Rust 1.77.2+)
npm run dev --workspace @draw/desktop
```

Quality & verification commands:

```bash
npm run typecheck   # Workspace-wide TypeScript check
npm run lint        # ESLint static analysis
npm test            # Vitest unit & kernel solver suite
npm run test:docs   # Documentation & version consistency gate
npm run test:e2e    # Playwright Chromium end-to-end suite
npm run test:rust   # Rust host unit tests
```

---

## ⭐ Star History & Citation

If MathCanvas helps your learning, teaching, or research, please consider giving the repository a **Star ★** on GitHub! Academic users can click **"Cite this repository"** on the GitHub sidebar (powered by [`CITATION.cff`](CITATION.cff)).

[![Star History Chart](https://api.star-history.com/svg?repos=Huo0077/mathcanvas&type=Date)](https://star-history.com/#Huo0077/mathcanvas&Date)

<p align="center"><sub>Copyright © Huo0077. All rights reserved.</sub></p>
