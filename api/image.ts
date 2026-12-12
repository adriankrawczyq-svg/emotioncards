import { GoogleGenAI } from "@google/genai";
import { getDailyLimitPln, getTodayCostPln, recordCost } from "../server/costStore.js";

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

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  return raw.replace(/AIza[0-9A-Za-z_-]+/g, "[REDACTED]").slice(0, 500);
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    res.status(500).json({ error: "Brak skonfigurowanego klucza GEMINI_API_KEY na serwerze." });
    return;
  }

  const body = parseBody(req.body);
  const description = typeof body?.description === "string" ? body.description.trim() : "";
  const rawName = typeof body?.name === "string" ? body.name.trim() : "";
  const cardName = (rawName || description.slice(0, 40) || "Karta").slice(0, 80);

  if (!description || description.length > 600) {
    res.status(400).json({
      error: "Nieprawidłowy opis karty. Wymagany jest opis o długości maksymalnie 600 znaków.",
    });
    return;
  }

  const dailyLimitPln = getDailyLimitPln();
  const todayCostPln = await getTodayCostPln();
  if (todayCostPln >= dailyLimitPln) {
    res.status(429).json({
      error: `Osiągnięto dzienny limit kosztów (${dailyLimitPln.toFixed(2).replace(".", ",")} zł). Spróbuj ponownie jutro.`,
    });
    return;
  }

  const model = "gemini-2.5-flash-image";

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const response = await ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            text: `High-quality watercolor masterpiece, ethereal and mystical style. Visual metaphor: ${description}. Soft textures, dreamlike lighting, psychological depth. NO TEXT.`,
          },
        ],
      },
    });

    const parts = response.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (part.thought) continue;
      if (part.inlineData?.data) {
        const mimeType = part.inlineData.mimeType || "image/png";
        await recordCost({
          operation: "image",
          model,
          cardName,
          status: "success",
          httpStatus: 200,
          usage: response.usageMetadata,
        });
        res.status(200).json({ image: `data:${mimeType};base64,${part.inlineData.data}` });
        return;
      }
    }

    await recordCost({
      operation: "image",
      model,
      cardName,
      status: "error",
      httpStatus: 502,
      errorMessage: "Model nie wygenerował obrazu.",
    });
    res.status(502).json({ error: "Model nie wygenerował obrazu." });
  } catch (error: unknown) {
    console.error("Gemini Image Error:", error);
    const errStatus =
      typeof (error as { status?: number })?.status === "number"
        ? (error as { status: number }).status
        : 500;
    await recordCost({
      operation: "image",
      model,
      cardName,
      status: "error",
      httpStatus: errStatus,
      errorMessage: sanitizeErrorMessage(error),
    });
    res.status(500).json({
      error: "Błąd generowania obrazu. Spróbuj ponownie za chwilę.",
    });
  }
}
