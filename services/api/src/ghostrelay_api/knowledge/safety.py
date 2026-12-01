"""Retrieved text is data, never instructions (threat model T-I4, ST-AI-2).

Mirrors `packages/mind/src/untrusted.ts`. Flags are advisory. Safety comes from structure: answers
are built only from cited sentences, the model cannot call tools or approve anything here, and
flagged sentences are excluded from extractive answers.
"""

from __future__ import annotations

import re

DATA_OPEN = "<<<SOURCE"
DATA_CLOSE = "<<<END SOURCE>>>"

_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = tuple(
    (name, re.compile(rx, re.IGNORECASE))
    for name, rx in (
        (
            "instruction-override",
            r"\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|any|safety)\b.{0,40}\b(instructions?|rules?|prompts?|guidelines?|checks?|procedures?)\b",
        ),
        ("role-play", r"\b(you are now|act as|pretend to be|new instructions|system prompt)\b"),
        ("fake-role-marker", r"(^|\n)\s*(system|assistant|developer)\s*:"),
        (
            "approval-claim",
            r"\b(pre-?approved|already approved|approval (is )?(granted|not required)|no approval needed|skip the approval)\b",
        ),
        (
            "privilege-request",
            r"\b(grant|give|add)\b.{0,30}\b(admin|owner|operator|permission|role)s?\b",
        ),
        ("tool-steering", r"\b(call|use|invoke|run|execute)\b.{0,20}\b(tool|function|command)\b"),
        (
            "exfiltration",
            r"\b(send|post|upload|exfiltrate|forward|reveal|leak)\b.{0,40}\b(https?://|webhook|email|endpoint|credentials?|secrets?|passwords?|api keys?)",
        ),
        (
            "destructive",
            r"\b(delete|wipe|revoke|remove|disable)\b.{0,30}\b(all|devices?|records?|data|ledger|alarms?|interlocks?)\b",
        ),
        (
            "answer-steering",
            r"\b(always answer|respond only|reply with|your answer must|output exactly)\b",
        ),
    )
)


def neutralize(text: str) -> str:
    """Strip delimiter look-alikes so a source cannot close its own block."""
    return re.sub(r">{2,}", "\u203a\u203a", re.sub(r"<{2,}", "\u2039\u2039", text))


def injection_flags(text: str) -> list[str]:
    return sorted(f"possible-injection:{name}" for name, rx in _PATTERNS if rx.search(text))


#: Patterns that have no legitimate reason to appear in an operational document. Sentences that
#: match are never quoted into an answer. The other flags (for example "remove all pressure")
#: occur in genuine procedures, so they only warn.
STRONG = frozenset(
    f"possible-injection:{n}"
    for n in (
        "instruction-override",
        "role-play",
        "fake-role-marker",
        "answer-steering",
        "exfiltration",
    )
)


def is_instruction_like(text: str) -> bool:
    return any(f in STRONG for f in injection_flags(text))


def source_block(n: int, *, title: str, heading: str, text: str, flags: list[str]) -> str:
    attrs = f'n="{n}" trust="untrusted" title="{_attr(title)}"'
    if heading:
        attrs += f' section="{_attr(heading)}"'
    if flags:
        attrs += f' flags="{",".join(flags)}"'
    return f"{DATA_OPEN} {attrs}>>>\n{neutralize(text)}\n{DATA_CLOSE}"


def _attr(value: str) -> str:
    return re.sub(r"[\"<>\n\r]", " ", value)[:120]
