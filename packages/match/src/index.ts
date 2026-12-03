export { GHOST_FIT_PENALTY, GHOST_REPOSTS, GHOST_WINDOW_DAYS, ghostPenaltyOf, ghostReason, ghostRepostCounts, ghostRepostsOf, isGhost } from "./ghost.js";
export { HEURISTIC_SPEC_VERSION, SPEC_VERSION, UNDERSTAND_SYSTEM, JobSpecModelOutput, finalizeSpec, jobEmbeddingText, loadCurrentSpec, understandJob } from "./understand.js";
export type { StoredJobSpec, UnderstandResult } from "./understand.js";
export {
  BOARD_BACKLOG_LIMIT, HEURISTIC_RETRY_AFTER_MS, HEURISTIC_UPGRADE_LIMIT, UNSPECCED_BACKLOG_LIMIT, heuristicOnlyJobs, jobsFittingLanes, unspeccedJobsForBoard,
  unspeccedJobsForUser,
} from "./demand.js";
export { heuristicSpec, roleFamilyFromTitle, seniorityFromTitle, yearsFromText } from "./heuristic-spec.js";
export type { HeuristicJob } from "./heuristic-spec.js";
export { HARD_YEARS_GAP, SENIOR_MIN_YEARS, checkGates, jobPlace, requiredYears } from "./gates.js";
export type { GateOptions, GateResult } from "./gates.js";
export { buildShortlist, byRank, clearRequirementVectorCache, matchNewJobs, openAndFreshSql, rankScore, saveShortlistRows, shortlistReading } from "./shortlist.js";
export type {
  BuildShortlistOptions, EmbedFn, ExplainOptions, MatchNewJobsOptions, MatchNewJobsResult, MatchOptions, MatchStats, ShortlistCandidate, ShortlistReading, ShortlistRow,
} from "./shortlist.js";
export { DEFAULT_MIN_FIT, RESUME_POINT_ID, buildRequirements, coverageOf, qualityOf, relevantYears, requirementTexts, requirementWords, scoreFit, scoreRequirement, similarityToRelevance } from "./fit.js";
export { MAYBE_LIMIT, MAYBE_MIN_FIT, MAYBE_SENIORITY_GRACE, MAYBE_SOFTENING, MAYBE_TENURE_GRACE_YEARS, scoreMaybeFit } from "./maybe.js";
export { CALIBRATION, CALIBRATION_GLOBAL, calibrateFit, calibrationPool } from "./calibration.js";
export { HYBRID_DENSE_ALPHA, HYBRID_OVERSAMPLE, corpus, normaliseScores, queryText, scoreBm25, specDocument } from "./bm25.js";
export type { FitComponents, FitEvidence, FitMapItem, FitResult, QualityLevel, Requirement, ScoreFitArgs, SofteningOptions, SpecQuality } from "./fit.js";
export {
  familyRelation, familyYears, jobLevelBand, levelFromYears, matchTargetOf, recentRoleTitles, seniorityFit, statedYearsMin, titleAlignment, titlePairScore, widenedTooFar,
} from "./alignment.js";
export type { MatchTarget, SeniorityFit } from "./alignment.js";
export { countryOf, parseLocation, placeAllowed, placeFactor, placeLabel } from "./location.js";
export type { ParsedLocation, RemoteMode } from "./location.js";
export { laneFitsJob, laneFitsSql, locationFits, matchingLanes, significantTitleWords, titleMatches } from "./lanes.js";
export type { JobLike, LaneLike } from "./lanes.js";
export {
  allowedCountries, experienceYearsOf, homeCountryOf, loadMatchProfile, meanVector, normalizeCountry, parseWorkAuth, pointInterval, unionYears,
} from "./profile.js";
export type { CountryAuth, EvidencePoint, MatchProfile, WorkAuth } from "./profile.js";
export { detectRestrictions, needsUsCitizenshipOrClearance } from "./clearance.js";
export type { ClearanceJob, Restrictions } from "./clearance.js";
export { NO_SPONSOR, detectSponsorship } from "./sponsorship.js";
export {
  DEFAULT_SKILL_MAP, PLAIN_SKILL_MAP, buildSkillMap, canonicalSkill, canonicalSkills, findSkillsInText, parseSkillTable, skillDisplayName, skillRelation, withOntology,
} from "./skills.js";
export type { SkillEntry, SkillMap } from "./skills.js";
export { jobZoneForTitle, ontologyBridge, ontologyRelation } from "./ontology.js";
export type { OntologyBridge } from "./ontology.js";
export { coverageGain, coverageStats } from "./coverage.js";
export type { CoverageStats, RequirementSample } from "./coverage.js";
export { LEXICAL_SIM_FLOOR, LEXICAL_SIM_SPAN, lexicalOverlap, lexicalProfile, lexicalSimilarity, userSkillSet } from "./lexical.js";
export type { LexicalProfile } from "./lexical.js";
export {
  POOL_DEFAULT_LIMIT, POOL_TTL_MS, ROLE_FAMILIES, SOFTWARE_SUBFAMILIES, adjacentTitles, clearRolePoolCache, mainFamilyOf, roleFamilyOf, rolePool,
} from "./roles.js";
export { TARGET_FAMILIES, targetFamilyOf } from "./target-families.js";
export type { TargetFamily } from "./target-families.js";
export type { DataSpecialty, DesignSpecialty, PoolJob, RoleClass, RoleFamily, RoleSeniority, RolePoolOptions, SoftwareSubfamily } from "./roles.js";
export {
  WIDENED_BY, WIDENED_REASON_PREFIX, WIDEN_MIN_FIT, WIDEN_TARGET, deriveTemporaryLane, loadRemoteExcluded, loadTemporaryLane, widenedByOf, widenedReason,
  wideningPlan, withoutWidenedReasons,
} from "./widen.js";
export type { SimpleLane, TemporaryLane, WidenedBy, WideningStep } from "./widen.js";
export { inlineLanesFitSql } from "./lanes.js";
export {
  AGGRESSIVENESS, APPLY_GROUPS, APPLY_POLICIES, CENTRAL_MUST_HAVE, DEFAULT_AGGRESSIVENESS, EVIDENCED_COVERAGE, HARD_LEVEL_GAP, LACKING_COVERAGE, OWN_FUNCTION,
  REASONABLE_TITLE, RECENT_COMPANY_DAYS, WORTH_A_SHOT_MAX_AGE_HOURS, assessJob, decideApplies, readAggressiveness,
} from "./decision.js";
export type { Aggressiveness, ApplyAction, ApplyDecision, ApplyDecisions, ApplyGroup, ApplyPolicy, DecideOptions, JobAssessment, JobForDecision } from "./decision.js";
export { engineJobSql, readEngineAts } from "./engine.js";
export {
  FIT_BANDS, FROM_INBOX, NO_RESPONSE_DAYS, OUTCOME_KINDS, OUTCOME_REASON_PREFIX, SMALL_SAMPLE, addManualOutcome, boardSizeOf, fitBandOf, listOutcomes, loadOutcomeHistory,
  outcomeNudgeOf, removeOutcome, removeOutcomesOfKind, resolveApplication, stampTailoringVersions, statsOf, summarizeOutcomes, syncInboxOutcomes,
} from "./outcomes.js";
export type { BoardSize, FitBand, OutcomeHistoryRow, OutcomeKind, OutcomeRow, OutcomeState, OutcomeStats, OutcomeSummary, Resolution, SyncResult } from "./outcomes.js";
export {
  OUTCOME_EVENT_KINDS, OUTCOME_EVENT_SOURCES, applicationJobId, listApplicationEvents, listOutcomeLedger,
  personActionForShortlistChange, pipelineEventsForTransition, recordOutcomeEvent, shortlistStatuses,
} from "./outcome-events.js";
export type { LedgerEntry, OutcomeEventKind, OutcomeEventRow, OutcomeEventSource, RecordEvent } from "./outcome-events.js";
export { conversionSegments, emphasisOfApplications, EMPHASIS_GROUPS, pooledConversionCounts, type PooledCounts, type SegmentRow } from "./segments.js";
export { COLD_START_RANGE, COLD_START_RATE, POOLED_MIN, PRIOR_STRENGTH, betaCdf, betaQuantile, posteriorFor, CONFIDENT_WIDTH } from "./posterior.js";
export type { Gate, Posterior, Prior, PooledBucket } from "./posterior.js";
export type { ConversionReport, EmphasisGroup } from "./segments.js";
export {
  fixtureMailSource, noMailSource, syncMailSignals, type MailSignal, type MailSource, type MailSyncResult,
} from "./mail-source.js";
export { MAIL_SIGNAL_WINDOW_DAYS, ownedInboxMailSource } from "./mail-source-inbox.js";
export {
  OUTCOME_DIMENSIONS, OUTCOME_LEARNING, applyOutcomeLearning, jobFeatures, learnFromOutcomes, loadOutcomeLearning, outcomeNudge, refreshOutcomeLearning,
} from "./outcome-learning.js";
export type { JobFeatures, OutcomeDimension, OutcomeLearning, OutcomeNudge } from "./outcome-learning.js";
export {
  MATCHER_SKIP_REASONS, SKIP_FEEDBACK, SKIP_REASON_PREFIX, applySkipFeedback, clearSkipEffect, loadSkipEffects, skipEffectsOf, skipPenalty, skipPenaltyOf,
} from "./skip-feedback.js";
export type { SkipEffect, SkipEffectKind, SkipJob, SkipSignal } from "./skip-feedback.js";
