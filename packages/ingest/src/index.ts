/**
 * @norinote/ingest: collect every job once, for everyone.
 *
 * - Connectors read a job system's public feed (one file per job system in connectors/; unfinished ones are placeholders).
 * - `seedCompanies` loads the verified board registry into `companies`; `nextBoards` says which boards to poll next;
 *   `importSeeds` loads big candidate lists (see seeds.ts).
 * - `pollBoard` reads one board, upserts its jobs, closes the ones missing from two complete reads, keeps the company registry row current and reports `newJobIds` so the
 *   worker can enqueue `understand.job`. Ingest never calls the queue itself.
 * - `addJobByUrl` adds one job from a pasted link (SSRF-guarded).
 * - Lean storage: jobs that are not fresh are stored without their description, and `sweepStaleJobs` trims jobs that
 *   aged out and nobody refers to (description, specs, embeddings); `fillJobDescription` reads the text back on demand.
 * - `resolveLogoDomains` finds each visible company's web domain in its own postings, for the logo on job cards.
 */

export type { Connector, ConnectorCapabilities, HttpOptions, ListOptions, ListResult, NormalizedJob } from "./types.js";
export { toListResult } from "./list-result.js";

export {
  CONNECTORS, SUPPORTED_ATS_TYPES, getConnector, isSupportedAts, matchJobUrl,
  greenhouse, lever, ashby, smartrecruiters, workday, oracle,
} from "./connectors/index.js";
export { BlockedByHostError } from "./connectors/workday.js";

export {
  FETCH_TIMEOUT_MS, USER_AGENT, WORKABLE_USER_AGENT, MAX_ATTEMPTS, MAX_RETRY_AFTER_MS, HOST_BACKOFF_MS, HOST_BACKOFF_MAX_MS,
  RateLimitedError, HostBackoff, feedHost, parseRetryAfter, backoffMs, fetchWithRetry, getJson, getJsonConditional,
} from "./http.js";

export { MAX_CRAWL_DELAY_MS, NO_ROBOTS, parseRobots, robotsAllows, RobotsDisallowedError, RobotsUnavailableError } from "./robots.js";
export type { Robots } from "./robots.js";

export { htmlToText, decodeEntities, unescapeHtml } from "./html.js";
export { prettifyToken, REMOTE_RE } from "./util.js";
export { dedupeKey, normalizeCompany, normalizeText } from "./dedupe.js";

export { BLOCKED_SOURCES, BlockedSourceError, isBlockedBoard, isBlockedCompany, normalizeSourceKey } from "./blocklist.js";
export type { BlockedSource } from "./blocklist.js";

export { BOARD_REGISTRY, VERIFIED_AT, VERIFIED_BOARDS } from "./board-registry.js";
export type { BoardEntry } from "./board-registry.js";
export { EARLY_CAREER_BOARDS, EARLY_CAREER_VERIFIED_AT } from "./board-registry-early-career.js";

export { hostKey } from "./hosts.js";
export {
  PRIORITY, PROBATION_MS, EMPTY_DISABLE_MS, ERROR_STREAK_LIMIT, RECHECK_MS, PROBATION_RECHECK_MS, MISSING_READS_TO_CLOSE,
  pollIntervalMs, errorRetryMs, LANE_INTERVAL_MS, HOT_INTERVAL_MS, HOT_MATCHES_7D,
} from "./schedule.js";
export type { NextPollInput } from "./schedule.js";
export { seedCompanies, nextBoards, maxPollsPerHost, DEFAULT_POLLS_PER_HOST } from "./companies.js";
export type { DueBoard, NextBoardsOptions, SeedResult } from "./companies.js";
export { careersSiteDomainTaken, ensureCareersSiteCompany } from "./careers-registry.js";
export type { CareersSiteCompany, EnsureCareersSiteInput } from "./careers-registry.js";
export { normaliseCareersToken } from "./connectors/careers-site.js";

export {
  parseCsv, parseSeedCsv, parseOpenAtsFeed, parseSeedRow, importSeeds, SEED_SOURCES, SEED_LICENCES, SEED_CSV_SYSTEMS,
  parseWorkdayUrl, parseOracleUrl,
} from "./seeds.js";
export type { ParsedSeeds, SeedCompany, SeedImportResult, SeedSource } from "./seeds.js";

export { pollBoard, HostBackedOffError } from "./poll.js";
export type { PollOptions, PollResult } from "./poll.js";

export { fillJobDescription } from "./detail.js";
export type { FillDescriptionResult } from "./detail.js";

export { sweepStaleJobs, SWEEP_BATCH_SIZE, SWEEP_MAX_BATCHES, SWEEP_GRACE_HOURS } from "./sweep.js";
export type { SweepOptions, SweepResult } from "./sweep.js";
export type { UpsertOptions, UpsertResult } from "./store.js";

export { logoDomainFromPostings, registrableDomain, resolveLogoDomains, LOGO_BATCH_SIZE, LOGO_RECHECK_DAYS } from "./logo-domain.js";
export type { LogoDomainOptions, LogoDomainResult } from "./logo-domain.js";

export { addJobByUrl, UnsupportedJobUrlError, JobNotFoundError } from "./add-job.js";
export type { AddJobOptions, AddJobResult } from "./add-job.js";

export { UnsafeUrlError, assertPublicUrl, isPrivateAddress, safeFetch } from "./ssrf.js";

export {
  atsCompanySlugsSource, atsDirectorySource, atsScrapersSource, CANDIDATE_SOURCES, DISCOVERY_ATS, loadCandidates, openAtsFeedSource,
  openJobsSource, parseAtsCompanySlugs, parseAtsDirectory, parseOpenJobsSlugs, politeDownload, registrySource, tregSource, userSource,
} from "./discovery/sources.js";
export { HINT_SOURCES, type SourceList } from "./discovery/sources.js";
export {
  AGGREGATOR_JSON_URLS, ARBEITNOW_URL, boardsFromText, HINT_ATTEMPTS_TO_DEAD, HINT_FEED_SOURCES, HINT_NAME_FEEDS, hintRetryMs,
  JOBBOARD_AGGREGATOR_SOURCE, JOBICY_URL, MUSE_URL, parseAggregatorSlugs, parseArbeitnow, parseHnWhoishiring, parseJobicy,
  parseMuse, parseRemoteOk, parseRemotive, parseWwrRss, REMOTEOK_URL, REMOTIVE_URL, resolveHintNames, saveHintNames, WWR_URL,
} from "./discovery/hints.js";
export {
  resolveWorkableSlug, scanWorkableFeed, WORKABLE_FEED_MAX_BYTES, workableBoardFeedSource, WORKABLE_FEED_URL,
} from "./discovery/workable-board.js";
export type { HintFeed, HintResolveOptions, HintResolveResult, ParsedHintFeed, SaveHintNamesResult } from "./discovery/hints.js";
export type { WorkableFeedEntry } from "./discovery/workable-board.js";
export {
  BOARD_TIMEOUT_MS, BoardTimeoutError, FAILS_TO_PARK, PROMOTE_BAR, REVERIFY_MS, scoreJobs, verifyCandidates,
} from "./discovery/verify.js";
export type { BoardScore, TargetClassifier, VerifiedBoard, VerifyOptions, VerifyOutcome } from "./discovery/verify.js";
export type { CandidateBoard, CandidateSource, Download, SourceContext, SourceLoad } from "./discovery/sources.js";

export { CompanyInputError, DISCOVERY_SYSTEMS, MAX_VERIFY_REQUESTS, boardsInPage, companyNameKey, discoverCompany, probeName, systemName, tokensForName, verifyBoard } from "./discover.js";
export type { DiscoverOptions, DiscoverResult, DiscoveredCompany, NameProbe, ProbeNameOptions, ProbeCandidate } from "./discover.js";
export type { HostLookup } from "./ssrf.js";
