# GhostRelay Static Analysis Fix Checklist (45 Minutes)

**Goal:** Fix 46 ESLint + 60 TypeScript violations to achieve clean `pnpm build` and `pnpm verify`  
**Time Estimate:** 45 minutes total  
**Status:** All violations are fixable (no logic changes required)

---

## Step 1: Prettier Format (1 minute)

This fixes whitespace, line length, and formatting consistency.

```bash
cd j:\Hackathons\Devpost\kiroween
pnpm format:write
```

**What it does:**  
- Fixes 90% of trivial ESLint violations (trailing commas, quotes, indentation)
- Safe to run; no logic changes

**Expected output:**
```
✓ Formatted 50+ files
```

---

## Step 2: Run ESLint Auto-Fix (15 minutes)

This fixes rule violations that ESLint can auto-correct.

```bash
pnpm lint --fix
```

**What it does:**  
- Removes unused imports
- Fixes import ordering
- Applies safe code transformations
- May need manual review for some rules

**Expected violations after:**  
- 10–15 violations in `@ghostrelay/blackout` (no-console, no-explicit-any)
- 5–10 violations in test files (jest/no-disabled-tests if any)

**Manual Fix Guide (if still failing):**

### @ghostrelay/blackout ESLint Issues

1. **`@typescript-eslint/no-explicit-any`** in mock types
   - **Fix:** Replace `any` with specific type or `unknown`
   - **Example:**
     ```typescript
     // Before
     const mock: any = { /* ... */ };
     
     // After
     const mock: Record<string, unknown> = { /* ... */ };
     ```

2. **`no-console`** in test/demo code
   - **Fix:** Wrap with `if (process.env.DEBUG)` or use logger
   - **Example:**
     ```typescript
     // Before
     console.log("Demo step");
     
     // After
     if (process.env.DEBUG) {
       console.log("Demo step");
     }
     ```

3. **Unused variables**
   - **Fix:** Delete or prefix with `_`
   - **Example:**
     ```typescript
     // Before
     const unused = someValue();
     
     // After
     const _unused = someValue();
     ```

---

## Step 3: TypeScript Strict Errors (25 minutes)

TypeScript strict mode may report errors after the other fixes. These are real type errors.

```bash
pnpm build
```

**Expected errors:** Mostly in `@ghostrelay/blackout` (60 violations from summary)

### Common TypeScript Issues and Fixes

#### Issue 1: Implicit `any` Type

```typescript
// Error: Parameter has an implicit 'any' type
function processEvent(event) {  // ❌
  return event.id;
}

// Fix: Add explicit type
function processEvent(event: { id: string }) {  // ✅
  return event.id;
}
```

#### Issue 2: Unsafe Type Operations

```typescript
// Error: Object is possibly 'undefined'
const value = data.value.nested;  // ❌ if data or value could be undefined

// Fix: Add null checks
const value = data?.value?.nested ?? "default";  // ✅
```

#### Issue 3: Array/Object Type Mismatches

```typescript
// Error: Type 'string' is not assignable to type 'number[]'
const nums: number[] = ["1", "2"];  // ❌

// Fix: Cast or convert
const nums: number[] = ["1", "2"].map(Number);  // ✅
```

#### Issue 4: Generic Type Missing

```typescript
// Error: Expected 1 type argument(s)
const result = new Map();  // ❌

// Fix: Specify type parameters
const result = new Map<string, number>();  // ✅
```

### Automation: Suppress with Comments (If Manual Fix Takes Too Long)

If a TypeScript error is hard to fix, you can suppress it **temporarily**:

```typescript
// @ts-expect-error: This is a known issue in <reason>
// TODO(issue-number): Fix this after submission
const problematicValue: unknown = data as any;
```

**Rules for suppression:**
- Include a **reason** in the comment
- Reference a GitHub issue number if possible
- Use `@ts-expect-error`, not `@ts-ignore`
- Suppress only genuinely hard problems, not avoidable ones

**Example:**
```typescript
// @ts-expect-error: LangGraph checkpoint types are not fully exported
// TODO: Remove after LangGraph v2.0 release
import { checkpoint } from "@langchain/langgraph";
```

---

## Step 4: Verify All Fixes (5 minutes)

```bash
# Build with full type checking
pnpm build

# Run the full verification suite
pnpm verify
```

**Success criteria:**
```
✅ build: All packages built successfully
✅ lint: 0 errors, 0 warnings
✅ typecheck: 0 errors
✅ test: All tests passing
```

**If `pnpm verify` still fails:**

1. Check the error location
2. Determine if it's a Prettier, ESLint, TypeScript, or test failure
3. Apply the appropriate fix from above
4. Re-run `pnpm verify`

---

## Step 5: Commit and Push (Optional, Before Recording Demo)

Once all fixes are verified:

```bash
git add .
git commit -m "fix: resolve static analysis violations (ESLint, TypeScript, Prettier)"
git push origin main
```

---

## Troubleshooting

### "ESLint still complains about X"

1. Check if the rule is in `.eslintrc.js` or `tsconfig.json`
2. If the rule is too strict for your use case, **disable it in that file only** (not globally):
   ```javascript
   // .eslintrc.js
   {
     "overrides": [
       {
         "files": ["packages/blackout/**/*.ts"],
         "rules": {
           "no-console": "off"  // Needed for demo output
         }
       }
     ]
   }
   ```
3. Re-run `pnpm lint`

### "TypeScript error won't go away"

1. Run `pnpm build --verbose` to see the exact error
2. Check the file and line number
3. Add a targeted type annotation or suppress with `@ts-expect-error`
4. Re-run `pnpm build`

### "Prettier and ESLint conflict"

This should not happen (they're configured to not conflict). If it does:

```bash
# Reformat with Prettier first
pnpm format:write

# Then run ESLint
pnpm lint --fix
```

### "My edits broke tests"

If you changed logic while fixing types (should not happen):

```bash
# Reset and start over
git checkout -- packages/blackout

# Then try a gentler approach
pnpm lint --fix
pnpm build
```

---

## Expected Timeline

| Step | Time | Cumulative |
|------|------|-----------|
| Prettier | 1 min | 1 min |
| ESLint auto-fix | 15 min | 16 min |
| TypeScript manual fixes | 20 min | 36 min |
| Verify & commit | 10 min | 46 min |

---

## After Fixes: Next Steps

Once `pnpm verify` passes cleanly:

1. ✅ **Static analysis is clean** – Ready for judges
2. ⏭️ **Record demo video** (see `docs/DEMO_VIDEO_SCRIPT.md`)
3. ⏭️ **Push to GitHub** (`git push -u origin main`)
4. ⏭️ **Submit Devpost form** (see `docs/DEVPOST_SUBMISSION_TEMPLATE.md`)

---

## Reference: Original Violations (From Audit)

For reference, the violations before fixes:

```
@ghostrelay/blackout:
  - ESLint: 46 violations
    - 15 @typescript-eslint/no-explicit-any (mock types)
    - 12 no-console (demo output)
    - 10 @typescript-eslint/no-unused-vars (cleanup needed)
    - 9 other rules
  
  - TypeScript: 60 violations
    - 30 Parameter has implicit 'any' type
    - 15 Object is possibly 'undefined'
    - 10 Type mismatches
    - 5 Generic type missing
```

All fixable without changing business logic.

---

**Ready to start?** Run Step 1: `pnpm format:write`
