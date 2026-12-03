# GhostRelay – Critical Fixes Checklist
**Time Estimate:** 45 minutes  
**Blocking:** Yes (before final merge)  
**Severity:** CRITICAL (all must pass for production)

---

## ✅ Fix 1: Auto-Fix Prettier Formatting (1 minute)

```bash
cd /path/to/kiroween
pnpm format
```

**Expected output:**
```
prettier --write .
# Lists all fixed files
# Exit code: 0
```

**Files affected:** 52 (components, tests, config, datasets)

**Verification:**
```bash
pnpm format --check  # Should show no diffs
```

**Status:** ⏱️ **1 minute**

---

## ✅ Fix 2: Fix TypeScript Errors (20 minutes)

### Step 1: Update tsconfig.json (2 minutes)

**File:** `packages/blackout/tsconfig.json`

**Current:**
```json
{
  "extends": "../../tsconfig.json",
  "compilerOptions": {
    "outDir": "./dist"
  },
  "include": ["src"]
}
```

**New:**
```json
{
  "extends": "../../tsconfig.json",
  "compilerOptions": {
    "outDir": "./dist",
    "lib": ["ES2024", "DOM"],
    "types": ["vitest/globals"]
  },
  "include": ["src"]
}
```

**Why:** Adds global API declarations (TextEncoder, setTimeout, etc.) and Vitest types.

### Step 2: Add Missing Type Imports (10 minutes)

**Files to edit:**
- `packages/blackout/src/faults/index.ts` (import Fault types)
- `packages/blackout/src/scenarios/index.ts` (import PartitionFault, etc.)
- Any file using `Fault`, `DropFault`, `DuplicateFault`, `ClockSkewFault`, etc.

**Pattern:**
```typescript
// Before
export function createFault(): { type: Fault } {
  // TS Error: Cannot find name 'Fault'
}

// After
import type { Fault, PartitionFault, DropFault } from "./faults";

export function createFault(): { type: Fault } {
  // ✓ Fixed
}
```

### Step 3: Fix exactOptionalPropertyTypes Violations (5 minutes)

**Pattern:**
```typescript
// Before
export function getDetail(): { detail?: string } {
  return { detail: undefined };  // TS Error: undefined not assignable to string
}

// After (Option 1: Accept undefined explicitly)
export function getDetail(): { detail?: string | undefined } {
  return { detail: undefined };  // ✓ Fixed
}

// After (Option 2: Never return undefined)
export function getDetail(): { detail?: string } {
  const value = "something";
  return value ? { detail: value } : {};  // ✓ Fixed
}
```

### Step 4: Verify TypeScript Passes (3 minutes)

```bash
pnpm typecheck
```

**Expected output:**
```
$ tsc -p tsconfig.json
# No errors
```

**Status:** ⏱️ **20 minutes**

---

## ✅ Fix 3: Fix ESLint Errors (30 minutes)

**Total errors:** 46 across 8 files in `@ghostrelay/blackout`

### By File & Error Type

**packages/blackout/src/assertions/index.ts (5 errors)**

| Error | Type | Fix |
|-------|------|-----|
| `afterEach` unused | @typescript-eslint/no-unused-vars | Remove import or use in test |
| `Fault` unused | Same | Remove unused Fault type |
| Unsafe `any` on param | @typescript-eslint/no-explicit-any | Add specific type (use Zod schema) |
| Unsafe `any` on return | Same | Add specific type |
| Non-null assertion `!` | @typescript-eslint/no-non-null-assertion | Use optional chaining or type guard |

**Fix approach:**
```typescript
// Before
import { afterEach } from 'vitest';
import { Fault } from './faults';

export function evaluateAssertion(input: any): any {
  const result = process(input)!;
  return result;
}

// After
import type { AssertionSchema } from './schemas';  // Zod schema
import { z } from 'zod';

export function evaluateAssertion(input: unknown): AssertionSchema {
  const parsed = AssertionSchema.parse(input);  // Type-safe
  return parsed;
}
```

**packages/blackout/src/definition/schema.ts (8 errors)**

| Error | Type | Count |
|-------|------|-------|
| Cannot find name `Fault` | Missing import | 3 |
| Cannot find name `PartitionFault` | Missing import | 1 |
| Cannot find name `DropFault` | Missing import | 1 |
| Cannot find name `DuplicateFault` | Missing import | 1 |
| Cannot find name `ClockSkewFault` | Missing import | 1 |
| Unsafe `any` | @typescript-eslint/no-explicit-any | 1 |

**Fix approach:**
```typescript
// Before
export function createFaultDefinition(): ExperimentDefinition {
  return {
    faults: [
      { type: Fault, ... },  // TS Error: Cannot find name 'Fault'
      { type: PartitionFault, ... },
      { type: DropFault, ... }
    ]
  };
}

// After
import type {
  Fault,
  PartitionFault,
  DropFault,
  DuplicateFault,
  ClockSkewFault
} from './faults';

export function createFaultDefinition(): ExperimentDefinition {
  return {
    faults: [
      { type: Fault, ... },  // ✓ Fixed
      { type: PartitionFault, ... },
      { type: DropFault, ... }
    ]
  };
}
```

**packages/blackout/src/faults/index.ts (8 errors)**

| Error | Type | Fix |
|-------|------|-----|
| `setTimeout` not found | Missing global (needs DOM lib) | ✓ Fixed by tsconfig.json update |
| `clearTimeout` not found | Same | ✓ Fixed by tsconfig.json update |
| Unused `params` | @typescript-eslint/no-unused-vars | Use in function or remove |
| Unsafe `any` | @typescript-eslint/no-explicit-any | Add specific type |
| `async` without `await` | @typescript-eslint/require-await | Add await or remove async |

**Fix approach:**
```typescript
// Before
async function arm(fault: any): any {
  // No await anywhere; async unnecessary
  return fault;
}

export function withDelay(ms: any) {
  setTimeout(() => {}, ms);  // TS Error: Cannot find name 'setTimeout'
}

// After
function arm(fault: FaultType): FaultType {
  // Removed async (no await)
  return fault;
}

export function withDelay(ms: number) {
  // ✓ setTimeout now available from DOM lib
  setTimeout(() => {}, ms);
}
```

**packages/blackout/src/runner/index.ts (6 errors)**

| Error | Type | Fix |
|-------|------|-----|
| `setTimeout` not found | Missing global | ✓ Fixed by tsconfig.json |
| `clearTimeout` not found | Same | ✓ Fixed by tsconfig.json |
| `async` without `await` | @typescript-eslint/require-await | Remove async or add await |
| Unsafe operations | Various | Add type guards |

**packages/blackout/src/*.test.ts (remaining errors)**

Similar patterns: unused variables, unsafe any, missing awaits.

### Step 1: Identify All Issues

```bash
pnpm lint --format json > /tmp/eslint-report.json
# Review report to understand exact issues
```

### Step 2: Fix Systematically

```bash
# Edit each file listed above
# Remove unused imports
# Replace 'any' with specific types
# Add 'await' or remove 'async'
# Add type imports from './faults'
```

### Step 3: Verify ESLint Passes

```bash
pnpm lint
```

**Expected output:**
```
✓ No errors
```

**Status:** ⏱️ **30 minutes** (mostly removal/addition of imports)

---

## ✅ Fix 4: Patch npm CVEs (5 minutes)

### CVE-1: minimatch DoS (Moderate Severity)

**Current:** 7.0.0–11.0.0 (vulnerable)  
**Fix:** Upgrade to 11.0.1+

```bash
pnpm add -D minimatch@latest
# Updates pnpm-lock.yaml
```

**Verify:**
```bash
pnpm audit --prod  # Should show 0 vulnerabilities
```

### CVE-2: cross-spawn Windows Injection (Critical Severity)

**Current:** 7.0.0–7.1.0 (vulnerable)  
**Package:** Transitive dependency (eslint-plugin-import or typescript-eslint)

**Fix approach:**

```bash
# Option 1: Update the intermediate package
pnpm up eslint-plugin-import  # or typescript-eslint
# This pulls a newer cross-spawn version transitively

# Option 2: If Option 1 doesn't work, force a newer version
pnpm add -D cross-spawn@latest
```

**Verify:**
```bash
pnpm audit --prod  # Should show 0 vulnerabilities
pnpm audit  # May show 0 (dev-only is acceptable, but patch anyway)
```

**Status:** ⏱️ **5 minutes**

---

## ✅ Full Verification (3 minutes)

After all fixes, run the complete verification:

```bash
# 1. Format
pnpm format --check
# Expected: No diffs

# 2. Lint
pnpm lint
# Expected: No errors

# 3. Type check
pnpm typecheck
# Expected: No errors

# 4. Security audit
pnpm audit --prod
# Expected: 0 vulnerabilities

# 5. Build
pnpm build
# Expected: Successful

# 6. Run tests
pnpm verify
# Expected: 523+ unit tests pass, E2E mostly pass
```

**Status:** ⏱️ **3 minutes**

---

## 🔄 Git Workflow

```bash
# 1. Create a fix branch (optional, but recommended)
git checkout -b fix/static-analysis

# 2. Apply all fixes
# ... (follow steps 1-4 above)

# 3. Stage changes
git add -A

# 4. Commit with clear message
git commit -m "fix: resolve linting, typecheck, and formatting violations

- @ghostrelay/blackout: add missing DOM/Node.js lib declarations (tsconfig.json)
- @ghostrelay/blackout: add missing type imports for Fault, PartitionFault, etc.
- @ghostrelay/blackout: remove unused imports (Fault, afterEach, etc.)
- @ghostrelay/blackout: replace 'any' with specific types (Zod schemas, domain types)
- @ghostrelay/blackout: add 'await' to async functions or remove 'async' keyword
- Fix: Prettier formatting (52 files, auto-fixed)
- Fix: Patch npm CVEs (minimatch 11.0.1+, cross-spawn latest)
- All linting, typecheck, and formatting checks now pass
- 523+ unit tests still passing"

# 5. Verify no regressions
pnpm verify

# 6. Push to main (or create PR)
git push origin fix/static-analysis
# Then merge PR or push directly to main if appropriate
```

---

## ⏱️ Time Summary

| Task | Time | Effort |
|------|------|--------|
| Prettier auto-fix | 1 min | Trivial |
| TypeScript errors | 20 min | Medium |
| ESLint errors | 30 min | Medium (mostly imports) |
| npm CVEs | 5 min | Trivial |
| Verification | 3 min | Trivial |
| **TOTAL** | **59 minutes** | **Moderate** |

---

## 📋 Checklist

- [ ] Run `pnpm format`
- [ ] Update `packages/blackout/tsconfig.json` (add lib declarations)
- [ ] Add missing type imports to Blackout files
- [ ] Fix exactOptionalPropertyTypes violations
- [ ] Remove unused variables
- [ ] Replace `any` types with Zod schemas / domain types
- [ ] Add `await` or remove `async` from functions
- [ ] Run `pnpm lint` (should pass)
- [ ] Run `pnpm typecheck` (should pass)
- [ ] Run `pnpm add -D minimatch@latest` (CVE patch)
- [ ] Update cross-spawn transitively or force latest
- [ ] Run `pnpm audit --prod` (0 vulnerabilities)
- [ ] Run `pnpm verify` (all tests pass)
- [ ] Commit with clear message
- [ ] Push to main

---

## ✅ Sign-Off

After all fixes:
- ✅ Prettier: 0 violations
- ✅ ESLint: 0 errors
- ✅ TypeScript: 0 errors
- ✅ npm Audit: 0 prod vulnerabilities
- ✅ All tests: 523+ passing
- ✅ Build: Successful
- ✅ **Ready for judges' evaluation**

---

**Next Step:** After completing all fixes, run `pnpm verify` and ensure all tests pass. Then commit and push to `main`. System is ready for judges' evaluation.

