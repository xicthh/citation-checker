import type { DatabaseClient } from "../types";
import { pruneExpiredLookupCache } from "./db";

export const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function fireAndForget(promise: Promise<unknown>): void {
  promise.catch((error) => {
    console.error(
      JSON.stringify({
        message: "background task failed",
        error: error instanceof Error ? error.message : String(error),
      })
    );
  });
}

export function startCachePruner(
  db: DatabaseClient,
  intervalMs: number = ONE_DAY_MS
): ReturnType<typeof setInterval> {
  const timer = setInterval(() => {
    fireAndForget(
      pruneExpiredLookupCache(db).then((deleted) => {
        console.log(
          JSON.stringify({
            message: "lookup cache pruned",
            deletedRows: deleted,
          })
        );
      })
    );
  }, intervalMs);
  timer.unref();
  return timer;
}
