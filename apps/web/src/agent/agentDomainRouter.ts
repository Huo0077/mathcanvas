/**
 * MathCanvas 全平台四大 Agent 统一总路由仲裁器与上下文元数据中心：
 * - 领域：geometry（高中平面/立体几何与工程制图）、calculus（高等数学 11 模块）、
 *        digital（数字电路）、finance（财务分析与机构作图）
 * - 三层仲裁优先级（杜绝跨域劫持）：
 *   1) 显式强领域词跨区直达（无论当前在哪个工作区，例如在数电区输入“画双轴营收组合图”直达财务）
 *   2) 当前活跃工作区粘性上下文（用于多轮连续追问，例如“把刚才的成本改成 180”、“改成 7 阶”）
 *   3) 默认兜底回 geometry
 */

import { hasExplicitHigherMathIntent } from "@draw/agent-core"
import type { Workspace } from "@draw/dsl"
import { parseBooleanExpression } from "../digital/booleanEngine"
import type { ModelChatMessage } from "../services/modelClient"

export type AgentDomain = "geometry" | "calculus" | "digital" | "finance"

export interface AgentChatTurn {
  role: "user" | "assistant"
  content: string
}

const EXPLICIT_FINANCE_STRONG =
  /财务|财报|利润桥|瀑布图|杜邦|净资产收益率|盈亏平衡|量本利|保本点|安全边际|经营杠杆|自由现金流|现金流折现|折现率|净现值|内部收益率|回收期|预算偏差|预算达成|收支桑基|财务桑基|桑基图|毛利率|净利率|权益乘数|资产周转率|估值足球场|足球场图|无差别点|资本结构|财务杠杆|每股收益|期权|看涨期权|看跌期权|跨式|牛市价差|铁鹰|希腊字母|复合增长率|偏差桥|三表联动|双轴组合|柱线组合|堆叠柱|同业估值|估值散点|市盈率|市净率|会计括号|负数括号|资料来源|营收.*毛利|营收.*净利|营收.*增速|P\/E|P\/B|\b(?:pe|pb)\s*(?:估值|倍数|vs|\/)|\b(?:roe|roa|ebit|ebitda|eps|dfl|dol|npv|irr|wacc|dcf|cvp|ibcs|sankey|waterfall|dupont|football\s*field|bsm|black-?scholes|marimekko|mekko|cagr|straddle|condor|ev\/ebitda)\b/i

const EXPLICIT_DIGITAL_STRONG =
  /数字电路|数电|逻辑电路|逻辑门|卡诺图|真值表|全加器|半加器|译码器|编码器|表决器|数据选择器|多路选择器|竞争冒险|静态\s*[01]\s*冒险|全与非|全或非|与非门|或非门|异或门|同或门|与或非|最小项|最大项|布尔表达式|逻辑函数|化简逻辑|逻辑化简|\b(?:nand|nor|xor|xnor|k-?map|mux|sop|pos)\b|Σ\s*m\s*\(/i

const EXPLICIT_GEOMETRY_STRONG =
  /椭圆|抛物线|双曲线|圆锥曲线|正方体|长方体|四面体|三棱锥|四棱锥|棱柱|圆台|棱台|圆柱|圆锥(?!曲线)|球体|外接球|内切球|二面角|线面角|异面直线|截面|离心率|准线|焦半径|焦点弦|三视图|轴测图|翻折|折起|动点|斜率之积|相切|三角形|△|四边形|菱形|矩形|梯形|正方形|平行四边形|向量/

/** 仅大学高等数学独有的强特征词（不会与中学解析几何/圆锥曲线重合） */
const EXPLICIT_CALCULUS_UNIVERSITY =
  /马鞍面|猴鞍面|双曲抛物面|椭圆抛物面|旋转抛物面|抛物面|单叶双曲面|双叶双曲面|双曲面|椭球面|墨西哥帽|三维曲面|3D\s*曲面|显式曲面|二元曲面|拉格朗日|条件极值|偏导|方向导数|梯度|等高线|鞍点|切平面|法线方程|二元函数|参数方程|极坐标|心脏线|心形线|玫瑰线|摆线|星形线|利萨茹|阿基米德螺线|蜗线|微分方程|初值问题|斜率场|相平面|自治系统|极限环|偏微分|热传导|波动方程|泊松方程|拉普拉斯|泰勒|麦克劳林|傅里叶|吉布斯|二重积分|三重积分|曲面积分|曲线积分|累次积分|交换积分次序|极坐标积分|∬|散度|旋度|\bdiv\b|\bcurl\b|特征值|特征向量|奇异值|\bsvd\b|正态分布|标准正态|卡方分布|\bt\s*分布|二项分布|泊松分布|指数分布|中心极限定理|\bclt\b|可去间断点|跳跃间断点|无穷间断点|旋转体体积|z\s*[=＝]\s*[^,，。；\n]*[xy]/i

/** 仅在非几何场景下归入高等数学的一元微积分词 */
const EXPLICIT_CALCULUS_1D =
  /不定积分|定积分|拐点|渐近线|一阶导|二阶导|求导/

/**
 * 全平台统一域路由总控：返回本轮指令应当交由哪个专业 Agent 处理。
 */
export function routeAgentDomain(prompt: string, activeWorkspace: Workspace): AgentDomain {
  const text = prompt.trim()
  if (!text) {
    if (activeWorkspace === "finance") return "finance"
    if (activeWorkspace === "digital") return "digital"
    if (activeWorkspace === "calculus") return "calculus"
    return "geometry"
  }

  // Tier 1: 显式强领域词（支持从任意工作区一句话跨区直达）
  const isFinance = EXPLICIT_FINANCE_STRONG.test(text)
  const isDigital = EXPLICIT_DIGITAL_STRONG.test(text)
  const isGeometry = EXPLICIT_GEOMETRY_STRONG.test(text)
  const isCalculusUniversity = EXPLICIT_CALCULUS_UNIVERSITY.test(text)
  const isCalculus1D = EXPLICIT_CALCULUS_1D.test(text)

  if (isFinance && !isDigital && !isGeometry) return "finance"
  if (isDigital && !isFinance && !isGeometry) return "digital"
  if (isCalculusUniversity && !isFinance && !isDigital) return "calculus"
  if (isGeometry) return "geometry"
  if (isCalculus1D) return "calculus"

  // 显式微积分表达（如“极值/最大值/定积分/极限”），但几何题与财务题均不被抢回高数
  if (activeWorkspace !== "finance" && !isFinance && !isDigital && !isGeometry && hasExplicitHigherMathIntent(text)) {
    return "calculus"
  }

  // Tier 2: 当前活跃工作区粘性上下文（保证连续多轮追问不串线、不被踢出工作区）
  if (activeWorkspace === "finance") return "finance"
  if (activeWorkspace === "digital") return "digital"
  if (activeWorkspace === "calculus") return "calculus"

  // 在非数电区直接贴了纯布尔表达式（如 Y = A'B + BC，需含布尔运算符避免误判 y = x）也识别为数电
  if (
    /^[A-Za-z]\w*\s*=\s*[A-Za-z01'′+·*()^|\s]+$/.test(text) &&
    /['′+·*^|01]/.test(text) &&
    parseBooleanExpression(text).ok
  ) {
    return "digital"
  }

  return "geometry"
}

/**
 * 从当前会话提取最近 N 轮干净的历史对话，供数电 / 财务 / 高数大模型通道实现真正的多轮记忆。
 */
export function extractConversationHistory(
  messages: readonly { id: string; role: string; text: string; pending?: boolean }[],
  excludePromptId?: string,
  maxTurns = 6
): AgentChatTurn[] {
  const turns: AgentChatTurn[] = []
  for (const msg of messages) {
    if (excludePromptId && msg.id === excludePromptId) continue
    if (msg.pending) continue
    const content = msg.text.trim()
    if (!content) continue
    if (msg.role === "user" || msg.role === "assistant") {
      turns.push({
        role: msg.role,
        content: content.length > 900 ? `${content.slice(0, 900)}…` : content
      })
    }
  }
  return turns.slice(-maxTurns * 2)
}

export function buildMultiTurnMessages(
  systemContent: string,
  history: readonly AgentChatTurn[] | undefined,
  currentPrompt: string
): ModelChatMessage[] {
  const msgs: ModelChatMessage[] = [{ role: "system", content: systemContent }]
  if (history && history.length > 0) {
    for (const h of history) {
      msgs.push({ role: h.role, content: h.content })
    }
  }
  msgs.push({ role: "user", content: currentPrompt })
  return msgs
}

export interface WorkspaceCopilotMeta {
  label: string
  badge: string
  placeholder: string
  quickPrompts: readonly string[]
}

export const WORKSPACE_COPILOT_META: Record<Workspace, WorkspaceCopilotMeta> = {
  conics: {
    label: "平面几何",
    badge: "高中解析",
    placeholder: "描述平面几何图形、圆锥曲线方程、焦点弦或轨迹问题…",
    quickPrompts: [
      "画椭圆 x^2/9 + y^2/4 = 1，标出左右焦点并过右焦点作斜率为 1 的弦",
      "作圆 x^2 + y^2 = 9 及过点 P(5, 0) 的两条切线",
      "检查当前图形的几何关系并求焦点弦长度"
    ]
  },
  geometry3d: {
    label: "立体几何",
    badge: "3D 空间",
    placeholder: "描述立体几何模型、截面、二面角、外接球或折叠问题…",
    quickPrompts: [
      "建一个棱长为 4 的正方体 ABCD-A1B1C1D1，并作过 A、C、B1 的截面",
      "画底面边长 4、高 3 的正四棱锥 P-ABCD，求侧面与底面的二面角",
      "分析当前立体几何体中各棱与截面的垂直关系"
    ]
  },
  cad: {
    label: "工程制图",
    badge: "三视图",
    placeholder: "描述组合体、三视图投影、剖视结构或基于当前 3D 模型修改…",
    quickPrompts: [
      "建一个带通孔的 L 型支架组合体并生成主俯左三视图",
      "基于当前三维模型检查三视图的长对正、高平齐、宽相等关系",
      "把当前几何体的尺寸放大并补充轴测图"
    ]
  },
  calculus: {
    label: "高等数学",
    badge: "11 模块微积分",
    placeholder: "输入函数极值/定积分/泰勒展开/ODE斜率场/拉格朗日/矩阵特征值，或对当前画布追问…",
    quickPrompts: [
      "求 f(x) = x^3 - 3x 在 [-2, 2] 上的极值、拐点并在 x=1 处画切线",
      "绘制微分方程 dy/dx = y - x 的斜率场与过 (0, 1) 的特解曲线",
      "把 sin(x) 在 x=0 处做 7 阶泰勒展开，并解释截断误差变化"
    ]
  },
  digital: {
    label: "数字电路",
    badge: "数电综合",
    placeholder: "输入布尔式、最小项、组合逻辑应用题，或对当前电路改门型/消冒险/查真值表…",
    quickPrompts: [
      "设计一个举重裁判表决电路：主裁 A 且至少一名副裁 B/C 同意通过，用全与非门画出",
      "设计 8421 BCD 码 >= 5 检测电路（10~15 为无关项 X）并化简",
      "检查当前电路的真值表，判断是否存在静态 1 冒险"
    ]
  },
  finance: {
    label: "财务分析",
    badge: "机构级作图",
    placeholder: "粘贴财报数据生成双轴组合/堆叠/利润桥/估值足球场，或要求改会计括号、加参考线…",
    quickPrompts: [
      "画 2022–2026E 营收（亿元：42, 56, 71, 88, 108）与毛利率（%：48, 50.5, 53.2, 55.0, 56.8）双轴组合图",
      "营收 360 亿、成本 162 亿、研发 54 亿、销售 45 亿、管理 27 亿、总资产 420 亿、权益 240 亿，一问多图联动",
      "开启会计负数括号 (120)，并添加一条 55% 目标毛利率参考线"
    ]
  }
}
