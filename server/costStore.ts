import { Redis } from "@upstash/redis";
import {
  ActivityEventType,
  buildCostLogEntry,
  CostLogEntry,
  CostLogSummary,
  getDailyLimitPln,
  getPolandDateString,
  getUsdToPlnRate,
  readCostLogs,
  recordActivityEvent,
  recordCostLog,
  RecordCostInput,
} from "./costLogger.js";

export type { ActivityEventType, CostLogEntry, CostLogSummary, RecordCostInput };
export { getDailyLimitPln, getPolandDateString, getUsdToPlnRate };

let cachedRedis: Redis | null | undefined;

function getRedisClient(): Redis | null {
  if (cachedRedis !== undefined) {
    return cachedRedis;
  }

  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  const kvUrl = process.env.KV_REST_API_URL?.trim();
  const kvToken = process.env.KV_REST_API_TOKEN?.trim();

  const url = upstashUrl && upstashToken ? upstashUrl : kvUrl && kvToken ? kvUrl : "";
  const token = upstashUrl && upstashToken ? upstashToken : kvUrl && kvToken ? kvToken : "";

  if (!url || !token) {
    cachedRedis = null;
    return null;
  }

  cachedRedis = new Redis({ url, token });
  return cachedRedis;
}

function toNum(val: unknown): number {
  const n = Number(val ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function getTodayCostPln(): Promise<number> {
  const redis = getRedisClient();
  if (!redis) {
    const { summary } = await readCostLogs(1);
    return summary.todayCostPln;
  }

  try {
    const todayDatePl = getPolandDateString();
    const raw = await redis.get<number | string>(`costs:day:${todayDatePl}`);
    return toNum(raw);
  } catch (error) {
    console.error("Failed to read today's cost from Redis:", error);
    return 0;
  }
}

export async function recordCost(input: RecordCostInput): Promise<CostLogEntry> {
  const redis = getRedisClient();
  if (!redis) {
    return recordCostLog(input);
  }

  const entry = buildCostLogEntry(input);
  const datePl = entry.datePl;
  const monthPl = datePl.slice(0, 7);

  try {
    const pipeline = redis.pipeline();
    pipeline.lpush("costs:log", JSON.stringify(entry));
    pipeline.ltrim("costs:log", 0, 999);

    if (entry.costPln > 0) {
      pipeline.incrbyfloat(`costs:day:${datePl}`, entry.costPln);
      pipeline.incrbyfloat(`costs:month:${monthPl}`, entry.costPln);
      pipeline.incrbyfloat("costs:total", entry.costPln);
    }
    if (entry.costUsd > 0) {
      pipeline.incrbyfloat(`costs_usd:day:${datePl}`, entry.costUsd);
      pipeline.incrbyfloat(`costs_usd:month:${monthPl}`, entry.costUsd);
      pipeline.incrbyfloat("costs_usd:total", entry.costUsd);
    }

    pipeline.incr(`costs:calls:day:${datePl}`);
    pipeline.incr(`costs:calls:month:${monthPl}`);
    pipeline.incr("costs:calls:total");

    if (entry.status === "success") {
      pipeline.incr(`costs:success:day:${datePl}`);
      pipeline.incr(`costs:success:month:${monthPl}`);
      pipeline.incr("costs:success:total");
    } else {
      pipeline.incr(`costs:error:day:${datePl}`);
      pipeline.incr(`costs:error:month:${monthPl}`);
      pipeline.incr("costs:error:total");
    }

    if (entry.operation === "image") {
      if (entry.costPln > 0) {
        pipeline.incrbyfloat("costs:op:image:pln", entry.costPln);
      }
      pipeline.incr("costs:op:image:calls");
      if (entry.status === "success") {
        pipeline.incr("costs:op:image:success");
      }
      pipeline.incr(`cards:drawn:day:${datePl}`);
      pipeline.incr(`cards:drawn:month:${monthPl}`);
      pipeline.incr("cards:drawn:total");
    } else {
      if (entry.costPln > 0) {
        pipeline.incrbyfloat("costs:op:questions:pln", entry.costPln);
      }
      pipeline.incr("costs:op:questions:calls");
    }

    await pipeline.exec();
  } catch (error) {
    console.error("Failed to record cost in Redis:", error);
  }

  return entry;
}

export async function recordEvent(type: ActivityEventType): Promise<void> {
  const redis = getRedisClient();
  if (!redis) {
    await recordActivityEvent(type);
    return;
  }

  const datePl = getPolandDateString();
  const monthPl = datePl.slice(0, 7);

  try {
    const pipeline = redis.pipeline();
    pipeline.incr(`events:${type}:day:${datePl}`);
    pipeline.incr(`events:${type}:month:${monthPl}`);
    pipeline.incr(`events:${type}:total`);
    await pipeline.exec();
  } catch (error) {
    console.error("Failed to record event in Redis:", error);
  }
}

export async function readSummary(limit = 200): Promise<{
  summary: CostLogSummary;
  entries: CostLogEntry[];
}> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 200)));
  const redis = getRedisClient();
  if (!redis) {
    return readCostLogs(safeLimit);
  }

  const todayDatePl = getPolandDateString();
  const currentMonthPl = todayDatePl.slice(0, 7);
  const dailyLimitPln = getDailyLimitPln();
  const usdToPlnRate = getUsdToPlnRate();

  const keys = [
    `costs:day:${todayDatePl}`,
    `costs_usd:day:${todayDatePl}`,
    `costs:calls:day:${todayDatePl}`,
    `costs:success:day:${todayDatePl}`,
    `costs:error:day:${todayDatePl}`,
    `costs:month:${currentMonthPl}`,
    `costs_usd:month:${currentMonthPl}`,
    `costs:calls:month:${currentMonthPl}`,
    `costs:success:month:${currentMonthPl}`,
    `costs:error:month:${currentMonthPl}`,
    "costs:total",
    "costs_usd:total",
    "costs:calls:total",
    "costs:success:total",
    "costs:error:total",
    "costs:op:image:calls",
    "costs:op:image:success",
    "costs:op:image:pln",
    "costs:op:questions:calls",
    "costs:op:questions:pln",
    `events:visit:day:${todayDatePl}`,
    `events:visit:month:${currentMonthPl}`,
    "events:visit:total",
    `events:start:day:${todayDatePl}`,
    `events:start:month:${currentMonthPl}`,
    "events:start:total",
    `cards:drawn:day:${todayDatePl}`,
    `cards:drawn:month:${currentMonthPl}`,
    "cards:drawn:total",
  ];

  const [rawEntries, counterValues] = await Promise.all([
    redis.lrange<CostLogEntry | string>("costs:log", 0, safeLimit - 1),
    redis.mget<(number | string | null)[]>(...keys),
  ]);

  const entries: CostLogEntry[] = [];
  for (const rawItem of rawEntries ?? []) {
    try {
      const parsed =
        typeof rawItem === "string"
          ? (JSON.parse(rawItem) as CostLogEntry)
          : (rawItem as CostLogEntry);
      if (parsed && typeof parsed.timestamp === "string") {
        entries.push(parsed);
      }
    } catch {
      // Skip malformed entry
    }
  }

  const values = counterValues ?? [];
  const summary: CostLogSummary = {
    todayDatePl,
    currentMonthPl,
    dailyLimitPln,
    usdToPlnRate,
    todayCostPln: Number(toNum(values[0]).toFixed(4)),
    todayCostUsd: Number(toNum(values[1]).toFixed(6)),
    todayCalls: toNum(values[2]),
    todaySuccessCount: toNum(values[3]),
    todayErrorCount: toNum(values[4]),
    monthCostPln: Number(toNum(values[5]).toFixed(4)),
    monthCostUsd: Number(toNum(values[6]).toFixed(6)),
    monthCalls: toNum(values[7]),
    monthSuccessCount: toNum(values[8]),
    monthErrorCount: toNum(values[9]),
    totalCostPln: Number(toNum(values[10]).toFixed(4)),
    totalCostUsd: Number(toNum(values[11]).toFixed(6)),
    totalCalls: toNum(values[12]),
    totalSuccessCount: toNum(values[13]),
    totalErrorCount: toNum(values[14]),
    imageCallsCount: toNum(values[15]),
    imageSuccessCount: toNum(values[16]),
    imageCostPln: Number(toNum(values[17]).toFixed(4)),
    questionCallsCount: toNum(values[18]),
    questionCostPln: Number(toNum(values[19]).toFixed(4)),
    visitsToday: toNum(values[20]),
    visitsMonth: toNum(values[21]),
    visitsTotal: toNum(values[22]),
    startsToday: toNum(values[23]),
    startsMonth: toNum(values[24]),
    startsTotal: toNum(values[25]),
    cardsDrawnToday: toNum(values[26]),
    cardsDrawnMonth: toNum(values[27]),
    cardsDrawnTotal: toNum(values[28]),
  };

  return { summary, entries };
}
