import crypto from "node:crypto";
import { readSummary } from "../server/costStore.ts";

interface ApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, unknown>;
  headers?: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => void;
}

function isValidAdminPassword(provided: string, expected: string): boolean {
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function parseLimit(req: ApiRequest): number {
  let rawLimit: string | undefined;
  const queryVal = req.query?.limit;
  if (typeof queryVal === "string") {
    rawLimit = queryVal;
  } else if (Array.isArray(queryVal) && typeof queryVal[0] === "string") {
    rawLimit = queryVal[0];
  } else if (typeof req.url === "string") {
    try {
      const url = new URL(req.url, "http://localhost");
      rawLimit = url.searchParams.get("limit") ?? undefined;
    } catch {
      rawLimit = undefined;
    }
  }

  const parsed = Number(rawLimit);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 200;
  }
  return Math.max(1, Math.min(500, Math.floor(parsed)));
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const expectedPassword = process.env.COSTS_ADMIN_PASSWORD?.trim();
  const rawHeader = req.headers?.["x-admin-password"];
  const providedPassword = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim() || "";

  if (!expectedPassword || !providedPassword || !isValidAdminPassword(providedPassword, expectedPassword)) {
    res.status(401).json({ error: "Złe hasło" });
    return;
  }

  try {
    const limit = parseLimit(req);
    const payload = await readSummary(limit);
    res.status(200).json(payload);
  } catch (error: unknown) {
    console.error("Failed to read cost summary:", error);
    res.status(500).json({ error: "Nie udało się odczytać rejestru kosztów." });
  }
}
