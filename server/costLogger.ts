import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

export type CostOperation = "questions" | "image";
export type CostStatus = "success" | "error";

export interface TokenUsageSummary {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  imageOutputTokens: number;
  totalTokens: number;
}

export interface CostLogEntry {
  id: string;
  timestamp: string;
  datePl: string;
  operation: CostOperation;
  model: string;
  cardName: string;
  status: CostStatus;
  httpStatus: number;
  tokens: TokenUsageSummary;
  costUsd: number;
  costPln: number;
  errorMessage?: string;
}

export interface CostLogSummary {
  todayDatePl: string;
  currentMonthPl: string;
  dailyLimitPln: number;
  usdToPlnRate: number;
  todayCostPln: number;
  todayCostUsd: number;
  todayCalls: number;
  todaySuccessCount: number;
  todayErrorCount: number;
  monthCostPln: number;
  monthCostUsd: number;
  monthCalls: number;
  monthSuccessCount: number;
  monthErrorCount: number;
  totalCostPln: number;
  totalCostUsd: number;
  totalCalls: number;
  totalSuccessCount: number;
  totalErrorCount: number;
  imageCallsCount: number;
  imageSuccessCount: number;
  imageCostPln: number;
  questionCallsCount: number;
  questionCostPln: number;
  visitsToday: number;
  visitsMonth: number;
  visitsTotal: number;
  startsToday: number;
  startsMonth: number;
  startsTotal: number;
  cardsDrawnToday: number;
  cardsDrawnMonth: number;
  cardsDrawnTotal: number;
}

export type ActivityEventType = "visit" | "start";

interface ActivityLogEntry {
  type: ActivityEventType;
  timestamp: string;
  datePl: string;
}

const LOG_DIR = path.resolve(process.cwd(), "logs");
const LOG_FILE = path.join(LOG_DIR, "cost-log.jsonl");
const ACTIVITY_LOG_FILE = path.join(LOG_DIR, "activity-log.jsonl");
const DEFAULT_USD_TO_PLN = 4.05;
const DEFAULT_DAILY_LIMIT_PLN = 10;

let writeQueue: Promise<void> = Promise.resolve();

export function getUsdToPlnRate(): number {
  const parsed = Number(process.env.USD_TO_PLN_RATE);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_USD_TO_PLN;
}

export function getDailyLimitPln(): number {
  const parsed = Number(process.env.DAILY_COST_LIMIT_PLN);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_DAILY_LIMIT_PLN;
}

export function getPolandDateString(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

interface RawUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
  candidatesTokensDetails?: Array<{
    modality?: string;
    tokenCount?: number;
  }>;
}

export function calculateCostFromUsage(
  operation: CostOperation,
  model: string,
  usage?: RawUsageMetadata | null
): { tokens: TokenUsageSummary; costUsd: number; costPln: number } {
  const rate = getUsdToPlnRate();
  const promptTokens = Number(usage?.promptTokenCount ?? 0) || 0;
  const candidatesTokens = Number(usage?.candidatesTokenCount ?? 0) || 0;
  const thinkingTokens = Number(usage?.thoughtsTokenCount ?? 0) || 0;
  const totalTokens =
    Number(usage?.totalTokenCount ?? 0) || promptTokens + candidatesTokens + thinkingTokens;

  let imageOutputTokens = 0;
  if (Array.isArray(usage?.candidatesTokensDetails)) {
    for (const detail of usage.candidatesTokensDetails) {
      if (detail?.modality === "IMAGE" && typeof detail.tokenCount === "number") {
        imageOutputTokens += detail.tokenCount;
      }
    }
  }

  let costUsd = 0;

  if (operation === "image" || model.includes("image")) {
    // gemini-2.5-flash-image: $0.30 / 1M input, $2.50 / 1M text output, $30.00 / 1M image output
    if (imageOutputTokens === 0 && candidatesTokens > 0) {
      imageOutputTokens = candidatesTokens;
    }
    const textOutputTokens = Math.max(0, candidatesTokens - imageOutputTokens) + thinkingTokens;
    costUsd =
      (promptTokens / 1_000_000) * 0.3 +
      (textOutputTokens / 1_000_000) * 2.5 +
      (imageOutputTokens / 1_000_000) * 30.0;

    // Fallback when usageMetadata is missing on a successful image response (assume 1290 image output tokens)
    if (costUsd === 0) {
      imageOutputTokens = 1290;
      costUsd = (1290 / 1_000_000) * 30.0;
    }
  } else {
    // gemini-3.5-flash: $1.50 / 1M input, $9.00 / 1M output (output includes thinking tokens)
    const billableOutputTokens = candidatesTokens + thinkingTokens;
    costUsd =
      (promptTokens / 1_000_000) * 1.5 +
      (billableOutputTokens / 1_000_000) * 9.0;
  }

  const roundedUsd = Number(costUsd.toFixed(6));
  const roundedPln = Number((roundedUsd * rate).toFixed(6));

  return {
    tokens: {
      promptTokens,
      outputTokens: candidatesTokens,
      thinkingTokens,
      imageOutputTokens,
      totalTokens,
    },
    costUsd: roundedUsd,
    costPln: roundedPln,
  };
}

export interface RecordCostInput {
  operation: CostOperation;
  model: string;
  cardName: string;
  status: CostStatus;
  httpStatus: number;
  usage?: RawUsageMetadata | null;
  errorMessage?: string;
}

export function buildCostLogEntry(input: RecordCostInput): CostLogEntry {
  const now = new Date();
  const computed =
    input.status === "success"
      ? calculateCostFromUsage(input.operation, input.model, input.usage)
      : {
          tokens: {
            promptTokens: 0,
            outputTokens: 0,
            thinkingTokens: 0,
            imageOutputTokens: 0,
            totalTokens: 0,
          },
          costUsd: 0,
          costPln: 0,
        };

  return {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: now.toISOString(),
    datePl: getPolandDateString(now),
    operation: input.operation,
    model: input.model,
    cardName: input.cardName,
    status: input.status,
    httpStatus: input.httpStatus,
    tokens: computed.tokens,
    costUsd: computed.costUsd,
    costPln: computed.costPln,
    ...(input.errorMessage ? { errorMessage: input.errorMessage.slice(0, 500) } : {}),
  };
}

export async function recordCostLog(input: RecordCostInput): Promise<CostLogEntry> {
  const entry = buildCostLogEntry(input);

  const line = `${JSON.stringify(entry)}\n`;
  writeQueue = writeQueue
    .then(async () => {
      await mkdir(LOG_DIR, { recursive: true });
      await appendFile(LOG_FILE, line, "utf8");
    })
    .catch((err) => {
      console.error("Failed to write cost log:", err);
    });

  await writeQueue;
  return entry;
}

export async function recordActivityEvent(type: ActivityEventType): Promise<void> {
  const now = new Date();
  const entry: ActivityLogEntry = {
    type,
    timestamp: now.toISOString(),
    datePl: getPolandDateString(now),
  };

  const line = `${JSON.stringify(entry)}\n`;
  writeQueue = writeQueue
    .then(async () => {
      await mkdir(LOG_DIR, { recursive: true });
      await appendFile(ACTIVITY_LOG_FILE, line, "utf8");
    })
    .catch((err) => {
      console.error("Failed to write activity log:", err);
    });

  await writeQueue;
}

export async function readCostLogs(limit = 200): Promise<{
  summary: CostLogSummary;
  entries: CostLogEntry[];
}> {
  const todayDatePl = getPolandDateString();
  const currentMonthPl = todayDatePl.slice(0, 7);
  const dailyLimitPln = getDailyLimitPln();
  const usdToPlnRate = getUsdToPlnRate();

  let raw = "";
  try {
    raw = await readFile(LOG_FILE, "utf8");
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code !== "ENOENT") {
      console.error("Failed to read cost log:", err);
    }
  }

  const allEntries: CostLogEntry[] = [];
  if (raw) {
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as CostLogEntry;
        if (parsed && typeof parsed.timestamp === "string") {
          allEntries.push(parsed);
        }
      } catch {
        // Skip malformed lines
      }
    }
  }

  let rawActivity = "";
  try {
    rawActivity = await readFile(ACTIVITY_LOG_FILE, "utf8");
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    if (code !== "ENOENT") {
      console.error("Failed to read activity log:", err);
    }
  }

  const allActivities: ActivityLogEntry[] = [];
  if (rawActivity) {
    for (const line of rawActivity.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as ActivityLogEntry;
        if (parsed && (parsed.type === "visit" || parsed.type === "start")) {
          allActivities.push(parsed);
        }
      } catch {
        // Skip malformed lines
      }
    }
  }

  const summary: CostLogSummary = {
    todayDatePl,
    currentMonthPl,
    dailyLimitPln,
    usdToPlnRate,
    todayCostPln: 0,
    todayCostUsd: 0,
    todayCalls: 0,
    todaySuccessCount: 0,
    todayErrorCount: 0,
    monthCostPln: 0,
    monthCostUsd: 0,
    monthCalls: 0,
    monthSuccessCount: 0,
    monthErrorCount: 0,
    totalCostPln: 0,
    totalCostUsd: 0,
    totalCalls: allEntries.length,
    totalSuccessCount: 0,
    totalErrorCount: 0,
    imageCallsCount: 0,
    imageSuccessCount: 0,
    imageCostPln: 0,
    questionCallsCount: 0,
    questionCostPln: 0,
    visitsToday: 0,
    visitsMonth: 0,
    visitsTotal: 0,
    startsToday: 0,
    startsMonth: 0,
    startsTotal: 0,
    cardsDrawnToday: 0,
    cardsDrawnMonth: 0,
    cardsDrawnTotal: 0,
  };

  for (const act of allActivities) {
    if (act.type === "visit") {
      summary.visitsTotal += 1;
      if (act.datePl?.startsWith(currentMonthPl)) summary.visitsMonth += 1;
      if (act.datePl === todayDatePl) summary.visitsToday += 1;
    } else if (act.type === "start") {
      summary.startsTotal += 1;
      if (act.datePl?.startsWith(currentMonthPl)) summary.startsMonth += 1;
      if (act.datePl === todayDatePl) summary.startsToday += 1;
    }
  }

  for (const entry of allEntries) {
    summary.totalCostPln += entry.costPln || 0;
    summary.totalCostUsd += entry.costUsd || 0;
    if (entry.status === "success") {
      summary.totalSuccessCount += 1;
    } else {
      summary.totalErrorCount += 1;
    }

    if (entry.operation === "image") {
      summary.imageCallsCount += 1;
      if (entry.status === "success") {
        summary.imageSuccessCount += 1;
      }
      summary.imageCostPln += entry.costPln || 0;
      summary.cardsDrawnTotal += 1;
      if (entry.datePl?.startsWith(currentMonthPl)) summary.cardsDrawnMonth += 1;
      if (entry.datePl === todayDatePl) summary.cardsDrawnToday += 1;
    } else {
      summary.questionCallsCount += 1;
      summary.questionCostPln += entry.costPln || 0;
    }

    if (entry.datePl?.startsWith(currentMonthPl)) {
      summary.monthCalls += 1;
      summary.monthCostPln += entry.costPln || 0;
      summary.monthCostUsd += entry.costUsd || 0;
      if (entry.status === "success") {
        summary.monthSuccessCount += 1;
      } else {
        summary.monthErrorCount += 1;
      }
    }

    if (entry.datePl === todayDatePl) {
      summary.todayCalls += 1;
      summary.todayCostPln += entry.costPln || 0;
      summary.todayCostUsd += entry.costUsd || 0;
      if (entry.status === "success") {
        summary.todaySuccessCount += 1;
      } else {
        summary.todayErrorCount += 1;
      }
    }
  }

  summary.todayCostPln = Number(summary.todayCostPln.toFixed(4));
  summary.todayCostUsd = Number(summary.todayCostUsd.toFixed(6));
  summary.monthCostPln = Number(summary.monthCostPln.toFixed(4));
  summary.monthCostUsd = Number(summary.monthCostUsd.toFixed(6));
  summary.totalCostPln = Number(summary.totalCostPln.toFixed(4));
  summary.totalCostUsd = Number(summary.totalCostUsd.toFixed(6));
  summary.imageCostPln = Number(summary.imageCostPln.toFixed(4));
  summary.questionCostPln = Number(summary.questionCostPln.toFixed(4));

  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 200));
  const entries = allEntries.slice(-safeLimit).reverse();

  return { summary, entries };
}
