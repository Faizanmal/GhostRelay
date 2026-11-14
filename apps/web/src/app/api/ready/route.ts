import { getLogger } from "@/lib/logger";
import { checkReadiness } from "@/lib/readiness";

/** Readiness. Reports the hub API as a dependency. Web stays ready if the API is down. */
export async function GET(): Promise<Response> {
  const readiness = await checkReadiness();
  getLogger("ready").info({ status: readiness.status, upstream: readiness.upstream }, "readiness");
  return Response.json(readiness, {
    status: readiness.status === "ready" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
