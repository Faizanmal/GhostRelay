"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type {
  AskResponse,
  Citation,
  KnowledgeClient,
  KnowledgeStatus,
  SearchResponse,
} from "@ghostrelay/knowledge";
import { Badge, Button, Card, ErrorText, Field, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/hub";
import { CitationList, Highlighted, HitCard } from "./common";

/** Answer text with `[n]` markers turned into links to the numbered sources. */
function AnswerText({ answer, count }: { answer: string; count: number }): ReactNode {
  const parts = answer.split(/(\[\d{1,2}\])/g);
  return parts.map((p, i) => {
    const m = /^\[(\d{1,2})\]$/.exec(p);
    const n = m ? Number(m[1]) : 0;
    if (m && n >= 1 && n <= count)
      return (
        <a
          key={i}
          href={`#source-${String(n)}`}
          className="align-super text-xs text-accent hover:underline"
          aria-label={`Source ${String(n)}`}
        >
          [{n}]
        </a>
      );
    return <span key={i}>{p}</span>;
  });
}

function SourceViewer({
  client,
  citation,
  onClose,
}: {
  client: KnowledgeClient;
  citation: Citation;
  onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    client.versionText(citation.document_id, citation.version).then(
      (r) => {
        if (alive) setText(r.text);
      },
      (e: unknown) => {
        if (alive) setError(errorMessage(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [client, citation.document_id, citation.version]);
  const loading = text === null && error === null;
  return (
    <Card
      title={`${citation.document_title} (v${String(citation.version)})`}
      actions={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <ErrorText message={error} />
      {loading && <p className="text-sm text-muted">Loading the document…</p>}
      {text !== null && (
        <div
          className="max-h-80 overflow-auto rounded border border-border bg-background p-3 text-sm"
          data-testid="source-view"
        >
          <Highlighted
            text={text}
            start={Math.max(0, citation.start_char - 200)}
            end={Math.min(text.length, citation.end_char + 200)}
            quote={citation.quote}
          />
        </div>
      )}
    </Card>
  );
}

export function Assistant({
  client,
  status,
  collections,
}: {
  client: KnowledgeClient;
  status: KnowledgeStatus | null;
  collections: string[];
}) {
  const [question, setQuestion] = useState("");
  const [collection, setCollection] = useState("");
  const [mode, setMode] = useState<"ask" | "search">("ask");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<AskResponse | null>(null);
  const [search, setSearch] = useState<SearchResponse | null>(null);
  const [viewing, setViewing] = useState<Citation | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (question.trim().length < 2) return;
    setBusy(true);
    setError(null);
    setViewing(null);
    const filters = collection ? { collections: [collection] } : {};
    try {
      if (mode === "ask") {
        setSearch(null);
        setAnswer(await client.ask(question.trim(), { filters }));
      } else {
        setAnswer(null);
        setSearch(await client.search(question.trim(), { limit: 10, filters }));
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card title="Ask the knowledge base">
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
          <Field
            label={mode === "ask" ? "Question" : "Search"}
            value={question}
            maxLength={500}
            placeholder="How often is the P-101 mechanical seal replaced?"
            data-testid="kb-question"
            onChange={(e) => {
              setQuestion(e.target.value);
            }}
          />
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span>Collection</span>
              <select
                className="min-h-10 rounded-md border border-border bg-background px-3 py-2"
                value={collection}
                onChange={(e) => {
                  setCollection(e.target.value);
                }}
              >
                <option value="">All you can read</option>
                {collections.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <div role="group" aria-label="Mode" className="flex gap-1">
              {(["ask", "search"] as const).map((m) => (
                <Button
                  key={m}
                  type="button"
                  variant={mode === m ? "primary" : "secondary"}
                  aria-pressed={mode === m}
                  onClick={() => {
                    setMode(m);
                  }}
                >
                  {m === "ask" ? "Answer with sources" : "Show passages"}
                </Button>
              ))}
            </div>
            <Button type="submit" disabled={busy} data-testid="kb-submit">
              {busy ? "Searching…" : mode === "ask" ? "Ask" : "Search"}
            </Button>
          </div>
          {status && (
            <p className="text-xs text-muted">
              Answers use only documents you may read.{" "}
              {status.answer_mode === "extractive"
                ? "Sentences are quoted from the sources; no model writes them."
                : "A model writes the answer; each sentence is checked against the cited sources."}{" "}
              Retrieval: keyword + vector ({status.embedding.model_id}
              {status.embedding.semantic ? "" : ", lexical, not semantic"}) + {status.reranker}.
              Vector search is <Badge>{status.vector_label}</Badge>.
            </p>
          )}
          <ErrorText message={error} />
        </form>
      </Card>

      {answer && (
        <Card title={answer.status === "answered" ? "Answer" : "No answer"}>
          {answer.status === "answered" ? (
            <p className="text-base leading-relaxed" data-testid="kb-answer">
              <AnswerText answer={answer.answer} count={answer.citations.length} />
            </p>
          ) : (
            <p data-testid="kb-insufficient">
              {answer.answer} Try different words, widen the collection, or ask someone who
              maintains the documents.
            </p>
          )}
          <p className="mt-2 flex flex-wrap gap-2 text-xs text-muted">
            <Badge>{answer.mode}</Badge>
            <span>retrieval {answer.retrieval_mode}</span>
            <span>evidence coverage {Math.round(answer.coverage * 100)}%</span>
            {answer.dropped_ungrounded > 0 && (
              <span>{answer.dropped_ungrounded} unsupported sentence(s) removed</span>
            )}
            {answer.excluded_flagged > 0 && (
              <span>{answer.excluded_flagged} instruction-like sentence(s) excluded</span>
            )}
          </p>
          {answer.degraded_reason && <Notice>{answer.degraded_reason}</Notice>}
          {answer.citations.length > 0 && (
            <div className="mt-3">
              <h3 className="mb-2 text-sm font-medium">Sources</h3>
              <CitationList citations={answer.citations} onOpen={setViewing} />
            </div>
          )}
        </Card>
      )}
      {viewing && (
        <SourceViewer
          client={client}
          citation={viewing}
          onClose={() => {
            setViewing(null);
          }}
        />
      )}
      {search && (
        <Card title={`Passages (${String(search.hits.length)})`}>
          <p className="mb-2 flex flex-wrap gap-2 text-xs text-muted">
            <Badge>{search.mode}</Badge>
            {search.reranked && <span>reranked by {search.reranker}</span>}
          </p>
          {search.degraded_reason && <Notice>{search.degraded_reason}</Notice>}
          {search.hits.length === 0 ? (
            <Notice>Nothing you may read matches this search.</Notice>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {search.hits.map((h) => (
                <HitCard key={h.chunk_id} hit={h} />
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
