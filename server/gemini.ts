import { GoogleGenAI, Type } from "@google/genai";
import { recordCostLog } from "./costLogger.ts";

export interface CardPromptInput {
  name: string;
  description: string;
}

export class GeminiHttpError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = "GeminiHttpError";
    this.statusCode = statusCode;
  }
}

let cachedApiKey: string | undefined;
let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.CUSTOM_GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiHttpError(
      "Klucz GEMINI_API_KEY nie jest skonfigurowany na serwerze. Ustaw go w panelu Settings > Secrets.",
      503
    );
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedApiKey = apiKey;
  }

  return cachedClient;
}

function mapGeminiError(error: unknown, fallbackMessage: string): GeminiHttpError {
  if (error instanceof GeminiHttpError) {
    return error;
  }

  const errObj = error as { status?: number; code?: number; message?: string };
  const status = typeof errObj?.status === "number" ? errObj.status : typeof errObj?.code === "number" ? errObj.code : 500;
  const rawMessage = errObj?.message || "";

  if (
    status === 401 ||
    status === 403 ||
    rawMessage.includes("UNAUTHENTICATED") ||
    rawMessage.includes("ACCOUNT_STATE_INVALID") ||
    rawMessage.includes("PERMISSION_DENIED") ||
    rawMessage.includes("API_KEY_INVALID")
  ) {
    return new GeminiHttpError(
      "Klucz API jest nieaktywny lub nieprawidłowy. Zaktualizuj aktywny klucz w panelu Settings > Secrets.",
      status === 401 ? 401 : status === 403 ? 403 : 400
    );
  }

  if (status === 429 || rawMessage.includes("RESOURCE_EXHAUSTED")) {
    return new GeminiHttpError(
      "Przekroczono limit zapytań lub model wymaga płatnego klucza API w panelu Settings > Secrets.",
      429
    );
  }

  if (status === 404 || rawMessage.includes("NOT_FOUND")) {
    return new GeminiHttpError(
      "Wybrany model Gemini jest niedostępny.",
      404
    );
  }

  return new GeminiHttpError(fallbackMessage, status >= 400 && status < 600 ? status : 500);
}

async function withRetry<T>(operation: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation();
    } catch (error: unknown) {
      lastError = error;
      const errObj = error as { status?: number };
      const status = errObj?.status;
      const isRetryable = status === 500 || status === 502 || status === 503 || status === 504;
      if (!isRetryable || attempt === maxRetries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

export async function generateQuestionsForCardServer(card: CardPromptInput): Promise<string[]> {
  const model = "gemini-4-hydrogen";
  try {
    const ai = getAiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model,
        contents: `Jesteś doświadczonym terapeutą pracującym z kartami metaforycznymi. Twoim zadaniem jest wygenerowanie 4 konkretnych i głębokich pytań dla osoby, która właśnie wylosowała kartę: "${card.name}". 
      Metafora wizualna tej karty to: ${card.description}.
      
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
        },
      })
    );

    const text = response.text?.trim();
    if (!text) {
      throw new GeminiHttpError("Model zwrócił pustą odpowiedź.", 502);
    }

    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
      throw new GeminiHttpError("Model zwrócił nieprawidłowy format pytań.", 502);
    }

    await recordCostLog({
      operation: "questions",
      model,
      cardName: card.name,
      status: "success",
      httpStatus: 200,
      usage: response.usageMetadata,
    });

    return parsed;
  } catch (error: unknown) {
    console.error("Gemini Questions Error:", error);
    const mapped = mapGeminiError(error, "Nie udało się pobrać pytań. Sprawdź połączenie lub klucz API.");
    const rawMsg = error instanceof Error ? error.message : mapped.message;
    await recordCostLog({
      operation: "questions",
      model,
      cardName: card.name,
      status: "error",
      httpStatus: mapped.statusCode,
      errorMessage: rawMsg,
    });
    throw mapped;
  }
}

export async function generateImageForCardServer(card: CardPromptInput): Promise<string> {
  const model = "gemini-3.1-flash-lite-image";
  try {
    const ai = getAiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              text: `High-quality watercolor masterpiece, ethereal and mystical style. Visual metaphor: ${card.description}. Soft textures, dreamlike lighting, psychological depth. NO TEXT.`,
            },
          ],
        },
      })
    );

    const parts = response.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (part.thought) continue;
      if (part.inlineData?.data) {
        const mimeType = part.inlineData.mimeType ?? "image/png";
        await recordCostLog({
          operation: "image",
          model,
          cardName: card.name,
          status: "success",
          httpStatus: 200,
          usage: response.usageMetadata,
        });
        return `data:${mimeType};base64,${part.inlineData.data}`;
      }
    }

    throw new GeminiHttpError("Model nie wygenerował obrazu.", 502);
  } catch (error: unknown) {
    console.error("Gemini Image Error:", error);
    const mapped = mapGeminiError(error, "Błąd generowania obrazu. Spróbuj ponownie za chwilę.");
    const rawMsg = error instanceof Error ? error.message : mapped.message;
    await recordCostLog({
      operation: "image",
      model,
      cardName: card.name,
      status: "error",
      httpStatus: mapped.statusCode,
      errorMessage: rawMsg,
    });
    throw mapped;
  }
}
