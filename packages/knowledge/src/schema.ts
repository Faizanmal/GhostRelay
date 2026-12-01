/** Wire types of the Knowledge Hub API and the signed offline bundle (ADR 0028). Validated at the boundary. */
import { z } from "zod";

export const DOC_TYPES = [
  "manual",
  "policy",
  "sop",
  "maintenance",
  "inspection",
  "incident",
  "report",
  "other",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const VersionSchema = z.object({
  id: z.string(),
  version: z.number().int(),
  filename: z.string(),
  media_type: z.string(),
  size_bytes: z.number().int(),
  content_sha256: z.string(),
  status: z.enum(["queued", "processing", "indexed", "failed"]),
  embed_state: z.enum(["pending", "done", "failed", "skipped"]),
  embed_model: z.string().nullable(),
  chunk_count: z.number().int(),
  attempts: z.number().int(),
  max_attempts: z.number().int(),
  last_error: z.string().nullable(),
  extractor: z.string().nullable(),
  note: z.string(),
  is_current: z.boolean(),
  created_at: z.string(),
  indexed_at: z.string().nullable(),
  superseded_at: z.string().nullable(),
});
export type Version = z.infer<typeof VersionSchema>;

export const DocumentSchema = z.object({
  id: z.string(),
  title: z.string(),
  doc_type: z.enum(DOC_TYPES),
  collection: z.string(),
  classification: z.enum(["general", "restricted"]),
  resource_id: z.string().nullable(),
  tags: z.array(z.string()),
  source_ref: z.string().nullable(),
  current_version: z.number().int(),
  latest_version: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
  latest: VersionSchema.nullable().optional(),
});
export type KnowledgeDocument = z.infer<typeof DocumentSchema>;

export const DocumentListSchema = z.object({
  documents: z.array(DocumentSchema),
  total: z.number().int(),
});

export const UploadResponseSchema = z.object({
  document: DocumentSchema,
  version: VersionSchema,
  unchanged: z.boolean(),
});
export type UploadResponse = z.infer<typeof UploadResponseSchema>;

export const HitSchema = z.object({
  chunk_id: z.string(),
  document_id: z.string(),
  document_title: z.string(),
  doc_type: z.string(),
  collection: z.string(),
  classification: z.string(),
  version: z.number().int(),
  heading: z.string(),
  start_char: z.number().int(),
  end_char: z.number().int(),
  text: z.string(),
  keyword_rank: z.number().int().nullable(),
  vector_rank: z.number().int().nullable(),
  vector_similarity: z.number().nullable(),
  fused_score: z.number(),
  rerank_score: z.number().nullable(),
  coverage: z.number().nullable().optional(),
  flags: z.array(z.string()),
});
export type Hit = z.infer<typeof HitSchema>;

export const SearchResponseSchema = z.object({
  mode: z.enum(["hybrid", "keyword", "vector"]),
  requested_mode: z.enum(["hybrid", "keyword", "vector"]),
  reranked: z.boolean(),
  reranker: z.string().nullable(),
  embedding_model: z.string().nullable(),
  degraded_reason: z.string().nullable(),
  hits: z.array(HitSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

export const CitationSchema = z.object({
  n: z.number().int(),
  chunk_id: z.string(),
  document_id: z.string(),
  document_title: z.string(),
  version: z.number().int(),
  heading: z.string(),
  start_char: z.number().int(),
  end_char: z.number().int(),
  quote: z.string(),
  flags: z.array(z.string()),
});
export type Citation = z.infer<typeof CitationSchema>;

export const AskResponseSchema = z.object({
  status: z.enum(["answered", "insufficient_context"]),
  answer: z.string(),
  sentences: z.array(
    z.object({ text: z.string(), citations: z.array(z.number().int()), support: z.number() }),
  ),
  citations: z.array(CitationSchema),
  mode: z.enum(["extractive", "generative"]),
  retrieval_mode: z.string(),
  coverage: z.number(),
  dropped_ungrounded: z.number().int(),
  excluded_flagged: z.number().int(),
  degraded_reason: z.string().nullable().optional(),
  simulated: z.boolean().optional(),
});
export type AskResponse = z.infer<typeof AskResponseSchema>;

export const StatusSchema = z.object({
  documents: z.number().int(),
  versions_by_status: z.record(z.string(), z.number().int()),
  chunks: z.number().int(),
  chunks_embedded: z.number().int(),
  embed_pending_versions: z.number().int(),
  embedding: z.object({
    provider: z.string(),
    model_id: z.string(),
    dim: z.number().int(),
    locality: z.string(),
    semantic: z.boolean(),
  }),
  vector_search: z.enum(["available", "unavailable"]),
  vector_label: z.literal("EXPERIMENTAL"),
  reranker: z.string(),
  answer_mode: z.enum(["extractive", "generative"]),
});
export type KnowledgeStatus = z.infer<typeof StatusSchema>;

export const CollectionSchema = z.object({
  name: z.string(),
  documents: z.number().int(),
  chunks: z.number().int(),
  updated_at: z.string().nullable(),
});
export type Collection = z.infer<typeof CollectionSchema>;

// ------------------------------------------------------------------ signed offline bundle

export const BundleChunkSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  ordinal: z.number().int().min(0),
  heading: z.string().max(400),
  start_char: z.number().int().min(0),
  end_char: z.number().int().min(1),
  text: z.string().max(10_000),
  embedding_q: z.array(z.number().int().min(-127).max(127)).max(4096).nullable().optional(),
});

export const BundleDocumentSchema = z.object({
  id: z.string(),
  title: z.string().max(300),
  doc_type: z.string(),
  classification: z.string(),
  version: z.number().int(),
  content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  tags: z.array(z.string()),
  updated_at: z.string(),
  chunks: z.array(BundleChunkSchema).max(20_000),
});

export const BundleManifestSchema = z.object({
  format: z.literal("ghostrelay.kb.bundle/1"),
  workspace_id: z.string(),
  collection: z.string(),
  generated_at: z.string(),
  expires_at: z.string(),
  generated_for: z.string(),
  embedding_model: z.string().nullable(),
  embedding_dim: z.number().int().nullable(),
  embedding_scale: z.number().int(),
  chunker: z.string(),
  documents: z.array(BundleDocumentSchema).max(500),
});
export type BundleManifest = z.infer<typeof BundleManifestSchema>;

export const SignedBundleSchema = z.object({
  manifest_json: z.string().max(60_000_000),
  signature: z.string(),
  key_id: z.string(),
  public_key: z.string(),
  manifest_sha256: z.string(),
});
export type SignedBundle = z.infer<typeof SignedBundleSchema>;
