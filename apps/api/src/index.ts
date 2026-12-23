/**
 * HirePulse API - Hono app assembly and Worker entrypoint.
 * Module-scope middleware/env flows: `export default app.fetch` style is not
 * used so tests can pass env explicitly via app.request().
 */
import { Hono } from "hono";
import type { Env } from "./env";
import { corsMiddleware, errorHandler, notFoundHandler, secureHeadersMiddleware } from "./middleware/core";
import { hardeningGuard } from "./middleware/hardening";
import { observabilityMiddleware } from "./middleware/observability";
import { healthRoutes } from "./routes/health";
import { meRoutes } from "./routes/me";
import { clerkWebhookRoutes } from "./routes/webhooks-clerk";
import { pingRoutes } from "./routes/pings";
import { jobRoutes, companyRoutes } from "./routes/jobs";
import { uploadRoutes } from "./routes/uploads";
import { applicationRoutes } from "./routes/applications";
import { employerRoutes } from "./routes/employer";
import { adminRoutes } from "./routes/admin";

export function createApp() {
  const app = new Hono<{ Bindings: Env }>();

  app.use(observabilityMiddleware());
  app.use(secureHeadersMiddleware);
  app.use("/api/*", hardeningGuard());
  app.use(async (c, next) => corsMiddleware(c.env)(c, next));

  app.route("/api", healthRoutes);
  app.route("/api", meRoutes);
  app.route("/api", clerkWebhookRoutes);
  app.route("/api", pingRoutes);
  app.route("/api", jobRoutes);
  app.route("/api", companyRoutes);
  app.route("/api", uploadRoutes);
  app.route("/api", applicationRoutes);
  app.route("/api", employerRoutes);
  app.route("/api", adminRoutes);

  app.onError(errorHandler);
  app.notFound(notFoundHandler);

  return app;
}

const app = createApp();

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

// Exported for unit tests.
export { app };
