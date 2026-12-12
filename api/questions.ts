import { GoogleGenAI, Type } from "@google/genai";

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
      model: "gemini-3-flash-preview",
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
        maxOutputTokens: 1024,
      },
    });

    const text = response.text?.trim();
    if (!text) {
      res.status(502).json({ error: "Model zwrócił pustą odpowiedź." });
      return;
    }

    const questions = JSON.parse(text);
    if (!Array.isArray(questions) || questions.some((item) => typeof item !== "string")) {
      res.status(502).json({ error: "Model zwrócił nieprawidłowy format pytań." });
      return;
    }

    res.status(200).json({ questions });
  } catch (error: unknown) {
    console.error("Gemini Questions Error:", error);
    res.status(500).json({
      error: "Nie udało się pobrać pytań. Sprawdź połączenie lub klucz API.",
    });
  }
}
