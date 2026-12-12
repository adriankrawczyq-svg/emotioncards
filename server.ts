import express from "express";
import type { Request, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GeminiHttpError,
  generateImageForCardServer,
  generateQuestionsForCardServer,
} from "./server/gemini.ts";
import { readCostLogs, recordActivityEvent } from "./server/costLogger.ts";
import questionsHandler from "./api/questions.ts";
import imageHandler from "./api/image.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function parseCardPayload(body: unknown): { name: string; description: string } | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const card = record.card;
  if (!card || typeof card !== "object") return null;

  const cardRecord = card as Record<string, unknown>;
  const name = typeof cardRecord.name === "string" ? cardRecord.name.trim() : "";
  const description = typeof cardRecord.description === "string" ? cardRecord.description.trim() : "";

  if (!name || !description || name.length > 200 || description.length > 2000) {
    return null;
  }

  return { name, description };
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === "production";

  app.use(express.json({ limit: "1mb" }));

  app.all("/api/questions", async (req: Request, res: Response) => {
    await questionsHandler(req, res);
  });

  app.all("/api/image", async (req: Request, res: Response) => {
    await imageHandler(req, res);
  });

  app.post("/api/cards/questions", async (req: Request, res: Response) => {
    const card = parseCardPayload(req.body);
    if (!card) {
      res.status(400).json({ error: "Nieprawidłowe dane karty." });
      return;
    }

    try {
      const questions = await generateQuestionsForCardServer(card);
      res.json({ data: questions });
    } catch (error: unknown) {
      const status = error instanceof GeminiHttpError ? error.statusCode : 500;
      const message =
        error instanceof Error
          ? error.message
          : "Nie udało się pobrać pytań. Sprawdź połączenie lub klucz API.";
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/cards/image", async (req: Request, res: Response) => {
    const card = parseCardPayload(req.body);
    if (!card) {
      res.status(400).json({ error: "Nieprawidłowe dane karty." });
      return;
    }

    try {
      const imageUrl = await generateImageForCardServer(card);
      res.json({ data: imageUrl });
    } catch (error: unknown) {
      const status = error instanceof GeminiHttpError ? error.statusCode : 500;
      const message =
        error instanceof Error
          ? error.message
          : "Błąd generowania obrazu. Spróbuj ponownie za chwilę.";
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/metrics/event", async (req: Request, res: Response) => {
    const type = (req.body as { type?: unknown } | undefined)?.type;
    if (type !== "visit" && type !== "start") {
      res.status(400).json({ error: "Nieprawidłowy typ zdarzenia." });
      return;
    }

    try {
      await recordActivityEvent(type);
      res.json({ ok: true });
    } catch (error: unknown) {
      console.error("Failed to record activity event:", error);
      res.status(500).json({ error: "Nie udało się zapisać zdarzenia." });
    }
  });

  app.get("/api/costs", async (req: Request, res: Response) => {
    try {
      const rawLimit = typeof req.query.limit === "string" ? Number(req.query.limit) : 200;
      const payload = await readCostLogs(Number.isFinite(rawLimit) ? rawLimit : 200);
      res.json(payload);
    } catch (error: unknown) {
      console.error("Failed to read cost logs:", error);
      res.status(500).json({ error: "Nie udało się odczytać rejestru kosztów." });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.use((_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
