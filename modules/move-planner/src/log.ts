import type { Diagnostics, Level, Lifecycle } from "./diagnostics";
export function diagnostics(): Diagnostics | undefined {
  try {
    return (globalThis as any).__lichessMovePlannerDiagnosticsInternal;
  } catch {
    return undefined;
  }
}
export const log = (
  level: Level,
  category: string,
  message: string,
  data: unknown = {},
) => diagnostics()?.log(level, category, message, data);
export const change = (
  key: string,
  level: Level,
  category: string,
  message: string,
  data: unknown,
  repeatMs?: number,
) => diagnostics()?.change(key, level, category, message, data, repeatMs);
export const reportError = (
  subsystem: string,
  operation: string,
  error: unknown,
  data: unknown = {},
) => diagnostics()?.error(subsystem, operation, error, data);
export const patch = (data: Record<string, unknown>) =>
  diagnostics()?.patch(data);
export const lifecycle = (state: Lifecycle, reason: string) =>
  diagnostics()?.setLifecycle(state, reason);
export function guard<T extends (...args: any[]) => any>(
  subsystem: string,
  operation: string,
  fn: T,
): T {
  return ((...args: any[]) => {
    try {
      return fn(...args);
    } catch (error) {
      reportError(subsystem, operation, error);
      lifecycle("ERROR", `${subsystem}: ${operation}`);
    }
  }) as T;
}
