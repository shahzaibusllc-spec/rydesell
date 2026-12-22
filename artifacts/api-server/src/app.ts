import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
  getClerkProxyHost,
} from "./middlewares/clerkProxyMiddleware";
import { logger } from "./lib/logger";
import { ensureSeedData } from "./lib/seed";
import { loadPublicSharePayload, renderSharePageMetaHtml } from "./lib/sharePageMeta";
import router from "./routes";

const app: Express = express();

// Trust Replit's reverse proxy so req.ip and x-forwarded-* headers reflect the real client
app.set("trust proxy", true);

app.use((req, res, next) => {
  const forwardedHost = req.headers["x-forwarded-host"];
  const rawHost =
    (typeof forwardedHost === "string" ? forwardedHost.split(",")[0] : undefined) ||
    req.headers.host ||
    "";
  const hostname = rawHost.trim().toLowerCase().replace(/:\d+$/, "");
  if (hostname === "www.rydesell.cc") {
    res.redirect(301, `https://rydesell.cc${req.originalUrl}`);
    return;
  }
  next();
});

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

// Clerk proxy middleware MUST come before body parsers
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

app.use(cors({ credentials: true, origin: true }));
app.use(cookieParser());

// Raw body specifically for Stripe webhook signature verification
app.use("/api/webhooks/stripe", express.raw({ type: "application/json" }));

// Standard JSON parser with 35MB ceiling for mobile audio recordings
app.use(express.json({ limit: "35mb" }));
app.use(express.urlencoded({ extended: true, limit: "35mb" }));

// Canonical Replit-managed Clerk middleware
app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);

app.use("/api", router);

// Server-side Open Graph + noindex meta injection for /car/:slug (production & direct hits)
app.get("/car/:slug", async (req, res, next): Promise<void> => {
  try {
    const slug = String(req.params.slug || "");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");

    const distHtmlCandidates = [
      path.resolve(process.cwd(), "artifacts/rydsell/dist/public/index.html"),
      path.resolve(process.cwd(), "../rydsell/dist/public/index.html"),
      path.resolve(process.cwd(), "artifacts/rydsell/index.html"),
    ];
    const htmlPath = distHtmlCandidates.find((p) => fs.existsSync(p));
    if (!htmlPath) {
      next();
      return;
    }

    const baseHtml = fs.readFileSync(htmlPath, "utf8");
    const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0]?.trim() || req.protocol || "https";
    const host = (req.headers["x-forwarded-host"] as string)?.split(",")[0]?.trim() || req.get("host") || "rydesell.cc";
    const origin = `${proto}://${host}`;

    const payload = await loadPublicSharePayload(slug);
    const rendered = renderSharePageMetaHtml(baseHtml, payload, origin);
    res.status(200).setHeader("Content-Type", "text/html; charset=utf-8").send(rendered);
  } catch (err) {
    next(err);
  }
});

// Handle oversized JSON bodies cleanly instead of crashing with an HTML parser error
app.use(
  (
    err: { status?: number; type?: string; message?: string },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (err?.type === "entity.too.large" || err?.status === 413) {
      res.status(413).json({
        error: "Audio clip exceeds the 10 MB limit. Please record a shorter clip or upload a smaller file.",
      });
      return;
    }
    next(err);
  },
);

// Ensure initial RydSell product catalogue and country profiles exist
void ensureSeedData();

export default app;
