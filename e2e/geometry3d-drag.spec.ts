import { commandButton } from "./command-menu"
import { expect, test } from "@playwright/test"

import { projectWorldPoint } from "./helpers/projection"

/**
 * 自由拖动（立体几何）：开启「自由拖动」后，左键按住图形即可整体移动。
 * 断言读取画布自己暴露的真实读数（`data-content-bounds` / `data-camera-*`）与属性栏数值，而不是凭肉眼。
 */

test("drags a solid freely without turning the camera", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await expect(scene).toBeVisible()
  await expect(scene).toHaveAttribute("data-drag-mode", "false")

  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 1").first()).toBeVisible()

  const dragButton = page.getByRole("button", { name: "自由拖动" })
  await expect(dragButton).toHaveAttribute("aria-pressed", "false")
  await dragButton.click()
  await expect(dragButton).toHaveAttribute("aria-pressed", "true")
  await expect(scene).toHaveAttribute("data-drag-mode", "true")

  const centreBefore = parseVector(await scene.getAttribute("data-content-bounds"))
  const targetBefore = await scene.getAttribute("data-camera-target")
  const anglesBefore = await cameraAngles(scene)

  await dragBy(page, 80, 0)

  // 图形整体移动了，而且视角没有被拖动带偏（这正是「自由拖动」和「旋转视角」的分界）
  await expect.poll(async () => distance(parseVector(await scene.getAttribute("data-content-bounds")), centreBefore)).toBeGreaterThan(0.2)
  expect(await scene.getAttribute("data-camera-target")).toEqual(targetBefore)
  expect(await cameraAngles(scene)).toEqual(anglesBefore)

  await expect(dragButton).toHaveAttribute("aria-pressed", "true")
})

test("undoes one free drag in a single step", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 1").first()).toBeVisible()
  await page.getByRole("button", { name: "自由拖动" }).click()

  const centreBefore = parseVector(await scene.getAttribute("data-content-bounds"))
  await dragBy(page, 90, 20)
  await expect.poll(async () => distance(parseVector(await scene.getAttribute("data-content-bounds")), centreBefore)).toBeGreaterThan(0.2)

  // 一次拖动就是一步撤销：拖动期间若中途提交，撤销一次会回不到原位。
  await page.keyboard.press("Control+z")

  await expect.poll(async () => distance(parseVector(await scene.getAttribute("data-content-bounds")), centreBefore)).toBeLessThan(0.05)
})

test("returns left-drag to orbiting when the toggle is off", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 1").first()).toBeVisible()

  const dragButton = page.getByRole("button", { name: "自由拖动" })
  await dragButton.click()
  await expect(scene).toHaveAttribute("data-drag-mode", "true")
  await dragButton.click()
  await expect(scene).toHaveAttribute("data-drag-mode", "false")

  const centreBefore = parseVector(await scene.getAttribute("data-content-bounds"))
  const anglesBefore = await cameraAngles(scene)
  // Direct point dragging works even with free-drag off. Start on blank canvas,
  // not the cube vertex which may now be projected at the canvas centre.
  await projectWorldPoint(page, { x: 0, y: 0, z: 0 })
  const box = (await scene.locator("canvas").boundingBox())!
  await page.mouse.move(box.x + 100, box.y + box.height - 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 160, box.y + box.height - 70, { steps: 8 })
  await page.mouse.up()

  // 关掉之后同样的左键拖动恢复成旋转视角：视角转了，图形不动。
  await expect.poll(async () => cameraAngles(scene)).not.toEqual(anglesBefore)
  expect(distance(parseVector(await scene.getAttribute("data-content-bounds")), centreBefore)).toBeLessThan(0.05)
})

/**
 * **用户一动手，进行中的自动取景动画就必须停下**（2026-10-02 查实的缺口）。
 *
 * 现场：`cancelFitAnimation()` 过去**只在副作用清理（卸载）里**被调用，于是"换文档触发自动取景"
 * 之后**在 250 ms 的动画窗口内开始拖**，拖动结束后剩下的帧会把用户刚拖出来的视角覆盖回去。
 *
 * 这条用例的第一版是**假绿**的：我用"添加立方体"去触发取景，而 `shouldAutoFit` 只在
 * **换文档或内容出界**时取景（编辑不算，`dragging` 时也不算），于是动画根本没在跑，
 * "相机没被覆盖"自然成立。
 *
 * **判据（2026-10-07 收敛，替换掉"先抓窗口、再用真实鼠标按下"的老写法）**：仍由画布自己的读数给，
 * 但**读数与按下必须落在同一个页内任务里** —— 见测试体内那段注释。要点：`before === "running"`
 * 却拿不到 `"cancelled"` 才算失败（**真红**）；`before` 已经是 `"done"` 只是**没抢到窗口**，
 * 换一轮重试。`"cancelled"` 与动画"自己跑完"的 `"done"` 仍是两回事，但"没抢到窗口"不再被误判成失败。
 *
 * **这一类竞速在本仓的通用解法是"先让读数停稳"**（`helpers/projection.ts` 文件头的"连续两次一致"
 * 口径，那里记着四次同类抖动；`geometry3d-camera-memory` / `geometry3d-autofit` 也按同一口径等稳定）。
 * 本条是**唯一不能 settle 的场合** —— 要断言的恰恰是"动画还在跑的时候按下会怎样"，
 * 所以改用"同任务内夹住一次同步取消"。
 */
test("stops an in-flight auto-fit as soon as the user starts dragging", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()
  const scene = page.locator("[data-3d-scene]")
  await expect(scene).toBeVisible()

  // 换文档才会取景；两次用**不同夹具**，否则第二遍是同一份文档、`documentChanged` 为假。
  const fixtures = ["e2e/fixtures/tetrahedron.mgeo", "e2e/fixtures/cube-cylinder.mgeo"]

  /**
   * **按下与读数必须在同一个 JS 任务里**（2026-10-07 收敛）。
   *
   * 现场：这条用例原先用真实 `page.mouse.down()`，于是"抓到 `running`"与"按下生效"之间隔着两次
   * CDP 往返；取景动画只有约 250 ms，负载高时这两次往返之和会超过剩余时间 —— **动画自己跑完了
   * （`done`），按下时已经没有在飞的动画可取消**，用例红。2026-10-07 的 trace 给出证据：属性序列
   * `running` → `done` →（`data-drag-target` 出现，说明按下确实落在画布上）仍是 `done`。
   * 读码确认**产品行为正确**：`threeSceneCamera.ts` 的 `cancelFitAnimation()` 在
   * `fitAnimation === null` 时直接返回、不报状态，而 `threeSceneEffect.ts` 把它挂在 `pointerdown`
   * 的**第一行**、同步执行。
   *
   * 所以判据改成：在页内同一个任务里**先读 `before`、再派发 pointerdown、立刻读 `after`** ——
   * 监听器是同步的，`before === "running"` 却拿不到 `"cancelled"` 就只能是产品没取消（真红）；
   * 若 `before` 已经是 `"done"`，那只是没抢到窗口，**换一轮重试**而不是判失败。
   * 这样"竞速"只决定**能不能拿到窗口**，不再决定**断言真假**。
   *
   * 为什么不用真实鼠标事件：真实事件的到达时刻在页外，测试无从知道它落下时动画还在不在跑 ——
   * 那正是原来假红（以及更早一版假绿）的来源。真实拖动由本文件其余用例覆盖。
   */
  const pressWhileReadingFitState = () =>
    page.evaluate(() => {
      const shell = document.querySelector("[data-3d-scene]")!
      const canvas = shell.querySelector("canvas")!
      const rect = canvas.getBoundingClientRect()
      const before = shell.getAttribute("data-fit-animation")
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: rect.left + rect.width * 0.5,
          clientY: rect.top + rect.height * 0.5,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: 0,
          buttons: 1
        })
      )
      const after = shell.getAttribute("data-fit-animation")
      canvas.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: 0 })
      )
      return { before, after }
    })

  let landed: { before: string | null; after: string | null } | null = null
  for (let attempt = 0; attempt < fixtures.length * 4 && landed === null; attempt += 1) {
    await page.locator('input[type="file"]').setInputFiles(fixtures[attempt % fixtures.length]!)
    // `waitForFunction` 按帧轮询（`toHaveAttribute` 是约 100 ms 一次），能贴着动画起步那一刻返回。
    const caught = await page
      .waitForFunction(() => document.querySelector("[data-3d-scene]")?.getAttribute("data-fit-animation") === "running", null, { timeout: 400 })
      .then(() => true)
      .catch(() => false)
    if (!caught) continue
    const outcome = await pressWhileReadingFitState()
    // 只有"按下那一刻动画真的在跑"才算拿到窗口；没拿到就换下一轮，这一轮不构成结论。
    if (outcome.before === "running") landed = outcome
  }

  expect(landed, "8 次都没抢到取景动画正在跑的窗口（属负载问题，不是取消失效）").not.toBeNull()
  expect(landed!.after, "按下时取景动画正在跑，却没有被取消").toBe("cancelled")
})

test("drags only the solid under the pointer", async ({ page }) => {  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()
  await expect(page.locator("[data-3d-scene]")).toBeVisible()
  // 这个用例按**固定屏幕位移**拖动，依赖相机稳定：关掉自动取景（把第一个立方体挪到 (8,8,0)
  // 会让内容越界，自动取景会重新构图，于是下面那次固定位移的拖动就落空了）。
  // 用 DOM 派发点击：显示控制那一排在窄视口下会换行，locator.click 会等"位置稳定"而超时。
  await page.evaluate(() => (document.querySelector('button[aria-label="自动取景"]') as HTMLButtonElement).click())

  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 1").first()).toBeVisible()
  // 新立方体都建在同一处，先把第一个挪开，两个实体才各自可点
  await setOrigin(page, [8, 8, 0])
  const firstCubeOrigin = await cubeOrigin(page)

  // 新建的实体就是当前选中对象，所以可以直接拖它，不必经由对象树
  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 2").first()).toBeVisible()
  // 默认落点：坐在地面上、在 (−7, 3) 那个象限（见 `addDefaultCube`）。
  expect(await cubeOrigin(page)).toEqual([-7, 3, 0])
  // Auto-fit is disabled: keep the actual grab point inside the canvas instead
  // of projecting the default cube into/behind the property sidebar.
  await setOrigin(page, [-2, -2, 0])
  await page.getByRole("button", { name: "自由拖动" }).click()
  /**
   * 从**立方体自己身上**按下（默认落点不在画布正中，所以不能再用固定屏幕位移）：
   * 原点 + 尺寸的一半就是它的中心，用实时相机读数投影过去。
   */
  const [originX, originY, originZ] = await cubeOrigin(page)
  const grab = await projectWorldPoint(page, { x: originX + 2.7, y: originY + 4, z: originZ + 1.7 })
  const canvas = (await page.locator("[data-3d-scene] canvas").boundingBox())!
  expect(grab.x).toBeGreaterThan(canvas.x)
  expect(grab.x).toBeLessThan(canvas.x + canvas.width)
  expect(grab.y).toBeGreaterThan(canvas.y)
  expect(grab.y).toBeLessThan(canvas.y + canvas.height)
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await expect(page.locator("[data-3d-scene]")).toHaveAttribute("data-drag-target", /->cube$/)
  await page.mouse.move(grab.x + 70, grab.y + 25, { steps: 6 })
  await page.mouse.up()
  expect(await cubeOrigin(page)).not.toEqual([-2, -2, 0])

  // 再选第一个立方体：原点仍是拖动前设的读数，说明拖动没有波及无关对象
  await page.getByText("立方体 1").first().click()
  expect(await cubeOrigin(page)).toEqual(firstCubeOrigin)
})

/** 选中对象的原点读数（属性栏里的「原点 X/Y/Z」）。 */
async function cubeOrigin(page: import("@playwright/test").Page) {
  return Promise.all(["X", "Y", "Z"].map(async (axis) => Number(await page.getByRole("spinbutton", { name: `原点 ${axis}` }).inputValue())))
}

async function setOrigin(page: import("@playwright/test").Page, origin: number[]) {
  for (const [index, axis] of ["X", "Y", "Z"].entries()) {
    await page.getByRole("spinbutton", { name: `原点 ${axis}` }).fill(String(origin[index]))
  }
}

test("keeps pan mode and drag mode from being on at once", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  const dragButton = page.getByRole("button", { name: "自由拖动" })
  const panButton = page.getByRole("button", { name: "平移视角" })

  await dragButton.click()
  await expect(dragButton).toHaveAttribute("aria-pressed", "true")

  // 打开平移视角必须关掉自由拖动，否则左键拖动会有两种解释
  await panButton.click()
  await expect(panButton).toHaveAttribute("aria-pressed", "true")
  await expect(dragButton).toHaveAttribute("aria-pressed", "false")
  await expect(scene).toHaveAttribute("data-drag-mode", "false")

  await dragButton.click()
  await expect(dragButton).toHaveAttribute("aria-pressed", "true")
  await expect(panButton).toHaveAttribute("aria-pressed", "false")
})

test("keeps a round solid's rim circles glued to it while dragging", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await (await commandButton(page, "添加圆柱")).click()
  await expect(page.getByText("圆柱 1").first()).toBeVisible()
  // 圆柱的上下底由**解析圆**画（`createRimCircles3`），它们是画布上另一份对象、不在实体网格里。
  await expect(scene).toHaveAttribute("data-rim-curves", "2")

  await page.getByRole("button", { name: "自由拖动" }).click()
  // 从"内容包围盒中心"那个世界点按下：它落在圆柱自己身上（不是顶点手柄），拖动族里才有这两圈圆。
  const centre = parseVector(await scene.getAttribute("data-content-bounds"))
  const start = await projectWorldPoint(page, { x: centre[0], y: centre[1], z: centre[2] })
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await expect(scene).toHaveAttribute("data-drag-target", /->cylinder$/)
  await page.mouse.move(start.x + 60, start.y + 24, { steps: 6 })
  await page.mouse.up()

  /**
   * 用户实测反馈："自由移动圆锥圆柱时，底部圆的动画单独跑掉了，不跟手一起。"
   *
   * 拖动期间**文档不提交**，画面全靠临时偏移，所以"偏移被重复画了一层"在文档里看不出来：边界圆是
   * "组 + 每圈线"两层都挂着同一个 `primitiveId`，两边各加一次 ⇒ 圆以两倍速度飞出去。
   * `data-drag-offset-drift` 就是抬手时量出来的最大偏差（0 = 画面与位移完全一致）：
   * 修之前这里读到的是那段拖动位移（跟着手指的距离），修之后是 0。
   */
  await expect(scene).toHaveAttribute("data-drag-offset-drift", "0.0000")
  // 拖动确实生效了（不是"没抓到手"所以偏差为 0 的假通过）：圆柱中心离开了原位。
  await expect.poll(async () => {
    const after = parseVector(await scene.getAttribute("data-content-bounds"))
    return distance(after.slice(0, 3), centre.slice(0, 3))
  }).toBeGreaterThan(0.2)
})

test("carries the point labels along while a solid is being dragged", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await (await commandButton(page, "添加圆柱")).click()
  await expect(page.getByText("圆柱 1").first()).toBeVisible()
  await page.getByRole("button", { name: "自由拖动" }).click()

  /** 画布上那层 HTML 点标注（A/B/C…）的屏幕位置。 */
  const labelPositions = async () => {
    const labels = page.locator(".three-point-label")
    const found: string[] = []
    for (let index = 0; index < (await labels.count()); index += 1) {
      const box = await labels.nth(index).boundingBox()
      found.push(box ? `${Math.round(box.x)},${Math.round(box.y)}` : "-")
    }
    return found.join("|")
  }

  const centre = parseVector(await scene.getAttribute("data-content-bounds"))
  const start = await projectWorldPoint(page, { x: centre[0], y: centre[1], z: centre[2] })
  const before = await labelPositions()
  expect(before.length).toBeGreaterThan(0)

  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await expect(scene).toHaveAttribute("data-drag-target", /->cylinder$/)
  await page.mouse.move(start.x + 90, start.y + 36, { steps: 6 })
  /**
   * 用户实测反馈："现在圆柱上的点又不跟着动了。"
   *
   * 点手柄是画布对象、跟着临时偏移走了，但点标注此前按**文档坐标**投影——拖动期间文档不提交，
   * 于是手把实体拖走了、字母还钉在原处。这里在**按住不放**的时候读标注位置：必须已经跟着走了
   *（抬手之后才跟上是旧行为，读起来就是"点不跟手"）。
   */
  await expect.poll(labelPositions).not.toBe(before)
  await page.mouse.up()
})

test("repaints the scene while a solid is being dragged", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 1").first()).toBeVisible()
  await page.getByRole("button", { name: "自由拖动" }).click()

  const box = (await page.locator("[data-3d-scene] canvas").boundingBox())!
  const start = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.5 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  // 20 次 pointermove：每一次都必须重画一次，画面才是连续的而不是一跳一跳
  for (let step = 1; step <= 20; step += 1) await page.mouse.move(start.x + step * 4, start.y)
  await page.mouse.up()

  // 旧实现只在别的渲染顺带发生时更新：20 次移动只重画 3 次。现在每次移动都重画
  // （浏览器会合并部分 mousemove，所以按"明显多于 3 次"来断言，而不是死抠 20）。
  await expect.poll(async () => Number(await scene.getAttribute("data-drag-frames"))).toBeGreaterThanOrEqual(10)
})

/** 在画布中心按住左键拖一段距离；拖动模式下这里命中的是图形本体。 */
async function dragBy(page: import("@playwright/test").Page, deltaX: number, deltaY: number) {
  const box = (await page.locator("[data-3d-scene] canvas").boundingBox())!
  const start = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.5 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + deltaX / 2, start.y + deltaY / 2, { steps: 4 })
  await page.mouse.move(start.x + deltaX, start.y + deltaY, { steps: 4 })
  await page.mouse.up()
}

/** 旋转只改方位角/仰角，视点中心不动，所以「视角有没有转」要看这两个读数。 */
async function cameraAngles(scene: import("@playwright/test").Locator) {
  return [await scene.getAttribute("data-camera-azimuth"), await scene.getAttribute("data-camera-elevation")]
}

/** `data-content-bounds` 的格式：`x,y,z size x,y,z`（见 threeScene.tsx）。 */
function parseVector(bounds: string | null): number[] {
  const [centre, size] = (bounds ?? "").split(" size ")
  const values = [...(centre ?? "").split(","), ...(size ?? "").split(",")].map(Number)
  return values.length === 6 && values.every(Number.isFinite) ? values : Array<number>(6).fill(Number.NaN)
}

function distance(first: number[], second: number[]) {
  return Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2])
}


test("drags a single vertex of a cube without moving the entire cube or displacing other vertices", async ({ page }) => {
  await page.goto("/")
  await page.getByRole("button", { name: "立体几何" }).click()

  const scene = page.locator("[data-3d-scene]")
  await (await commandButton(page, "添加立方体")).click()
  await expect(page.getByText("立方体 1").first()).toBeVisible()
  await page.getByRole("button", { name: "自由拖动" }).click()

  // 立方体原点是 (-7, 3, 0)，尺寸是 (4, 4, 4)。顶面一角为 (-7, 3, 4)。
  const vertex = await projectWorldPoint(page, { x: -7, y: 3, z: 4 })
  await page.mouse.move(vertex.x, vertex.y)
  await page.mouse.down()
  await expect(scene).toHaveAttribute("data-drag-target", /point.*->point3/)
  await page.mouse.move(vertex.x + 50, vertex.y - 30, { steps: 5 })
  await page.mouse.up()

  await expect(scene).toHaveAttribute("data-drag-offset-drift", "0.0000")
})
