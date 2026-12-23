/**
 * ExecutionContext access shared by all DB helpers. Kept separate from
 * mongo.ts so tests that mock mongo.ts can still use the real accessor.
 */
export interface ExecCtx {
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * Safe ExecutionContext accessor: c.executionCtx throws outside workerd
 * (vitest, scripts). There is nothing to keep alive there, so undefined is
 * the correct value.
 */
export function execCtx(c: { executionCtx: unknown }): ExecCtx | undefined {
  try {
    return c.executionCtx as ExecCtx;
  } catch {
    return undefined;
  }
}
