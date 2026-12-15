/** benchmark 的题集与报告契约（实施计划 N4；子任务 N4a 把它从 `scripts/` 搬进包里）。 */

export { BENCHMARK_CASES_JSONL } from "./cases"
export {
  BENCHMARK_CASE_REQUIRED_FIELDS,
  BENCHMARK_CATEGORIES,
  BenchmarkDatasetError,
  categoryCoverage,
  parseBenchmarkCases,
  parseBenchmarkDataset,
  type BenchmarkCase
} from "./dataset"
export { assertNoSecrets, findSecrets, type SecretFinding } from "./redaction"
/** 真题离线评测工件。 */
export {
  assertExamSet,
  checkExamSet,
  EXAM_CASES,
  EXAM_FAMILIES,
  EXAM_PROMPT_KINDS,
  EXAM_SOURCE_LEVELS,
  HELD_OUT_CASES,
  judgeAgainstOracle,
  verifiedGoldCaseIds,
  type ExamCase,
  type ExamCaseSourceSpan,
  type ExamFamily,
  type ExamPromptKind,
  type ExamProvenance,
  type ExamSetProblem,
  type ExamSetProblemCode,
  type ExamSourceLevel,
  type OracleCheck,
  type OracleFailure,
  type OracleVerdict
} from "./examSet"
/**
 * 事先冻结的样本与阈值 + 付费授权闸：计划那句"在看到付费结果前冻结每族样本、阈值并取得用户对请求数及最高费用的授权，方可运行真实
 * provider"落成代码：`assertPaidRunAllowed` 就是那道闸（未授权一律拒）。
 */
export {
  assertPaidRunAllowed,
  examCaseFor,
  familyFreeze,
  frozenCaseIds,
  frozenFamilyOf,
  frozenSample,
  FROZEN_FAMILIES,
  FROZEN_THRESHOLDS,
  type FamilyFreeze,
  type FrozenBenchmarkPlan,
  type FrozenSample,
  type PaidRunDecision,
  type PaidRunRequest
} from "./frozenThresholds"
/**
 * Task 20 的记账与执行骨架：pass@1/pass@3 的定义、"同轮修复"单独计、
 * 人评没标就是 `null`、阈值只对照不改写，以及授权闸在执行入口上（未授权时 `runCase`
 * 一次都不会被调用）。不碰网络：真正的调用由注入的 `runCase` 承担。
 */
export {
  examFailureLayerForStages,
  examRequestPlan,
  examTrialOutcomeOf,
  examTrialVerdictOf,
  EXAM_REPAIRED_OUTCOME,
  EXAM_SUCCESS_OUTCOMES,
  runExamEvaluation,
  summarizeExamEvaluation,
  type ExamAttemptFacts,
  type ExamAttemptVerdict,
  type ExamEvaluationContext,
  type ExamEvaluationReport,
  type ExamFailureLayer,
  type ExamFamilyResult,
  type ExamRepairPath,
  type ExamRequestPlan,
  type ExamRunBudget,
  type ExamRunCaseResult,
  type ExamRunOutcome,
  type ExamRunRequest,
  type ExamTrialObservation,
  type ExamTrialOutcome,
  type ExamVerdict
} from "./examEvaluation"
export {
  BENCHMARK_LAYERS,
  BENCHMARK_MODES,
  BENCHMARK_RUN_REQUIRED_FIELDS,
  BENCHMARK_STATUSES_BY_LAYER,
  BenchmarkReportError,
  buildBenchmarkReport,
  EXTRACTION_RESIDUE_STATUS,
  HUMAN_READABILITY_GROUPS,
  HUMAN_READABILITY_VALUES,
  MAX_ROUNDS_PER_CASE,
  readabilityGroupFor,
  type BenchmarkEvidenceEntry,
  type BenchmarkExtractionRate,
  type BenchmarkLayer,
  type BenchmarkMode,
  type BenchmarkModeReport,
  type BenchmarkPremiseCoverage,
  type BenchmarkReadability,
  type BenchmarkReadabilityGroup,
  type BenchmarkReport,
  type BenchmarkRun,
  type BenchmarkRunStatus,
  type HumanReadability,
  type ReadabilityGroup
} from "./report"
