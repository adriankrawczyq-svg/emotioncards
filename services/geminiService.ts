import { EmotionCard } from "../types";

export interface GenerationResult<T> {
  data: T | null;
  error?: string;
}

export const generateQuestionsForCard = async (card: EmotionCard): Promise<GenerationResult<string[]>> => {
  try {
    const response = await fetch("/api/questions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: card.name,
        description: card.description,
      }),
    });

    const payload = (await response.json().catch(() => null)) as
      | { questions?: string[]; error?: string }
      | null;

    if (!response.ok || !Array.isArray(payload?.questions)) {
      return {
        data: null,
        error: payload?.error || "Nie udało się pobrać pytań. Sprawdź połączenie lub klucz API.",
      };
    }

    return { data: payload.questions };
  } catch (error: unknown) {
    console.error("Gemini Questions Error:", error);
    return {
      data: null,
      error: "Nie udało się pobrać pytań. Sprawdź połączenie lub klucz API.",
    };
  }
};

export const generateImageForCard = async (card: EmotionCard): Promise<GenerationResult<string>> => {
  try {
    const response = await fetch("/api/image", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: card.name,
        description: card.description,
      }),
    });

    const payload = (await response.json().catch(() => null)) as
      | { image?: string; error?: string }
      | null;

    if (!response.ok || typeof payload?.image !== "string" || !payload.image) {
      return {
        data: null,
        error: payload?.error || "Błąd generowania obrazu. Spróbuj ponownie za chwilę.",
      };
    }

    return { data: payload.image };
  } catch (error: unknown) {
    console.error("Gemini Image Error:", error);
    return {
      data: null,
      error: "Błąd generowania obrazu. Spróbuj ponownie za chwilę.",
    };
  }
};

export const getFallbackQuestions = () => [
  "1. Pierwsze poruszenie: Co pojawia się w Tobie jako pierwsze, gdy widzisz tę kartę (obraz, słowo)?",
  "2. Związek z Twoim „teraz”: Jak ta emocja odnosi się do Twojej obecnej sytuacji życiowej lub relacji?",
  "3. Mechanizm pod spodem: Co ta karta mówi o Twoim sposobie działania i ewentualnym napięciu wewnątrz?",
  "4. Integracja – najważniejsze pytanie: Jaki jeden mały, konkretny krok możesz zrobić dzisiaj, by to przesłanie zadziałało?"
];
