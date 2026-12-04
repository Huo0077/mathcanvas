import { createEmptyDocument } from "@draw/dsl"
import { recomputeDerivedObjects } from "@draw/scene-graph"
import { describe, expect, it } from "vitest"

import { DRAWING_INK } from "../primitiveStyle"
import { WORLD_BOUNDS, WORLD_SCALE, worldToSvg, rayToViewport } from "../viewport"
import { exportCsv, exportSvg } from "./exporters"

describe("document exporters", () => {
  it("exports visible geometry as standalone SVG", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [
      { id: "point-1", type: "point", x: 2, y: 1, label: "测试点" },
      { id: "line-1", type: "line", a: { x: -1, y: 0 }, b: { x: 1, y: 2 } },
      { id: "hidden", type: "point", x: 0, y: 0, visible: false }
    ]

    const svg = exportSvg(document)

    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"')
    // 点的默认色仍走 `fillFor`（点用描边色填充）；颜色本身由 `primitiveStyle` 定义，
    // 这里不重复钉具体色值 —— 换配色时不该让导出的结构用例跟着一起改。
    expect(svg).toMatch(/<circle[^>]*fill="#[0-9a-f]{6}"/i)
    // 样式仍然走 `svgStyleFor`：这里的点用**自己的**描边色填充（`fillFor` 对点返回描边色）。
    expect(svg).toContain('fill="#2f4a68"')
    expect(svg).not.toContain("var(--color-")
    expect(svg).not.toContain('cx="400" cy="320" r="6"')
  })

  /**
   * 画布内的文字（点注记 P1 / 标签）导出时必须是**具体色值**：`.svg` 是一份独立文件，
   * 没有 `:root` 令牌可以继承，写 `var(--color-drawing-ink)` 导出出去就是"没有颜色"。
   */
  it("writes annotation text with a concrete colour instead of a CSS variable", () => {
    const document = createEmptyDocument("conics")
    document.primitives = [{ id: "point-1", type: "point", x: 1, y: 1, label: "P1" }]
    document.annotations = [{ id: "annotation-1", target: "point-1", text: "P1" }]

    const svg = exportSvg(document)

    expect(svg).toContain(`fill="${DRAWING_INK}"`)
    expect(svg).toContain("STIX Two Text")
    expect(svg).not.toContain("Cambria Math")
    expect(svg).toContain('paint-order="stroke"')
    expect(svg).not.toContain("var(--color-")
  })

  /**
   * 体检发现的真缺陷：导出侧的 `viewportRay` 自己重写了一遍射线裁剪，并且把 x 方向的限位写反了
   *（`unit.x > 0` 却用 `minX`），于是"从左侧向右射出的射线"在导出文件里停在左边缘，
   * 而画布上它是横穿视口的。导出必须复用画布那份 `rayToViewport`。
   */
  it("clips an exported ray with the same viewport rule as the canvas", () => {
    const document = createEmptyDocument("calculus")
    const ray = { id: "ray-1", type: "ray" as const, a: { x: -20, y: 0 }, b: { x: -19, y: 0 } }
    document.primitives = [ray]

    const shared = rayToViewport(ray, WORLD_BOUNDS)
    // 画布上：向右的射线要一直画到视口右边界。
    expect(shared.b.x).toBeCloseTo(WORLD_BOUNDS.maxX, 9)
    const expectedX2 = worldToSvg({ x: shared.b.x, y: 0 }).x

    const svg = exportSvg(document)
    const start = worldToSvg({ x: ray.a.x, y: 0 })
    // 起点在视口之外（x = -20），网格线不会从那里出发，所以这一段必然是这条射线。
    const rayFragment = svg.split("<line").find((fragment) => fragment.startsWith(` x1="${start.x}" y1="${start.y}"`))

    expect(rayFragment, "the exported ray segment is missing").toBeDefined()
    // 旧实现在这里画到左边界（x2 ≈ 0），画布与导出因此不一致。
    expect(rayFragment).toContain(`x2="${expectedX2}"`)
  })

  it("exports a sphere's numeric truth without leaking a 3D surface into planar SVG", () => {
    const document = createEmptyDocument("geometry3d")
    document.primitives = [{ id: "sphere-1", type: "sphere", center: { x: 1, y: 2, z: 3 }, radius: 5, label: "球 S" }]

    const csv = exportCsv(document)
    expect(csv).toContain('""center""')
    expect(csv).toContain('""radius"":5')
    expect(csv).not.toContain('""type""') // data column is centre/radius, not a second whole primitive
    expect(exportSvg(document)).not.toContain('id="sphere-1"') // planar SVG is not a fake 3D sphere projection
  })

  it("exports primitive metadata and escaped CSV data", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [{ id: "point-1", type: "point", x: 2, y: 1, label: '点, "A"' }]

    const csv = exportCsv(document)

    expect(csv).toContain("id,type,label,visible,locked,data")
    expect(csv).toContain('point-1,point,"点, ""A""",true,false')
    expect(csv).toContain('"{""x"":2,""y"":1}"')
  })

  /**
   * 体检发现的真缺陷：CSV 带中文标签却没有 BOM。Excel（Windows）会按本地 ANSI 解码，
   * 打开就是乱码——这正是"导出 CSV 给同事看"最常见的用法。
   */
  it("starts the CSV with a byte-order mark so spreadsheet apps read Chinese labels correctly", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [{ id: "point-1", type: "point", x: 2, y: 1, label: "测试点" }]

    expect(exportCsv(document).startsWith("\uFEFF")).toBe(true)
  })

  it("exports point-driven 3D data without presentation fields", () => {
    const document = createEmptyDocument("geometry3d")
    document.primitives = [{ id: "point3-1", type: "point3", position: { x: 1, y: 2, z: 3 }, binding: { kind: "free" }, label: "A", visible: false }]

    const csv = exportCsv(document)

    expect(csv).toContain("point3-1,point3,A,false,false")
    expect(csv).toContain('"{""position"":{""x"":1,""y"":2,""z"":3},""binding"":{""kind"":""free""}}"')
    expect(csv).not.toContain('"label":"A"')
  })

  it("exports sections with their classification and measurements as their own rows", () => {
    const document = createEmptyDocument("geometry3d")
    document.primitives = [
      { id: "solid-1", type: "polyhedron3", vertexIds: ["a", "b", "c", "d"], edgeIds: ["e1", "e2", "e3", "e4", "e5", "e6"], faceIds: ["f1", "f2", "f3", "f4"] },
      { id: "section-1", type: "section", sourceId: "solid-1", plane: { normal: { x: 0, y: 0, z: 1 }, constant: 0 }, points: [{ x: 0, y: 0, z: 0 }], classification: "point", status: "approximate" }
    ]
    document.measurements = [{ id: "measurement3-1", kind: "measurement3", sourceIds: ["f1", "f2"], metric: "dihedral", dihedralKind: "exterior", value: 60, unit: "°", precision: "numeric-approximation", status: "valid", explanation: "以公共棱为轴计算。" }]

    const csv = exportCsv(document)

    expect(csv).toContain('""classification"":""point""')
    expect(csv).toContain("measurement3-1,measurement3,二面角外角,true,false")
    expect(csv).toContain('""value"":60,""unit"":""°""')
  })

  it("uses the canvas scale when exporting circles and true ellipse elements", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [
      { id: "circle-1", type: "circle", center: { x: 0, y: 0 }, radius: 1 },
      { id: "ellipse-1", type: "ellipse", center: { x: 0, y: 0 }, radiusX: 1, radiusY: 1 }
    ]

    const svg = exportSvg(document)

    expect(svg).toMatch(/<circle[^>]+r="33\.333333333333[0-9]+"/)
    // 行为**有意改变**，这一片要交付的就是它：旧断言是 `not.toContain("<ellipse")`，
    // 它把"椭圆导出成 160 段折线（近似）"钉成了正确行为。SVG 的 `<ellipse>` 能精确表示椭圆，
    // 所以要求现在反过来——导出里必须出现真曲线元素。圆本身仍是 `<circle>`（上一条断言守着）。
    expect(svg).toContain("<ellipse")
  })

  /**
   * 用户的原话："我不要一个逼近的圆，我需要一个真的圆。"
   *
   * 旧实现把椭圆交给 `sampleEllipse(primitive, 160)` 再写成 `<polyline>`：160 段弦在默认缩放下
   * 看着像椭圆，放大就是多边形。SVG 的 `<ellipse>` 能**精确**表示（可旋转的）椭圆，
   * 因此这里不该有任何采样：`cx/cy` 走画布同一套坐标映射，`rx/ry` 走同一个比例尺。
   */
  it("exports an ellipse as a true SVG ellipse element", () => {
    const document = createEmptyDocument("calculus")
    const ellipse = { id: "ellipse-1", type: "ellipse" as const, center: { x: 2, y: -1 }, radiusX: 3, radiusY: 2 }
    document.primitives = [ellipse]

    const svg = exportSvg(document)

    const expectedCx = worldToSvg({ x: ellipse.center.x, y: 0 }).x
    const expectedCy = worldToSvg({ x: 0, y: ellipse.center.y }).y
    expect(svg).toContain(`<ellipse cx="${expectedCx}" cy="${expectedCy}" rx="${ellipse.radiusX * WORLD_SCALE}" ry="${ellipse.radiusY * WORLD_SCALE}"`)
    // 样式仍然走 `svgStyleFor`，与圆/弧一致（这里只钉"用的是椭圆自己的默认描边色"，
    // 具体色值由 `primitiveStyle` 定义 —— 换配色不该让导出的结构用例跟着改）。
    expect(svg).toMatch(/<ellipse[^>]*stroke="#[0-9a-f]{6}"/i)
    // 真曲线不是采样曲线：这份文档里不该再有折线。
    expect(svg).not.toContain("<polyline")
  })

  it("rotates the exported ellipse by the document rotation in degrees", () => {
    const document = createEmptyDocument("calculus")
    const ellipse = { id: "ellipse-1", type: "ellipse" as const, center: { x: 1, y: 2 }, radiusX: 3, radiusY: 2, rotation: Math.PI / 4 }
    document.primitives = [ellipse]

    const svg = exportSvg(document)

    // 文档里的 `rotation` 是弧度，SVG 的 `rotate()` 吃角度；屏幕坐标顺时针为正，
    // 恰好等于世界坐标的逆时针为正，所以直接换算、不需要取负。
    const degrees = (ellipse.rotation * 180) / Math.PI
    const expectedCx = worldToSvg({ x: ellipse.center.x, y: 0 }).x
    const expectedCy = worldToSvg({ x: 0, y: ellipse.center.y }).y
    expect(svg).toContain(`transform="rotate(${degrees} ${expectedCx} ${expectedCy})"`)
    // 双保险：角度确实是 45°（而不是随手写死的常数）。
    expect(Number(svg.match(/transform="rotate\(([-0-9.]+) /)?.[1])).toBeCloseTo(45, 9)
  })

  it("omits the rotation transform on an unrotated ellipse", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [{ id: "ellipse-1", type: "ellipse", center: { x: 0, y: 0 }, radiusX: 2, radiusY: 1 }]

    const element = exportSvg(document).match(/<ellipse[^>]*\/>/)?.[0]

    expect(element, "the exported ellipse element is missing").toBeDefined()
    expect(element).not.toContain("transform")
  })

  /**
   * 诚实的边界：SVG 没有圆锥曲线元素。`<path>` 的 `A` 命令画的是**圆弧**，
   * 画不出抛物线或双曲线，所以这两种曲线继续用采样折线导出——
   * 宁可承认它是逼近，也不要假装精确。
   */
  it("keeps parabola and hyperbola branches as polylines because SVG has no conic element", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [
      { id: "parabola-1", type: "parabola", vertex: { x: 0, y: 0 }, focalParameter: 2, axis: "x" },
      { id: "hyperbola-1", type: "hyperbola", center: { x: 0, y: 0 }, radiusX: 2, radiusY: 1, axis: "x" }
    ]

    const svg = exportSvg(document)

    // 抛物线 1 条 + 双曲线 2 支 = 3 条折线，且一个 `<ellipse>` 都不该有。
    expect(svg.match(/<polyline/g)).toHaveLength(3)
    expect(svg).not.toContain("<ellipse")
  })

  it("exports visible annotations at their anchored positions", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [{ id: "point-1", type: "point", x: 2, y: 1 }]
    document.annotations = [{ id: "annotation-1", text: "A", anchor: { kind: "primitive", primitiveId: "point-1", feature: "point" }, offset: { x: 0.25, y: 0.25 } }]

    const svg = exportSvg(document)

    expect(svg).toContain('data-annotation-id="annotation-1"')
    expect(svg).toContain(">A</text>")
  })

  it("keeps function branches separate around undefined values", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [{ id: "function-1", type: "function", expression: "1/x", domain: [-1, 1], samples: 128 }]

    expect(exportSvg(document).match(/<polyline/g)).toHaveLength(2)
  })

  /**
   * 绕定点旋转的曲线导出的是**放置之后**的几何。
   *
   * 导出器读的就是 store 里那份文档，而 `applyOperation` 末尾会重算，所以放置已经烧进 `center`；
   * 这条测试把"导出与画布一致"钉住（否则导出的会是没转过的那个圆）。
   */
  it("exports a curve at its placed position after rotating about a fixed point", () => {
    const document = createEmptyDocument("conics")
    document.primitives = [
      { id: "circle-1", type: "circle", center: { x: 0, y: 0 }, radius: 3, rotationAbout: { pivot: { kind: "coordinate", x: 3, y: 0 }, angle: Math.PI / 2, baseCenter: { x: 0, y: 0 } } }
    ]

    const placed = recomputeDerivedObjects(document).primitives[0]
    if (placed?.type !== "circle") throw new Error("expected a circle")
    // 重算把放置算进了 `center`：圆心从 (0,0) 转到 (3,-3)。
    expect(placed.center.x).toBeCloseTo(3, 9)
    expect(placed.center.y).toBeCloseTo(-3, 9)

    // 导出用的是重算后的文档，所以圆画在放置后的位置。
    const svg = exportSvg(recomputeDerivedObjects(document))
    // 半径按画布比例换算（见 "uses the canvas scale when exporting circles"）。
    expect(svg).toContain(`r="${(3 * 100 / 3).toString()}"`)
    /**
     * 定点在导出图里"过不过"，用导出器自己那套换算来判断：
     * `cx` / `cy` 里带着视口平移与 Y 翻转，手写一个期望值只会把测试写死成实现细节。
     */
    const circle = /<circle[^>]+cx="([-\d.]+)"[^>]+cy="([-\d.]+)"[^>]+r="([-\d.]+)"/.exec(svg)
    expect(circle).not.toBeNull()
    const [centerX, centerY, radius] = [Number(circle![1]), Number(circle![2]), Number(circle![3])]
    const pivot = worldToSvg({ x: 3, y: 0 })
    expect(Math.hypot(centerX - pivot.x, centerY - pivot.y)).toBeCloseTo(radius, 9)
  })
})


describe("R06 CSV formula-injection protection", () => {
  it("prefixes untrusted formula-shaped text while preserving numbers and booleans", async () => {
    const { csvCell } = await import("./exporters")

    expect(csvCell("=1+1")).toBe("'=1+1")
    expect(csvCell("+SUM(1,1)")).toBe("\"'+SUM(1,1)\"")
    expect(csvCell(" \t@command")).toBe("' \t@command")
    expect(csvCell("\t=1+1")).toBe("'\t=1+1")
    expect(csvCell("\n=1+1")).toBe("\"'\n=1+1\"")
    expect(csvCell("-2")).toBe("'-2")
    expect(csvCell(-2)).toBe("-2")
    expect(csvCell(true)).toBe("true")
    expect(csvCell('点, "A"')).toBe('"点, ""A"""')
  })

  it("applies text protection to every string field, including ids and labels", () => {
    const document = createEmptyDocument("calculus")
    document.primitives = [
      { id: "=1+1", type: "point", x: 1, y: 2, label: "=HYPERLINK(\"https://example.invalid\",\"open\")" },
      { id: "tab", type: "point", x: 0, y: 0, label: "\t=1+1" }
    ]

    const csv = exportCsv(document)

    expect(csv).toContain("'=1+1")
    expect(csv).toContain("'=HYPERLINK")
    expect(csv).toContain("'\t=1+1")
    expect(csv).not.toContain(",=1+1")
  })

  it("protects formula-shaped measurement ids while keeping numeric negative values unprefixed", () => {
    const document = createEmptyDocument("geometry3d")
    document.primitives = [{ id: "pt", type: "point", x: -2, y: 3, label: "P" }]
    document.measurements = [
      { id: "=CMD()", kind: "measurement3", sourceIds: ["pt"], metric: "distance", value: -2, unit: "cm", precision: "exact-input", status: "valid", explanation: "signed" }
    ]

    const csv = exportCsv(document)

    expect(csv).toContain("'=CMD(),measurement3")
    expect(csv).toContain('""x"":-2')
    expect(csv).toContain('""value"":-2')
  })
})
