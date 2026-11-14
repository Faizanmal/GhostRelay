import { LivenessResponseSchema } from "@ghostrelay/domain";
import { getEnv } from "@/lib/env";
import { WEB_VERSION } from "@/lib/readiness";

/** Liveness. Never touches the network. */
export function GET(): Response {
  const body = LivenessResponseSchema.parse({
    status: "ok",
    service: getEnv().GR_SERVICE_NAME,
    version: WEB_VERSION,
  });
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
