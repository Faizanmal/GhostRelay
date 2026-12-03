import { z } from "zod";

// The CSP (src/proxy.ts) has no 'unsafe-eval'. Zod 4 would probe `Function("")` before its JIT fast path,
// fall back on failure and leave a CSP violation report; jitless mode skips the probe. Same output, no eval.
z.config({ jitless: true });
