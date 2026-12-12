import { GoogleGenAI, Type } from "@google/genai";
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
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const description = typeof body?.description === "string" ? body.description.trim() : "";

  if (!name || !description || name.length > 80 || description.length > 600) {
    res.status(400).json({
      error: "Nieprawidłowe dane karty. Nazwa (max 80 znaków) i opis (max 600 znaków) są wymagane.",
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

  const model = "gemini-3.5-flash";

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
      contents: `Jesteś doświadczonym terapeutą pracującym z kartami metaforycznymi. Twoim zadaniem jest wygenerowanie 4 konkretnych i głębokich pytań dla osoby, która właśnie wylosowała kartę: "${name}". 
      Metafora wizualna tej karty to: ${description}.
      
      Struktura pytań MUSI odpowiadać tym czterem etapom:
      1. Pierwsze poruszenie (skup się na tym, co pojawia się jako pierwsze: obraz, słowo, spontaniczna reakcja bez analizowania).
      2. Związek z Twoim „teraz” (skup się na obecnej sytuacji życiowej, relacjach, pracy lub zmianie znaczenia tego symbolu w czasie).
      3. Mechanizm pod spodem (skup się na sposobie działania, napięciu między siłami lub tym, co się dzieje, gdy ta emocja jest ignorowana).
      4. Integracja – najważniejsze pytanie (skup się na jednym małym, konkretnym kroku 'na teraz', który pozwoli temu przesłaniu zadziałać).

      Zwróć TYLKO tablicę 4 stringów w formacie JSON, gdzie każdy string zawiera nagłówek etapu i samo pytanie.`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        maxOutputTokens: 2048,
      },
    });

    const text = response.text?.trim();
    if (!text) {
      await recordCost({
        operation: "questions",
        model,
        cardName: name,
        status: "error",
        httpStatus: 502,
        errorMessage: "Model zwrócił pustą odpowiedź.",
      });
      res.status(502).json({ error: "Model zwrócił pustą odpowiedź." });
      return;
    }

    const questions = JSON.parse(text);
    if (!Array.isArray(questions) || questions.some((item) => typeof item !== "string")) {
      await recordCost({
        operation: "questions",
        model,
        cardName: name,
        status: "error",
        httpStatus: 502,
        errorMessage: "Model zwrócił nieprawidłowy format pytań.",
      });
      res.status(502).json({ error: "Model zwrócił nieprawidłowy format pytań." });
      return;
    }

    await recordCost({
      operation: "questions",
      model,
      cardName: name,
      status: "success",
      httpStatus: 200,
      usage: response.usageMetadata,
    });

    res.status(200).json({ questions });
  } catch (error: unknown) {
    console.error("Gemini Questions Error:", error);
    const errStatus =
      typeof (error as { status?: number })?.status === "number"
        ? (error as { status: number }).status
        : 500;
    await recordCost({
      operation: "questions",
      model,
      cardName: name,
      status: "error",
      httpStatus: errStatus,
      errorMessage: sanitizeErrorMessage(error),
    });
    res.status(500).json({
      error: "Nie udało się pobrać pytań. Sprawdź połączenie lub klucz API.",
    });
  }
}
