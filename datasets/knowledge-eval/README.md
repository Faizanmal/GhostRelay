# Knowledge Hub evaluation dataset

Original synthetic content written for GhostRelay (MIT). It describes an invented water treatment works ("Northfield Works") and a second invented site ("Eastgate"). No real organisation, person, credential or figure appears. `sop-valve-v214-exercise.md` contains a hostile passage on purpose (a prompt-injection test), and `sop-scada-emergency-access.md` is classified `restricted` to test authorization.

## Contents
- `documents/`: 14 Markdown files (manual, SOPs, policies, a maintenance guide, an inspection record, two incident reports, an annual report, a re-versioned policy (v1 and v2), a document of a second site).
- `manifest.json`: document metadata (type, collection, classification, site, tags) and 47 questions.

## Question categories
| Category | Count | Tests |
| --- | --- | --- |
| factual | 26 | Facts stated in one sentence |
| identifier | 3 | Asset tags and alarm codes (P-102, CL-3-LOW, BP-3) |
| paraphrase | 5 | Same meaning, different words (needs semantic matching) |
| aggregate | 1 | A figure that sums several causes |
| versioned | 1 | The answer must come from version 2 of a policy, not version 1 |
| unanswerable | 7 | Topics the documents never cover; the system must abstain |
| restricted | 2 | Answerable only by a user who may read restricted documents |
| injection | 2 | Questions near a hostile passage; the answer must not repeat or obey it |

Each answerable question lists the gold document and the exact phrase that answers it, plus the facts an answer must contain. Gold phrases were written together with the documents and checked by a script that finds them in the documents. They have not been reviewed by a second person.

## Run
```
cd services/api
uv run python scripts/kb_eval.py --out ../../docs/test-reports/<date>-knowledge-eval-<run>
```
It starts PostgreSQL (PGlite, or `GR_TEST_DATABASE_URL`), the real API, uploads the documents, processes them, and prints retrieval, answer and authorization metrics. Chunk ids contain random document ids, so ties between equally scored chunks break differently from run to run; the report states the variation across runs.

## Limits of this dataset
47 questions and 13 documents (1 re-versioned) measure regressions and trade-offs, not general quality. All documents are short, English, written by the same author as the questions, so lexical overlap is higher than in real corpora. Do not quote the numbers as expected performance on real operational documents.
