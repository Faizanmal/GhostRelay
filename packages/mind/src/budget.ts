/**
 * Execution budgets. Every model call, tool call and graph step is charged before it happens; a charge that
 * would exceed the budget throws `BudgetExceeded`, so usage can exceed a limit only by the tokens of the single
 * call that crossed it (token counts are known only after the call). Elapsed time is accumulated per node from a
 * monotonic clock, so it survives checkpoint and resume.
 */
import type { Budget, Usage } from "./schema";

export class BudgetExceeded extends Error {
  override readonly name = "BudgetExceeded";
  constructor(
    readonly limit: keyof Budget,
    message: string,
  ) {
    super(message);
  }
}

export class Meter {
  readonly usage: Usage;
  private readonly startedAt: number;

  constructor(
    readonly budget: Budget,
    usage: Usage,
    private readonly now: () => number,
  ) {
    this.usage = { ...usage };
    this.startedAt = now();
  }

  private elapsed(): number {
    return this.usage.elapsedMs + Math.max(0, Math.trunc(this.now() - this.startedAt));
  }

  checkTime(): void {
    if (this.elapsed() >= this.budget.maxElapsedMs)
      throw new BudgetExceeded(
        "maxElapsedMs",
        `wall-time budget of ${String(this.budget.maxElapsedMs)} ms used up`,
      );
  }

  step(): void {
    if (this.usage.steps + 1 > this.budget.maxSteps)
      throw new BudgetExceeded(
        "maxSteps",
        `step budget of ${String(this.budget.maxSteps)} used up`,
      );
    this.checkTime();
    this.usage.steps++;
  }

  beforeModelCall(): void {
    if (this.usage.modelCalls + 1 > this.budget.maxModelCalls)
      throw new BudgetExceeded(
        "maxModelCalls",
        `model-call budget of ${String(this.budget.maxModelCalls)} used up`,
      );
    if (this.usage.tokensIn + this.usage.tokensOut >= this.budget.maxTokens)
      throw new BudgetExceeded(
        "maxTokens",
        `token budget of ${String(this.budget.maxTokens)} used up`,
      );
    this.checkTime();
    this.usage.modelCalls++;
  }

  /** Remaining output tokens a call may request. */
  remainingTokens(): number {
    return Math.max(0, this.budget.maxTokens - this.usage.tokensIn - this.usage.tokensOut);
  }

  afterModelCall(tokensIn: number, tokensOut: number, estimated: boolean): void {
    this.usage.tokensIn += tokensIn;
    this.usage.tokensOut += tokensOut;
    if (estimated) this.usage.tokensEstimated = true;
  }

  toolCall(): void {
    if (this.usage.toolCalls + 1 > this.budget.maxToolCalls)
      throw new BudgetExceeded(
        "maxToolCalls",
        `tool-call budget of ${String(this.budget.maxToolCalls)} used up`,
      );
    this.checkTime();
    this.usage.toolCalls++;
  }

  /** Final usage for this node, with its elapsed time added. */
  finish(): Usage {
    return { ...this.usage, elapsedMs: this.elapsed() };
  }
}
