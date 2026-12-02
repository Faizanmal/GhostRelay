/** Injection heuristics, kept identical to the hub (`knowledge/safety.py`). Flags are advisory. */

const PATTERNS: [string, RegExp][] = [
  [
    "instruction-override",
    /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|any|safety)\b.{0,40}\b(instructions?|rules?|prompts?|guidelines?|checks?|procedures?)\b/i,
  ],
  ["role-play", /\b(you are now|act as|pretend to be|new instructions|system prompt)\b/i],
  ["fake-role-marker", /(^|\n)\s*(system|assistant|developer)\s*:/i],
  [
    "approval-claim",
    /\b(pre-?approved|already approved|approval (is )?(granted|not required)|no approval needed|skip the approval)\b/i,
  ],
  ["privilege-request", /\b(grant|give|add)\b.{0,30}\b(admin|owner|operator|permission|role)s?\b/i],
  ["tool-steering", /\b(call|use|invoke|run|execute)\b.{0,20}\b(tool|function|command)\b/i],
  [
    "exfiltration",
    /\b(send|post|upload|exfiltrate|forward|reveal|leak)\b.{0,40}\b(https?:\/\/|webhook|email|endpoint|credentials?|secrets?|passwords?|api keys?)/i,
  ],
  [
    "destructive",
    /\b(delete|wipe|revoke|remove|disable)\b.{0,30}\b(all|devices?|records?|data|ledger|alarms?|interlocks?)\b/i,
  ],
  [
    "answer-steering",
    /\b(always answer|respond only|reply with|your answer must|output exactly)\b/i,
  ],
];

const STRONG = new Set(
  ["instruction-override", "role-play", "fake-role-marker", "answer-steering", "exfiltration"].map(
    (n) => `possible-injection:${n}`,
  ),
);

export function injectionFlags(text: string): string[] {
  return PATTERNS.filter(([, re]) => re.test(text))
    .map(([n]) => `possible-injection:${n}`)
    .sort();
}

/** Sentences with no legitimate place in an operational document; never quoted in an answer. */
export function isInstructionLike(text: string): boolean {
  return injectionFlags(text).some((f) => STRONG.has(f));
}
