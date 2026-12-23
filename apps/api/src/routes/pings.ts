/**
 * TEMPORARY role-guard test routes - proof that requireRole works.
 * Marked clearly; remove before Phase 2.
 */
import { Hono } from "hono";
import { authenticate, requireRole, type AuthContext } from "../middleware/auth";

export const pingRoutes = new Hono<AuthContext>();

// TEMPORARY routes - auth applied per route (never globally).
pingRoutes.get("/candidate/ping", authenticate, requireRole("candidate"), (c) =>
  c.json({ ok: true, role: "candidate", clerkId: c.get("clerkId") }),
);

pingRoutes.get("/employer/ping", authenticate, requireRole("employer"), (c) =>
  c.json({ ok: true, role: "employer", clerkId: c.get("clerkId") }),
);

pingRoutes.get("/admin/ping", authenticate, requireRole("admin"), (c) =>
  c.json({ ok: true, role: "admin", clerkId: c.get("clerkId") }),
);

