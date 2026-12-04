/**
 * EDA 级多网络避障正交布线引擎（8px 统一网格 + Binary-Heap A*）：
 * 1. 零器件穿透：所有逻辑门与输入/输出端子包围盒及外圈安全区设为高阻挡；
 * 2. 零异网叠线：按 8px 单元边精确登记所属信号网络（fromNodeId），不同网络共线重叠施加极高惩罚，自动分配到相邻平行轨道；
 * 3. 零假 T 接触：不同网络仅允许 90° 垂直十字穿越，禁止在异网占据的格点上拐弯或 T 型相碰；
 * 4. 同网共享主干：同一输出端扇出的多条导线可低成本共享干线，并在分叉处自动生成规范焊点（●）。
 */

import {
  getInputPinPos,
  getOutputPinPos,
  nodeMetrics,
  type CircuitEdge,
  type CircuitGraph,
  type CircuitNode,
  type Point2
} from "./circuitGraph"

export interface ObstacleRect {
  nodeId: string
  left: number
  right: number
  top: number
  bottom: number
}

const GRID_STEP = 8
const OBSTACLE_PAD = 8
const MARGIN_CELLS = 7

// 代价权重（按 1px = 1 单位标定）
const BEND_COST = 36
const CROSSING_COST = 18
const SAME_NET_EDGE_FACTOR = 0.35
const DIFF_NET_COLLINEAR_PENALTY = 30_000
const DIFF_NET_CORNER_PENALTY = 15_000
const OBSTACLE_PENALTY = 90_000

export function buildNodeObstacles(nodes: readonly CircuitNode[], pad = OBSTACLE_PAD): ObstacleRect[] {
  return nodes.map((n) => {
    const m = nodeMetrics(n)
    return {
      nodeId: n.id,
      left: n.x - pad,
      right: n.x + m.width + pad,
      top: n.y - pad,
      bottom: n.y + m.height + pad
    }
  })
}

/** 检测水平或垂直线段是否严格穿过矩形内部（仅端点落在边界上不视为穿透）。 */
export function segmentIntersectsRect(a: Point2, b: Point2, rect: ObstacleRect): boolean {
  const minX = Math.min(a.x, b.x)
  const maxX = Math.max(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxY = Math.max(a.y, b.y)

  if (Math.abs(a.y - b.y) < 1e-6) {
    const y = a.y
    if (y <= rect.top || y >= rect.bottom) return false
    return maxX > rect.left && minX < rect.right
  }
  if (Math.abs(a.x - b.x) < 1e-6) {
    const x = a.x
    if (x <= rect.left || x >= rect.right) return false
    return maxY > rect.top && minY < rect.bottom
  }
  return maxX > rect.left && minX < rect.right && maxY > rect.top && minY < rect.bottom
}

/** 检测两条正交线段是否存在非零长度的共线重叠（用于测试校验与直通快速判定）。 */
export function segmentsCollinearlyOverlap(a1: Point2, a2: Point2, b1: Point2, b2: Point2): boolean {
  const aHoriz = Math.abs(a1.y - a2.y) < 1e-6
  const bHoriz = Math.abs(b1.y - b2.y) < 1e-6
  if (aHoriz && bHoriz && Math.abs(a1.y - b1.y) < 1e-6) {
    const lo = Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x))
    const hi = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x))
    return hi - lo > 0.5
  }
  const aVert = Math.abs(a1.x - a2.x) < 1e-6
  const bVert = Math.abs(b1.x - b2.x) < 1e-6
  if (aVert && bVert && Math.abs(a1.x - b1.x) < 1e-6) {
    const lo = Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y))
    const hi = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y))
    return hi - lo > 0.5
  }
  return false
}

function simplifyOrthogonalPath(pts: Point2[]): Point2[] {
  if (pts.length <= 2) return pts
  const dedup: Point2[] = [pts[0]]
  for (let i = 1; i < pts.length; i += 1) {
    const prev = dedup[dedup.length - 1]
    if (Math.abs(pts[i].x - prev.x) > 0.5 || Math.abs(pts[i].y - prev.y) > 0.5) {
      dedup.push(pts[i])
    }
  }
  if (dedup.length <= 2) return dedup
  const out: Point2[] = [dedup[0]]
  for (let i = 1; i < dedup.length - 1; i += 1) {
    const prev = out[out.length - 1]
    const cur = dedup[i]
    const next = dedup[i + 1]
    const sameX = Math.abs(prev.x - cur.x) < 0.5 && Math.abs(cur.x - next.x) < 0.5
    const sameY = Math.abs(prev.y - cur.y) < 0.5 && Math.abs(cur.y - next.y) < 0.5
    if (!sameX && !sameY) out.push(cur)
  }
  out.push(dedup[dedup.length - 1])
  return out
}

// 轻量二进制最小堆（零外部依赖，A* 毫秒级完成）
class MinHeap {
  private keys: number[] = []
  private priorities: number[] = []

  get size(): number {
    return this.keys.length
  }

  push(key: number, priority: number): void {
    let i = this.keys.length
    this.keys.push(key)
    this.priorities.push(priority)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.priorities[p] <= priority) break
      this.keys[i] = this.keys[p]
      this.priorities[i] = this.priorities[p]
      i = p
    }
    this.keys[i] = key
    this.priorities[i] = priority
  }

  pop(): number {
    const top = this.keys[0]
    const lastKey = this.keys.pop()!
    const lastPri = this.priorities.pop()!
    const n = this.keys.length
    if (n > 0) {
      let i = 0
      while (true) {
        const l = (i << 1) + 1
        const r = l + 1
        let smallest = i
        if (l < n && this.priorities[l] < (smallest === i ? lastPri : this.priorities[smallest])) {
          smallest = l
        }
        if (r < n && this.priorities[r] < (smallest === i ? lastPri : this.priorities[smallest])) {
          smallest = r
        }
        if (smallest === i) break
        this.keys[i] = this.keys[smallest]
        this.priorities[i] = this.priorities[smallest]
        i = smallest
      }
      this.keys[i] = lastKey
      this.priorities[i] = lastPri
    }
    return top
  }
}

export function routeAllCircuitEdges(graph: CircuitGraph): Map<string, Point2[]> {
  const routes = new Map<string, Point2[]>()
  if (graph.edges.length === 0) return routes

  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]))
  const obstacles = buildNodeObstacles(graph.nodes, OBSTACLE_PAD)

  // 计算覆盖全图 + 外围通道的 8px 网格范围
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const r of obstacles) {
    minX = Math.min(minX, r.left)
    maxX = Math.max(maxX, r.right)
    minY = Math.min(minY, r.top)
    maxY = Math.max(maxY, r.bottom)
  }
  if (!Number.isFinite(minX)) return routes

  const originX = Math.floor(minX / GRID_STEP) * GRID_STEP - MARGIN_CELLS * GRID_STEP
  const originY = Math.floor(minY / GRID_STEP) * GRID_STEP - MARGIN_CELLS * GRID_STEP
  const spanX = maxX - originX + MARGIN_CELLS * GRID_STEP
  const spanY = maxY - originY + MARGIN_CELLS * GRID_STEP

  // 超大画布自适应步长防止内存爆炸；常规电路恒为 8px
  const step = Math.max(GRID_STEP, spanX * spanY > 18_000 * GRID_STEP * GRID_STEP ? 16 : GRID_STEP)
  const cols = Math.max(12, Math.ceil(spanX / step) + 2)
  const rows = Math.max(12, Math.ceil(spanY / step) + 2)

  const toGX = (wx: number) => Math.max(0, Math.min(cols - 1, Math.round((wx - originX) / step)))
  const toGY = (wy: number) => Math.max(0, Math.min(rows - 1, Math.round((wy - originY) / step)))
  const toWX = (gx: number) => originX + gx * step
  const toWY = (gy: number) => originY + gy * step
  const cellIndex = (gx: number, gy: number) => gy * cols + gx

  // 预计算每个格点是否落入器件安全包围盒（含 1 格净空，保证导线与门体保持清晰间隙）
  const blockedCell = new Uint8Array(cols * rows)
  for (const r of obstacles) {
    const gx0 = Math.max(0, Math.floor((r.left - originX) / step))
    const gx1 = Math.min(cols - 1, Math.ceil((r.right - originX) / step))
    const gy0 = Math.max(0, Math.floor((r.top - originY) / step))
    const gy1 = Math.min(rows - 1, Math.ceil((r.bottom - originY) / step))
    for (let gy = gy0; gy <= gy1; gy += 1) {
      const wy = toWY(gy)
      if (wy <= r.top || wy >= r.bottom) continue
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const wx = toWX(gx)
        if (wx > r.left && wx < r.right) {
          blockedCell[cellIndex(gx, gy)] = 1
        }
      }
    }
  }

  // 记录每条 8px 单元边（水平/垂直）及格点被哪个信号网络（netId: 1..N）占据
  const netIdMap = new Map<string, number>()
  const getNetId = (fromNodeId: string): number => {
    let id = netIdMap.get(fromNodeId)
    if (id === undefined) {
      id = netIdMap.size + 1
      netIdMap.set(fromNodeId, id)
    }
    return id
  }

  // hEdgeNet[gy * cols + gx] = 占据 (gx,gy)-(gx+1,gy) 的网络 ID（0=空闲，-1=多网）
  const hEdgeNet = new Int32Array(cols * rows)
  const vEdgeNet = new Int32Array(cols * rows)
  // vertexNetH / vertexNetV 分别记录水平和垂直穿过该格点的网络，用于精确区分「合法十字交叉」与「非法异网拐弯」
  const vertexNetH = new Int32Array(cols * rows)
  const vertexNetV = new Int32Array(cols * rows)

  const recordUnitSegment = (gx1: number, gy1: number, gx2: number, gy2: number, netId: number) => {
    if (gy1 === gy2) {
      const xMin = Math.min(gx1, gx2)
      const xMax = Math.max(gx1, gx2)
      for (let x = xMin; x < xMax; x += 1) {
        const idx = cellIndex(x, gy1)
        hEdgeNet[idx] = hEdgeNet[idx] === 0 || hEdgeNet[idx] === netId ? netId : -1
      }
      for (let x = xMin; x <= xMax; x += 1) {
        const idx = cellIndex(x, gy1)
        vertexNetH[idx] = vertexNetH[idx] === 0 || vertexNetH[idx] === netId ? netId : -1
      }
    } else if (gx1 === gx2) {
      const yMin = Math.min(gy1, gy2)
      const yMax = Math.max(gy1, gy2)
      for (let y = yMin; y < yMax; y += 1) {
        const idx = cellIndex(gx1, y)
        vEdgeNet[idx] = vEdgeNet[idx] === 0 || vEdgeNet[idx] === netId ? netId : -1
      }
      for (let y = yMin; y <= yMax; y += 1) {
        const idx = cellIndex(gx1, y)
        vertexNetV[idx] = vertexNetV[idx] === 0 || vertexNetV[idx] === netId ? netId : -1
      }
    }
  }

  // 整理待布线边：优先布短直线，再按从上到下、从左到右布长跨度线
  const edgeJobs: {
    edge: CircuitEdge
    p1: Point2
    p2: Point2
    netId: number
    dist: number
  }[] = []

  for (const edge of graph.edges) {
    const fromNode = nodeMap.get(edge.fromNodeId)
    const toNode = nodeMap.get(edge.toNodeId)
    if (!fromNode || !toNode) continue
    const p1 = getOutputPinPos(fromNode)
    if (!p1) continue
    const p2 = getInputPinPos(toNode, edge.toPinIndex)
    const dist = Math.abs(p2.x - p1.x) + Math.abs(p2.y - p1.y)
    edgeJobs.push({ edge, p1, p2, netId: getNetId(edge.fromNodeId), dist })
  }
  edgeJobs.sort((a, b) => a.dist - b.dist || a.p1.y - b.p1.y)

  // 关键 EDA 规则：布线前先为所有输出/输入引脚预占 16px 专属进出引线段，
  // 彻底杜绝先布的导线误闯后布导线的引脚入口造成末段叠线。
  for (const job of edgeJobs) {
    const { p1, p2, netId } = job
    const sy = toGY(p1.y)
    const ey = toGY(p2.y)
    recordUnitSegment(toGX(p1.x), sy, toGX(p1.x + OBSTACLE_PAD + step), sy, netId)
    recordUnitSegment(toGX(p2.x - OBSTACLE_PAD - step), ey, toGX(p2.x), ey, netId)
  }

  const totalStates = cols * rows * 2 // dir: 0 = 水平, 1 = 垂直
  const gScore = new Float64Array(totalStates)
  const parent = new Int32Array(totalStates)
  const closed = new Uint8Array(totalStates)

  const dirs: readonly [number, number, 0 | 1][] = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 1],
    [0, -1, 1]
  ]

  for (const job of edgeJobs) {
    const { edge, p1, p2, netId } = job
    // 出脚向右引出 16px，入脚向左引出 16px（确保离开自身包围盒且严格水平进出引脚）
    const startStubX = p1.x + OBSTACLE_PAD + step
    const endStubX = p2.x - OBSTACLE_PAD - step

    // 极速直连通道：若水平齐平、目标在右，且整条水平网格线上既无器件阻挡又无异网占用，直接出 2 点直线
    if (Math.abs(p1.y - p2.y) <= 1 && p2.x >= p1.x) {
      const gy = toGY(p1.y)
      const gxA = toGX(p1.x)
      const gxB = toGX(p2.x)
      let clearStraight = true
      const ignoreSet = new Set([edge.fromNodeId, edge.toNodeId])
      for (const r of obstacles) {
        if (ignoreSet.has(r.nodeId)) continue
        if (segmentIntersectsRect(p1, { x: p2.x, y: p1.y }, r)) {
          clearStraight = false
          break
        }
      }
      if (clearStraight) {
        for (let x = gxA; x < gxB; x += 1) {
          const occ = hEdgeNet[cellIndex(x, gy)]
          if (occ !== 0 && occ !== netId) {
            clearStraight = false
            break
          }
        }
      }
      if (clearStraight) {
        const straight = [
          { x: p1.x, y: p2.y },
          { x: p2.x, y: p2.y }
        ]
        routes.set(edge.id, straight)
        recordUnitSegment(gxA, gy, gxB, gy, netId)
        continue
      }
    }

    const sx = toGX(startStubX)
    const sy = toGY(p1.y)
    const ex = toGX(endStubX)
    const ey = toGY(p2.y)

    gScore.fill(Number.POSITIVE_INFINITY)
    parent.fill(-1)
    closed.fill(0)

    const heap = new MinHeap()
    const startKey = (cellIndex(sx, sy) << 1) | 0 // 水平进入 startStub
    gScore[startKey] = 0
    heap.push(startKey, (Math.abs(sx - ex) + Math.abs(sy - ey)) * step)

    let bestGoalKey = -1
    let bestGoalCost = Number.POSITIVE_INFINITY

    while (heap.size > 0) {
      const curKey = heap.pop()
      if (closed[curKey]) continue
      closed[curKey] = 1

      const curCell = curKey >> 1
      const curDir = (curKey & 1) as 0 | 1
      const cx = curCell % cols
      const cy = Math.floor(curCell / cols)
      const curG = gScore[curKey]

      if (curG >= bestGoalCost) break

      if (cx === ex && cy === ey) {
        const finalCost = curG + (curDir === 0 ? 0 : BEND_COST)
        if (finalCost < bestGoalCost) {
          bestGoalCost = finalCost
          bestGoalKey = curKey
        }
        if (curDir === 0) break
        continue
      }

      for (const [dx, dy, nextDir] of dirs) {
        const nx = cx + dx
        const ny = cy + dy
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue

        const nextCell = cellIndex(nx, ny)
        const nextKey = (nextCell << 1) | nextDir
        if (closed[nextKey]) continue

        // 1. 单元边所属网络检查（杜绝不同网络共线叠线！）
        const edgeOcc =
          nextDir === 0
            ? hEdgeNet[cellIndex(Math.min(cx, nx), cy)]
            : vEdgeNet[cellIndex(cx, Math.min(cy, ny))]

        let stepCost = step
        if (edgeOcc === netId) {
          stepCost = step * SAME_NET_EDGE_FACTOR
        } else if (edgeOcc !== 0) {
          stepCost = step + DIFF_NET_COLLINEAR_PENALTY
        }

        // 2. 拐角惩罚 + 禁止在异网占据的格点上拐弯（只允许合法的 90° 十字垂直穿越）
        const isBend = curDir !== nextDir
        let bendPenalty = isBend ? BEND_COST : 0
        if (isBend) {
          const vh = vertexNetH[curCell]
          const vv = vertexNetV[curCell]
          if ((vh !== 0 && vh !== netId) || (vv !== 0 && vv !== netId)) {
            bendPenalty += DIFF_NET_CORNER_PENALTY
          }
        }

        // 3. 合法 90° 垂直穿越异网时加小幅交叉代价（鼓励尽量少交叉）
        let crossingPenalty = 0
        if (nextDir === 0) {
          const perp = vertexNetV[nextCell]
          if (perp !== 0 && perp !== netId) crossingPenalty = CROSSING_COST
        } else {
          const perp = vertexNetH[nextCell]
          if (perp !== 0 && perp !== netId) crossingPenalty = CROSSING_COST
        }

        // 4. 器件障碍物硬避让（端点自身允许）
        const isTerminalCell = (nx === ex && ny === ey) || (nx === sx && ny === sy)
        const obsPenalty = !isTerminalCell && blockedCell[nextCell] ? OBSTACLE_PENALTY : 0

        const nextG = curG + stepCost + bendPenalty + crossingPenalty + obsPenalty
        if (nextG < gScore[nextKey]) {
          gScore[nextKey] = nextG
          parent[nextKey] = curKey
          const h = (Math.abs(nx - ex) + Math.abs(ny - ey)) * step * SAME_NET_EDGE_FACTOR
          heap.push(nextKey, nextG + h)
        }
      }
    }

    // 回溯网格路径并登记所有已占用的 8px 单元边
    const gridCells: { gx: number; gy: number }[] = []
    if (bestGoalKey !== -1) {
      let trace = bestGoalKey
      while (trace !== -1) {
        const cell = trace >> 1
        gridCells.push({ gx: cell % cols, gy: Math.floor(cell / cols) })
        trace = parent[trace]
      }
      gridCells.reverse()
    } else {
      gridCells.push({ gx: sx, gy: sy }, { gx: sx, gy: ey }, { gx: ex, gy: ey })
    }

    // 登记引线与主路径占用的网格单元边
    const p1GX = toGX(p1.x)
    const p2GX = toGX(p2.x)
    recordUnitSegment(p1GX, sy, sx, sy, netId)
    for (let i = 0; i < gridCells.length - 1; i += 1) {
      recordUnitSegment(gridCells[i].gx, gridCells[i].gy, gridCells[i + 1].gx, gridCells[i + 1].gy, netId)
    }
    recordUnitSegment(ex, ey, p2GX, ey, netId)

    const worldPts: Point2[] = [
      p1,
      { x: toWX(sx), y: p1.y },
      ...gridCells.map((c) => ({ x: toWX(c.gx), y: toWY(c.gy) })),
      { x: toWX(ex), y: p2.y },
      p2
    ]
    routes.set(edge.id, simplifyOrthogonalPath(worldPts))
  }

  return routes
}

/**
 * 计算同一输出网络（相同 `fromNodeId`）的共享分支节点坐标，用于绘制 IEEE/IEC 规范焊点（●），
 * 让「同网络分支」与「不同网络十字交叉」一眼可区分。
 */
export function computeWireJunctionDots(
  graph: CircuitGraph,
  routes: ReadonlyMap<string, Point2[]>
): { x: number; y: number; sourceNodeId: string }[] {
  const bySource = new Map<string, Point2[][]>()
  for (const edge of graph.edges) {
    const pts = routes.get(edge.id)
    if (!pts || pts.length < 2) continue
    const list = bySource.get(edge.fromNodeId) ?? []
    list.push(pts)
    bySource.set(edge.fromNodeId, list)
  }

  const dots: { x: number; y: number; sourceNodeId: string }[] = []
  const seen = new Set<string>()

  const pointOnSegment = (p: Point2, a: Point2, b: Point2): boolean => {
    if (Math.abs(a.x - b.x) < 0.5 && Math.abs(p.x - a.x) < 0.5) {
      const lo = Math.min(a.y, b.y)
      const hi = Math.max(a.y, b.y)
      return p.y > lo + 1 && p.y < hi - 1
    }
    if (Math.abs(a.y - b.y) < 0.5 && Math.abs(p.y - a.y) < 0.5) {
      const lo = Math.min(a.x, b.x)
      const hi = Math.max(a.x, b.x)
      return p.x > lo + 1 && p.x < hi - 1
    }
    return false
  }

  for (const [sourceNodeId, paths] of bySource) {
    if (paths.length < 2) continue
    for (let i = 0; i < paths.length; i += 1) {
      const pathA = paths[i]
      for (let v = 1; v < pathA.length - 1; v += 1) {
        const pt = pathA[v]
        const key = `${sourceNodeId}:${Math.round(pt.x)},${Math.round(pt.y)}`
        if (seen.has(key)) continue
        let hitsOther = false
        for (let j = 0; j < paths.length; j += 1) {
          if (i === j) continue
          const pathB = paths[j]
          for (let s = 0; s < pathB.length - 1; s += 1) {
            if (
              pointOnSegment(pt, pathB[s], pathB[s + 1]) ||
              (s > 0 && Math.abs(pt.x - pathB[s].x) < 0.5 && Math.abs(pt.y - pathB[s].y) < 0.5)
            ) {
              hitsOther = true
              break
            }
          }
          if (hitsOther) break
        }
        if (hitsOther) {
          seen.add(key)
          dots.push({ x: Math.round(pt.x), y: Math.round(pt.y), sourceNodeId })
        }
      }
    }
  }
  return dots
}
