import { recordEvent } from "../../server/costStore.js";

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => void;
}

function parseBody(rawBody: unknown): Record<string, unknown> | null {
  if (!rawBody) return null;
  if (typeof rawBody === "string") {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof rawBody === "object" ? (rawBody as Record<string, unknown>) : null;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const body = parseBody(req.body);
  const type = body?.type;
  if (type !== "visit" && type !== "start") {
    res.status(400).json({ error: "Nieprawidłowy typ zdarzenia." });
    return;
  }

  try {
    await recordEvent(type);
    res.status(200).json({ ok: true });
  } catch (error: unknown) {
    console.error("Failed to record activity event:", error);
    res.status(500).json({ error: "Nie udało się zapisać zdarzenia." });
  }
}
