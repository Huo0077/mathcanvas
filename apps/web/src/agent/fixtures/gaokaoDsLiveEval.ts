/**
 * 高考立体几何与平面/解析几何 10 题真机校验跑道：通过桌面端安全借用已保存模型运行端到端构图，并同时核对数学答案、内建证书与独立数值几何 Oracle。
 */
import {
  createBudget,
  type DiagramVerificationReport,
  type WorkspaceId
} from "@draw/agent-core"
import { createEmptyDocument, type GeometryDocument, type PrimitiveSpec } from "@draw/dsl"
import { contentFingerprint } from "@draw/scene-graph"

import { MODEL_PLANNER_SKILL_IDS, planWorkspaceFor } from "../agentRunner"
import { createAgentRuntime } from "../agentRuntime"
import { createModelPlanner, resolveActiveProvider, type ModelPlannerStructuredEvent } from "../modelPlanner"
import { SYSTEM_PROMPT_VERSION } from "../systemPrompt"
import { planRequestFor } from "./benchmarkPlanningEval"

interface Vec3 {
  x: number
  y: number
  z: number
}

interface OracleCheck {
  label: string
  passed: boolean
  detail: string
}

interface GaokaoLiveCaseSpec {
  id: string
  family: "solid" | "planar"
  source: string
  category: string
  workspace: WorkspaceId
  prompt: string
  expectedAnswerChecks: Array<{ label: string; pattern: RegExp }>
  verifyGeometry: (doc: GeometryDocument) => OracleCheck[]
}

const TOL = 1e-2

function approx(actual: number, expected: number, tol = TOL): boolean {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected))
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x
  }
}

function norm3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z)
}

function dist3(a: Vec3, b: Vec3): number {
  return norm3(sub3(a, b))
}

function normalizeLabel(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/['’]/g, "′")
}

function extractPoints3(doc: GeometryDocument): Map<string, Vec3> {
  const map = new Map<string, Vec3>()
  for (const prim of doc.primitives) {
    if (prim.type !== "point3") continue
    const label = normalizeLabel(prim.label)
    if (label && !map.has(label)) {
      map.set(label, { ...prim.position })
    }
  }
  return map
}

function extractPoints2(doc: GeometryDocument): Map<string, Vec3> {
  const map = new Map<string, Vec3>()
  for (const prim of doc.primitives) {
    if (prim.type !== "point") continue
    const label = normalizeLabel(prim.label)
    if (label && !map.has(label)) {
      map.set(label, { x: prim.x, y: prim.y, z: 0 })
    }
  }
  return map
}

function checkDist(pts: Map<string, Vec3>, aName: string, bName: string, expected: number, label = `|${aName}${bName}|=${expected.toFixed(4)}`): OracleCheck {
  const a = pts.get(aName)
  const b = pts.get(bName)
  if (!a || !b) {
    return { label, passed: false, detail: `缺少点 ${!a ? aName : ""}${!a && !b ? "、" : ""}${!b ? bName : ""}` }
  }
  const actual = dist3(a, b)
  return {
    label,
    passed: approx(actual, expected),
    detail: `actual=${actual.toFixed(4)}, expected=${expected.toFixed(4)}`
  }
}

function checkPerp(pts: Map<string, Vec3>, aName: string, bName: string, cName: string, dName: string, label = `${aName}${bName}⊥${cName}${dName}`): OracleCheck {
  const a = pts.get(aName)
  const b = pts.get(bName)
  const c = pts.get(cName)
  const d = pts.get(dName)
  if (!a || !b || !c || !d) {
    return { label, passed: false, detail: `缺少点用于判断垂直` }
  }
  const u = sub3(b, a)
  const v = sub3(d, c)
  const nu = norm3(u)
  const nv = norm3(v)
  if (nu < 1e-6 || nv < 1e-6) {
    return { label, passed: false, detail: `零向量退化` }
  }
  const cosAngle = Math.abs(dot3(u, v)) / (nu * nv)
  return {
    label,
    passed: cosAngle <= 0.02,
    detail: `|cos|=${cosAngle.toFixed(5)}`
  }
}

function checkPlanesPerp(
  pts: Map<string, Vec3>,
  p1: [string, string, string],
  p2: [string, string, string],
  label: string
): OracleCheck {
  const a1 = pts.get(p1[0])
  const b1 = pts.get(p1[1])
  const c1 = pts.get(p1[2])
  const a2 = pts.get(p2[0])
  const b2 = pts.get(p2[1])
  const c2 = pts.get(p2[2])
  if (!a1 || !b1 || !c1 || !a2 || !b2 || !c2) {
    return { label, passed: false, detail: "缺少确定平面的顶点" }
  }
  const n1 = cross3(sub3(b1, a1), sub3(c1, a1))
  const n2 = cross3(sub3(b2, a2), sub3(c2, a2))
  const l1 = norm3(n1)
  const l2 = norm3(n2)
  if (l1 < 1e-6 || l2 < 1e-6) {
    return { label, passed: false, detail: "平面三点共线退化" }
  }
  const cosAngle = Math.abs(dot3(n1, n2)) / (l1 * l2)
  return {
    label,
    passed: cosAngle <= 0.02,
    detail: `|cos(n1,n2)|=${cosAngle.toFixed(5)}`
  }
}

function findFoldedPoint(pts: Map<string, Vec3>, candidates: readonly string[]): string | null {
  for (const name of candidates) {
    if (pts.has(name)) return name
  }
  return null
}

function checkTangentLine(doc: GeometryDocument, x0: number, y0: number, expectedSlope: number): OracleCheck {
  for (const prim of doc.primitives) {
    if (prim.type === "tangent") {
      const ok = approx(prim.point.x, x0, 0.02) && approx(prim.point.y, y0, 0.02) && approx(prim.slope, expectedSlope, 0.05)
      return {
        label: `切线图元过 (${x0}, ${y0}) 且斜率=${expectedSlope}`,
        passed: ok,
        detail: `tangent point=(${prim.point.x.toFixed(3)}, ${prim.point.y.toFixed(3)}), slope=${prim.slope.toFixed(3)}`
      }
    }
  }
  for (const prim of doc.primitives) {
    if (prim.type === "line" || prim.type === "segment") {
      const dx = prim.b.x - prim.a.x
      const dy = prim.b.y - prim.a.y
      if (Math.abs(dx) < 1e-6) continue
      const slope = dy / dx
      const yAtX0 = prim.a.y + slope * (x0 - prim.a.x)
      if (approx(slope, expectedSlope, 0.05) && approx(yAtX0, y0, 0.05)) {
        return {
          label: `直线图元过 (${x0}, ${y0}) 且斜率=${expectedSlope}`,
          passed: true,
          detail: `${prim.type} slope=${slope.toFixed(3)}, y(${x0})=${yAtX0.toFixed(3)}`
        }
      }
    }
  }
  for (const prim of doc.primitives) {
    if (prim.type === "function") {
      const expr = prim.expression.replace(/\s+/g, "")
      if (/-2\*?x\+1|1-2\*?x/.test(expr)) {
        return {
          label: `切线函数表达式 y=-2x+1`,
          passed: true,
          detail: `function expression=${prim.expression}`
        }
      }
    }
  }
  return {
    label: `切线过 (${x0}, ${y0}) 且斜率=${expectedSlope}`,
    passed: false,
    detail: "候选图中未找到匹配的切线/直线图元"
  }
}

const GAOKAO_DS_LIVE_CASES: readonly GaokaoLiveCaseSpec[] = [
  {
    id: "GK-S01",
    family: "solid",
    source: "2024年新高考I卷 第17题",
    category: "立体几何：四棱锥与二面角求边长",
    workspace: "geometry3d",
    prompt: "在四棱锥 P-ABCD 中，PA⊥底面 ABCD，PA=AC=2，BC=1，AB=√3。（1）若 AD⊥PB，证明：AD∥平面 PBC；（2）若 AD⊥DC，且二面角 A-CP-D 的正弦值为 √42/7，求 AD，并在三维空间画出该四棱锥。",
    expectedAnswerChecks: [
      { label: "AD = √3 (≈1.732)", pattern: /√\s*3|\\sqrt\{?3\}?|1\.732/ }
    ],
    verifyGeometry: (doc) => {
      const pts = extractPoints3(doc)
      return [
        checkDist(pts, "P", "A", 2, "|PA|=2"),
        checkDist(pts, "A", "C", 2, "|AC|=2"),
        checkDist(pts, "B", "C", 1, "|BC|=1"),
        checkDist(pts, "A", "B", Math.sqrt(3), "|AB|=√3"),
        checkPerp(pts, "P", "A", "A", "B", "PA⊥AB"),
        checkPerp(pts, "P", "A", "A", "C", "PA⊥AC")
      ]
    }
  },
  {
    id: "GK-S02",
    family: "solid",
    source: "2024年新高考II卷 第17题",
    category: "立体几何：翻折四边形与二面角正弦值",
    workspace: "geometry3d",
    prompt: "平面四边形 ABCD 中，AB=8，CD=3，AD=5√3，∠ADC=90°，∠BAD=30°，点 E，F 满足 AE=2/5 AD，AF=1/2 AB，将 △AEF 沿 EF 对折至 △PEF，使得 PC=4√3。（1）证明：EF⊥PD；（2）求面 PCD 与面 PBF 所成的二面角的正弦值，并在三维空间画出翻折后的立体图形。",
    expectedAnswerChecks: [
      { label: "二面角正弦值 8/√65 或 8√65/65 (≈0.9923)", pattern: /8\s*\/\s*(?:√\s*65|\\sqrt\{?65\}?)|8\s*(?:√\s*65|\\sqrt\{?65\}?)\s*\/\s*65|\\frac\{8\s*\\sqrt\{?65\}?\}\{65\}|\\frac\{8\}\{\\sqrt\{?65\}?\}|0\.992[23]/ }
    ],
    verifyGeometry: (doc) => {
      const pts = extractPoints3(doc)
      return [
        checkDist(pts, "C", "D", 3, "|CD|=3"),
        checkDist(pts, "P", "C", 4 * Math.sqrt(3), "|PC|=4√3"),
        checkDist(pts, "E", "F", 2, "|EF|=2"),
        checkPerp(pts, "E", "F", "P", "D", "EF⊥PD")
      ]
    }
  },
  {
    id: "GK-S08",
    family: "solid",
    source: "2022年全国甲卷理科 第18题",
    category: "立体几何：等腰梯形底面四棱锥与线面角",
    workspace: "geometry3d",
    prompt: "在四棱锥 P-ABCD 中，PD⊥底面 ABCD，CD∥AB，AD=DC=CB=1，AB=2，DP=√3。（1）证明：BD⊥PA；（2）求 PD 与平面 PAB 所成角的正弦值，并在三维空间画出该四棱锥。",
    expectedAnswerChecks: [
      { label: "线面角正弦值 √5/5 或 1/√5 (≈0.4472)", pattern: /(?:√\s*5|\\sqrt\{?5\}?)\s*\/\s*5|\\frac\{\\sqrt\{?5\}?\}\{5\}|1\s*\/\s*(?:√\s*5|\\sqrt\{?5\}?)|\\frac\{1\}\{\\sqrt\{?5\}?\}|0\.4472/ }
    ],
    verifyGeometry: (doc) => {
      const pts = extractPoints3(doc)
      return [
        checkDist(pts, "P", "D", Math.sqrt(3), "|DP|=√3"),
        checkDist(pts, "A", "D", 1, "|AD|=1"),
        checkDist(pts, "D", "C", 1, "|DC|=1"),
        checkDist(pts, "C", "B", 1, "|CB|=1"),
        checkDist(pts, "A", "B", 2, "|AB|=2"),
        checkPerp(pts, "P", "D", "D", "A", "PD⊥DA"),
        checkPerp(pts, "B", "D", "P", "A", "BD⊥PA")
      ]
    }
  },
  {
    id: "GK-FOLD",
    family: "solid",
    source: "经典立体几何翻折题（矩形沿对角线直二面角翻折）",
    category: "立体几何：矩形沿对角线翻折使面面垂直",
    workspace: "geometry3d",
    prompt: "矩形 ABCD 中，AB=4，BC=2，沿对角线 AC 把 △ABC 折起至 △AB′C，使平面 AB′C ⊥ 平面 ACD。求折后线段 B′D 的长，并在三维空间画出翻折后的图形。",
    expectedAnswerChecks: [
      { label: "B′D = 2√85/5 或 √(68/5) (≈3.6878)", pattern: /2\s*(?:√\s*85|\\sqrt\{?85\}?)\s*\/\s*5|\\frac\{2\s*\\sqrt\{?85\}?\}\{5\}|(?:√|\\sqrt)\{?\s*\(?68\s*\/\s*5\)?\}?|(?:√|\\sqrt)\{?13\.6\}?|3\.6878|3\.688/ }
    ],
    verifyGeometry: (doc) => {
      const pts = extractPoints3(doc)
      const bFold = findFoldedPoint(pts, ["B′", "B1", "B₁", "P", "B"])
      if (!bFold) {
        return [{ label: "找到翻折顶点 B′", passed: false, detail: `3D 点集合=[${[...pts.keys()].join(",")}]` }]
      }
      return [
        checkDist(pts, "A", bFold, 4, `|A${bFold}|=4`),
        checkDist(pts, bFold, "C", 2, `|${bFold}C|=2`),
        checkDist(pts, "A", "D", 2, "|AD|=2"),
        checkDist(pts, "C", "D", 4, "|CD|=4"),
        checkDist(pts, bFold, "D", Math.sqrt(68 / 5), `|${bFold}D|=2√85/5`),
        checkPlanesPerp(pts, ["A", bFold, "C"], ["A", "C", "D"], `面A${bFold}C⊥面ACD`)
      ]
    }
  },
  {
    id: "GK-SPHERE",
    family: "solid",
    source: "2010年新课标全国卷 第10题（定长版 a=2）",
    category: "立体几何：正三棱柱与外接球",
    workspace: "geometry3d",
    prompt: "设直三棱柱 ABC-A₁B₁C₁ 的侧棱垂直于底面，所有棱长都为 2，顶点都在一个球面上。求该外接球的半径 R 与表面积 S，并在三维空间画出该直三棱柱及其外接球。",
    expectedAnswerChecks: [
      { label: "外接球半径 √21/3 或 √(7/3) (≈1.5275)", pattern: /(?:√\s*21|\\sqrt\{?21\}?)\s*\/\s*3|\\frac\{\\sqrt\{?21\}?\}\{3\}|(?:√|\\sqrt)\{?\s*\(?7\s*\/\s*3\)?\}?|1\.5275/ },
      { label: "外接球表面积 28π/3 (≈29.3215)", pattern: /28\s*(?:π|\\pi)\s*\/\s*3|\\frac\{28\s*\\pi\}\{3\}|\\frac\{28\}\{3\}\s*(?:π|\\pi)|29\.32/ }
    ],
    verifyGeometry: (doc) => {
      const spheres = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "sphere" }> => p.type === "sphere")
      const polyhedra = doc.primitives.filter((p) => p.type === "polyhedron3")
      const pts3 = doc.primitives.filter((p) => p.type === "point3")
      const expectedR = Math.sqrt(7 / 3)
      const matchedSphere = spheres.find((s) => approx(s.radius, expectedR, 0.02))
      return [
        {
          label: "包含三维多面体/三棱柱 (≥6 顶点)",
          passed: polyhedra.length > 0 || pts3.length >= 6,
          detail: `polyhedra=${polyhedra.length}, point3=${pts3.length}`
        },
        {
          label: `外接球半径 R=√(7/3)≈${expectedR.toFixed(4)}`,
          passed: matchedSphere !== undefined,
          detail: spheres.length === 0 ? "候选图中无 sphere 图元" : `spheres radii=[${spheres.map((s) => s.radius.toFixed(4)).join(", ")}]`
        }
      ]
    }
  },
  {
    id: "GK-PL01",
    family: "planar",
    source: "高考平面几何：三角形解算、中线与外接圆",
    category: "平面几何：△ABC 余弦定理、中线与外接圆",
    workspace: "conics",
    prompt: "在平面三角形 △ABC 中，AB = 4，AC = 3，∠BAC = 60°，点 D 为边 BC 的中点。（1）求边 BC 的长和中线 AD 的长；（2）求 △ABC 的面积与外接圆半径 R，并在平面上画出 △ABC、中点 D、中线 AD 及外接圆。",
    expectedAnswerChecks: [
      { label: "BC = √13 (≈3.6056)", pattern: /√\s*13|\\sqrt\{?13\}?|3\.605[56]/ },
      { label: "AD = √37/2 (≈3.0414)", pattern: /(?:√\s*37|\\sqrt\{?37\}?)\s*\/\s*2|\\frac\{\\sqrt\{?37\}?\}\{2\}|3\.041[34]/ },
      { label: "面积 3√3 (≈5.1962)", pattern: /3\s*(?:√\s*3|\\sqrt\{?3\}?)|5\.196/ },
      { label: "外接圆半径 √39/3 (≈2.0817)", pattern: /(?:√\s*39|\\sqrt\{?39\}?)\s*\/\s*3|\\frac\{\\sqrt\{?39\}?\}\{3\}|(?:√\s*13|\\sqrt\{?13\}?)\s*\/\s*(?:√\s*3|\\sqrt\{?3\}?)|2\.081[67]/ }
    ],
    verifyGeometry: (doc) => {
      const pts2 = extractPoints2(doc)
      const pts = pts2.size >= 4 ? pts2 : extractPoints3(doc)
      const circles2 = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "circle" }> => p.type === "circle")
      const circles3 = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "circle3" }> => p.type === "circle3")
      const allRadii = [...circles2.map((c) => c.radius), ...circles3.map((c) => c.radius)]
      const expectedR = Math.sqrt(39) / 3
      const matchedRadius = allRadii.find((r) => approx(r, expectedR, 0.02))
      return [
        checkDist(pts, "A", "B", 4, "|AB|=4"),
        checkDist(pts, "A", "C", 3, "|AC|=3"),
        checkDist(pts, "B", "C", Math.sqrt(13), "|BC|=√13"),
        checkDist(pts, "A", "D", Math.sqrt(37) / 2, "|AD|=√37/2"),
        {
          label: `外接圆半径 R=√39/3≈${expectedR.toFixed(4)}`,
          passed: matchedRadius !== undefined,
          detail: allRadii.length === 0 ? "无 circle/circle3 图元" : `radii=[${allRadii.map((r) => r.toFixed(4)).join(", ")}]`
        }
      ]
    }
  },
  {
    id: "GK-PL02",
    family: "planar",
    source: "2025年重庆金太阳联考 第4题 (JT-P09)",
    category: "平面解析几何：圆内最长弦与最短弦四边形面积",
    workspace: "conics",
    prompt: "在平面圆 M：x² + y² - 4x + 2y - 4 = 0 内，过原点 O(0, 0) 的最长弦和最短弦分别是 AC 和 BD，求四边形 ABCD 的面积，并在平面画出圆 M、圆心 M、原点 O 及弦 AC、BD。",
    expectedAnswerChecks: [
      { label: "四边形 ABCD 面积 12", pattern: /(?<!\d)12(?!\d)/ }
    ],
    verifyGeometry: (doc) => {
      const circles = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "circle" }> => p.type === "circle")
      const matched = circles.find(
        (c) => approx(c.center.x, 2, 0.02) && approx(c.center.y, -1, 0.02) && approx(c.radius, 3, 0.02)
      )
      return [
        {
          label: "圆 M 圆心 (2, -1) 且半径 r=3",
          passed: matched !== undefined,
          detail: circles.length === 0
            ? "无 circle 图元"
            : circles.map((c) => `center=(${c.center.x.toFixed(3)},${c.center.y.toFixed(3)}),r=${c.radius.toFixed(3)}`).join("; ")
        }
      ]
    }
  },
  {
    id: "GK-PL03",
    family: "planar",
    source: "2025年湖南一起考大联考 第19题 (JT-P06)",
    category: "平面解析几何：椭圆标准方程与焦点三角形面积",
    workspace: "conics",
    prompt: "已知 F₁，F₂ 是椭圆 C：x²/a² + y²/b² = 1 (a > b > 0) 的两个焦点，|F₁F₂| = 2，点 M(2, 2√5/5) 为椭圆 C 上一点。（1）求椭圆 C 的标准方程；（2）若 P 为椭圆 C 上一点，且 PF₁⊥PF₂，求 △F₁PF₂ 的面积，并在平面画出椭圆 C、焦点 F₁、F₂ 及点 M。",
    expectedAnswerChecks: [
      { label: "椭圆方程 x²/5 + y²/4 = 1", pattern: /(?:x(?:\^?2|²)\s*\/\s*5|\\frac\{x\^2\}\{5\})[\s\S]{0,12}(?:y(?:\^?2|²)\s*\/\s*4|\\frac\{y\^2\}\{4\})/ },
      { label: "判定 b=2>c=1 故不存在实数点 P 使 PF₁⊥PF₂", pattern: /无实数解|不存在|不可能|小于\s*90/ }
    ],
    verifyGeometry: (doc) => {
      const ellipses = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "ellipse" }> => p.type === "ellipse")
      const matched = ellipses.find(
        (e) => approx(e.center.x, 0, 0.02) && approx(e.center.y, 0, 0.02) && approx(e.radiusX, Math.sqrt(5), 0.02) && approx(e.radiusY, 2, 0.02)
      )
      return [
        {
          label: "椭圆中心 (0,0), a=√5≈2.2361, b=2",
          passed: matched !== undefined,
          detail: ellipses.length === 0
            ? "无 ellipse 图元"
            : ellipses.map((e) => `center=(${e.center.x.toFixed(3)},${e.center.y.toFixed(3)}),rx=${e.radiusX.toFixed(4)},ry=${e.radiusY.toFixed(4)}`).join("; ")
        }
      ]
    }
  },
  {
    id: "GK-PL04",
    family: "planar",
    source: "2022年全国甲卷理科 第14题 (GK-P08)",
    category: "平面解析几何：双曲线渐近线与圆相切",
    workspace: "conics",
    prompt: "若双曲线 y² - x²/m² = 1 (m > 0) 的渐近线与圆 x² + y² - 4y + 3 = 0 相切，求 m 的值，并在平面画出该双曲线、渐近线与圆。",
    expectedAnswerChecks: [
      { label: "m = √3/3 或 1/√3 (≈0.5774)", pattern: /(?:√\s*3|\\sqrt\{?3\}?)\s*\/\s*3|\\frac\{\\sqrt\{?3\}?\}\{3\}|1\s*\/\s*(?:√\s*3|\\sqrt\{?3\}?)|\\frac\{1\}\{\\sqrt\{?3\}?\}|0\.577[34]/ }
    ],
    verifyGeometry: (doc) => {
      const circles = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "circle" }> => p.type === "circle")
      const hyperbolas = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "hyperbola" }> => p.type === "hyperbola")
      const expectedM = Math.sqrt(3) / 3
      const matchedCircle = circles.find(
        (c) => approx(c.center.x, 0, 0.02) && approx(c.center.y, 2, 0.02) && approx(c.radius, 1, 0.02)
      )
      const matchedHyperbola = hyperbolas.find(
        (h) =>
          h.axis === "y" &&
          ((approx(h.radiusY, 1, 0.02) && approx(h.radiusX, expectedM, 0.02)) ||
            (approx(h.radiusX, 1, 0.02) && approx(h.radiusY, expectedM, 0.02)))
      )
      return [
        {
          label: "圆心 (0,2) 且半径 r=1",
          passed: matchedCircle !== undefined,
          detail: circles.length === 0
            ? "无 circle 图元"
            : circles.map((c) => `center=(${c.center.x.toFixed(3)},${c.center.y.toFixed(3)}),r=${c.radius.toFixed(3)}`).join("; ")
        },
        {
          label: `双曲线 axis=y, 半轴 1 与 √3/3≈${expectedM.toFixed(4)}`,
          passed: matchedHyperbola !== undefined,
          detail: hyperbolas.length === 0
            ? "无 hyperbola 图元"
            : hyperbolas.map((h) => `axis=${h.axis},rx=${h.radiusX.toFixed(4)},ry=${h.radiusY.toFixed(4)}`).join("; ")
        }
      ]
    }
  },
  {
    id: "GK-PL05",
    family: "planar",
    source: "2020年新课标I卷 第6题 (GK-P09)",
    category: "函数与导数：高次函数在定点处的切线方程",
    workspace: "conics",
    prompt: "求函数 f(x) = x⁴ - 2x³ 的图像在点 (1, f(1)) 处的切线方程，并在平面画出函数曲线、切点 (1, -1) 与切线。",
    expectedAnswerChecks: [
      { label: "切线方程 y = -2x + 1 或 2x + y - 1 = 0", pattern: /y\s*=\s*[-−]\s*2\s*\*?\s*x\s*\+\s*1|2\s*\*?\s*x\s*\+\s*y\s*[-−]\s*1\s*=\s*0/ }
    ],
    verifyGeometry: (doc) => {
      const fns = doc.primitives.filter((p): p is Extract<PrimitiveSpec, { type: "function" }> => p.type === "function")
      return [
        {
          label: "包含函数曲线图元 f(x)=x^4-2x^3",
          passed: fns.length > 0,
          detail: fns.length === 0 ? "无 function 图元" : `expressions=[${fns.map((f) => f.expression).join("; ")}]`
        },
        checkTangentLine(doc, 1, -1, -2)
      ]
    }
  }
]

function summarizeVerification(report: DiagramVerificationReport | undefined): Record<string, unknown> {
  if (!report) {
    return { present: false, status: "none", total: 0, passed: 0, failed: 0, unverified: 0, checks: [] }
  }
  const passed = report.checks.filter((c) => c.status === "passed").length
  const failed = report.checks.filter((c) => c.status === "failed").length
  const unverified = report.checks.filter((c) => c.status === "unverified").length
  return {
    present: true,
    status: report.status,
    total: report.checks.length,
    passed,
    failed,
    unverified,
    checks: report.checks.map((c) => ({
      kind: c.kind,
      status: c.status,
      sourceText: c.sourceText,
      reason: c.reason,
      ...(c.expected !== undefined ? { expected: c.expected } : {}),
      ...(c.actual !== undefined ? { actual: c.actual } : {})
    }))
  }
}

export async function runGaokaoDsLiveEval(target: string): Promise<Record<string, unknown>> {
  const startedAt = new Date().toISOString()
  const resolution = await resolveActiveProvider()
  if (!resolution.ok) {
    return {
      mode: "gaokao-ds-live",
      startedAt,
      reportTarget: target,
      providerResolution: { ok: false, code: resolution.code, detail: resolution.detail },
      cases: []
    }
  }

  let totalRequests = 0
  const caseResults: Array<Record<string, unknown>> = []

  for (const spec of GAOKAO_DS_LIVE_CASES) {
    const caseStart = Date.now()
    const runId = `gk-live-${spec.id}-${Date.now().toString(36)}`
    let workspace: WorkspaceId = spec.workspace
    const documents = new Map<WorkspaceId, GeometryDocument>()
    const currentDoc = () => {
      let doc = documents.get(workspace)
      if (!doc) {
        doc = createEmptyDocument(workspace)
        documents.set(workspace, doc)
      }
      return doc
    }

    const structuredEvents: ModelPlannerStructuredEvent[] = []
    const diagnostics: string[] = []
    const planner = createModelPlanner({
      intentMode: "ds_action",
      resolveProvider: async () => resolution,
      onDiagnostic: (line) => diagnostics.push(line),
      onStructuredDiagnostic: (ev) => structuredEvents.push(ev)
    })

    const initial = planRequestFor(spec.prompt, workspace, runId, currentDoc())
    const runtime = createAgentRuntime({
      readDocument: currentDoc,
      writeDocument: () => {
        throw new Error("live eval runtime never commits user canvas")
      },
      readSceneDocuments: () => {
        const doc = currentDoc()
        return [
          {
            handle: {
              ...initial.run.target,
              documentId: doc.metadata.id,
              workspace,
              epoch: `epoch:${doc.metadata.id}`,
              generation: doc.revision,
              contentHash: contentFingerprint(doc)
            },
            document: doc
          }
        ]
      },
      planner,
      budget: createBudget({ generation: 48, network: 48, tool: 200, actions_per_run: 240 }),
      requestedSkillIds: MODEL_PLANNER_SKILL_IDS,
      exportPreflight: { preflight: () => ({ error: "export is not measured in live gaokao eval" }) },
      projectId: "gaokao-live-eval",
      runId,
      conversationId: runId,
      prepare(plan) {
        const nextWs = planWorkspaceFor(plan) ?? workspace
        const switched = nextWs !== workspace
        workspace = nextWs
        currentDoc()
        return { ok: true, switched }
      }
    })

    let runError: string | null = null
    try {
      for await (const _event of runtime.coordinator.start({
        run: initial.run,
        userMessage: spec.prompt,
        promptVersion: SYSTEM_PROMPT_VERSION
      })) {
        // Consume coordinator stream until terminal phase
      }
    } catch (err) {
      runError = err instanceof Error ? err.message : String(err)
    }

    const phase = runtime.coordinator.phase()
    const draftId = runtime.draftId()
    const preview = draftId ? runtime.host.preview(draftId) : null
    const candidateDoc = preview && preview.ok ? preview.artifact.candidate : null
    const verification = preview && preview.ok ? preview.artifact.diagramVerification : undefined
    const certificate = preview && preview.ok ? preview.artifact.drawingCertificate : undefined
    const answerText = runtime.answer() ?? ""

    const requestsUsed = structuredEvents.filter((e) => e.kind === "request").length
    totalRequests += requestsUsed
    const actionEvents = structuredEvents.filter(
      (e): e is Extract<ModelPlannerStructuredEvent, { kind: "action" }> => e.kind === "action"
    )
    const toolCalls = actionEvents.map((a) => `${a.toolName}:${a.resultStatus}`)

    const matchedAnswers: string[] = []
    const missingAnswers: string[] = []
    for (const check of spec.expectedAnswerChecks) {
      if (check.pattern.test(answerText)) matchedAnswers.push(check.label)
      else missingAnswers.push(check.label)
    }

    const oracleChecks: OracleCheck[] = candidateDoc
      ? spec.verifyGeometry(candidateDoc)
      : [{ label: "生成候选几何图", passed: false, detail: "没有生成候选 GeometryDocument" }]
    const oraclePassed = oracleChecks.every((c) => c.passed)
    const deliveryOk = (phase === "awaiting_confirmation" || phase === "completed") && runError === null
    const answerOk = missingAnswers.length === 0 && answerText.trim().length > 0
    const engineVerificationOk = verification === undefined || verification.status !== "failed"

    caseResults.push({
      id: spec.id,
      family: spec.family,
      source: spec.source,
      category: spec.category,
      workspace,
      phase,
      deliveryOk,
      answerOk,
      oraclePassed,
      engineVerificationOk,
      passedAll: deliveryOk && answerOk && oraclePassed && engineVerificationOk,
      requestsUsed,
      toolCalls,
      primitiveCount: candidateDoc ? candidateDoc.primitives.length : 0,
      primitiveTypes: candidateDoc ? [...new Set(candidateDoc.primitives.map((p) => p.type))] : [],
      diagramVerification: summarizeVerification(verification),
      ...(certificate ? { drawingCertificateStatus: certificate.certificateStatus, drawingCertificateSummary: certificate.summary } : {}),
      oracleChecks,
      matchedAnswers,
      missingAnswers,
      answer: answerText,
      ...(runError ? { runError } : {}),
      ...(deliveryOk && answerOk && oraclePassed && engineVerificationOk ? {} : { recentDiagnostics: diagnostics.slice(-10) }),
      latencyMs: Date.now() - caseStart
    })
  }

  const passedAllCount = caseResults.filter((c) => c.passedAll === true).length
  const answerOkCount = caseResults.filter((c) => c.answerOk === true).length
  const oracleOkCount = caseResults.filter((c) => c.oraclePassed === true).length
  const solidCases = caseResults.filter((c) => c.family === "solid")
  const planarCases = caseResults.filter((c) => c.family === "planar")

  return {
    mode: "gaokao-ds-live",
    startedAt,
    completedAt: new Date().toISOString(),
    reportTarget: target,
    providerResolution: {
      ok: true,
      id: resolution.provider.id,
      modelId: resolution.provider.modelId,
      dialect: resolution.provider.dialect,
      capabilities: resolution.provider.capabilities
    },
    summary: {
      totalCases: GAOKAO_DS_LIVE_CASES.length,
      passedAllCases: passedAllCount,
      answerCorrectCases: answerOkCount,
      geometryOraclePassedCases: oracleOkCount,
      solidPassRate: `${solidCases.filter((c) => c.passedAll === true).length}/${solidCases.length}`,
      planarPassRate: `${planarCases.filter((c) => c.passedAll === true).length}/${planarCases.length}`,
      totalProviderRequests: totalRequests
    },
    cases: caseResults
  }
}
