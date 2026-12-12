import express from "express";
import type { Request, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import questionsHandler from "./api/questions.ts";
import imageHandler from "./api/image.ts";
import costsHandler from "./api/costs.ts";
import metricsEventHandler from "./api/metrics/event.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

  app.all("/api/metrics/event", async (req: Request, res: Response) => {
    await metricsEventHandler(req, res);
  });

  app.all("/api/costs", async (req: Request, res: Response) => {
    await costsHandler(req, res);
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
