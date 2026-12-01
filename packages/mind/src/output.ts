/**
 * Parsing of model output. Models are asked for a single JSON object; anything else is malformed. Parsing never
 * throws and never trusts structure: the result is validated with a strict Zod schema by the caller.
 */
export const MAX_OUTPUT_CHARS = 32_000;

export type ParseResult = { ok: true; value: unknown } | { ok: false; error: string };

/** Extract one JSON object from model text (tolerates a surrounding code fence and leading prose). */
export function parseModelJson(text: string): ParseResult {
  if (text.length > MAX_OUTPUT_CHARS)
    return { ok: false, error: `output exceeds ${String(MAX_OUTPUT_CHARS)} characters` };
  let s = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(s);
  if (fence?.[1] !== undefined) s = fence[1];
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "no JSON object in output" };
  try {
    const value = JSON.parse(s.slice(start, end + 1)) as unknown;
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return { ok: false, error: "output is not a JSON object" };
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${(e as Error).message.slice(0, 120)}` };
  }
}

/** Short, model-readable description of schema issues (for one repair attempt). */
export function describeIssues(
  issues: readonly { path: PropertyKey[]; message: string }[],
): string {
  return issues
    .slice(0, 6)
    .map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}
