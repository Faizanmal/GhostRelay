/**
 * Typed Knowledge Hub API client. Transport is injected (the web app passes its same-origin `/hub` fetcher with
 * session cookie and CSRF header), and every response is validated with Zod before use.
 */
import { z } from "zod";
import {
  AskResponseSchema,
  CollectionSchema,
  DocumentListSchema,
  DocumentSchema,
  SearchResponseSchema,
  SignedBundleSchema,
  StatusSchema,
  UploadResponseSchema,
  VersionSchema,
  type DocType,
} from "./schema";

export type Transport = (
  path: string,
  init?: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown },
) => Promise<unknown>;

export interface Filters {
  collections?: string[];
  doc_types?: DocType[];
  tags?: string[];
  resource_ids?: string[];
  document_ids?: string[];
  source_refs?: string[];
}

export interface UploadInput {
  title: string;
  doc_type: DocType;
  collection: string;
  classification: "general" | "restricted";
  resource_id: string | null;
  tags: string[];
  filename: string;
  media_type: string;
  content_base64?: string;
  content_text?: string;
  note?: string;
  source_ref?: string;
}

const enc = encodeURIComponent;

export class KnowledgeClient {
  constructor(
    private readonly t: Transport,
    readonly workspaceId: string,
  ) {}

  private p(suffix: string): string {
    return `/v1/workspaces/${enc(this.workspaceId)}/knowledge${suffix}`;
  }

  async status() {
    return StatusSchema.parse(await this.t(this.p("/status")));
  }
  async documents(
    q: { collection?: string; doc_type?: string; status?: string; q?: string; limit?: number } = {},
  ) {
    const qs = new URLSearchParams(
      Object.entries(q)
        .filter(([, v]) => v !== "")
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return DocumentListSchema.parse(await this.t(this.p(`/documents${qs ? `?${qs}` : ""}`)));
  }
  async document(id: string) {
    return DocumentSchema.parse(await this.t(this.p(`/documents/${enc(id)}`)));
  }
  async versions(id: string) {
    return z.array(VersionSchema).parse(await this.t(this.p(`/documents/${enc(id)}/versions`)));
  }
  async versionText(id: string, version: number) {
    return z
      .object({ text: z.string(), metadata: z.record(z.string(), z.unknown()) })
      .parse(await this.t(this.p(`/documents/${enc(id)}/versions/${String(version)}/text`)));
  }
  async upload(input: UploadInput) {
    return UploadResponseSchema.parse(
      await this.t(this.p("/documents"), { method: "POST", body: input }),
    );
  }
  async addVersion(
    id: string,
    v: {
      filename: string;
      media_type: string;
      content_base64?: string;
      content_text?: string;
      note?: string;
    },
  ) {
    return UploadResponseSchema.parse(
      await this.t(this.p(`/documents/${enc(id)}/versions`), { method: "POST", body: v }),
    );
  }
  async update(
    id: string,
    patch: Partial<
      Pick<UploadInput, "title" | "doc_type" | "collection" | "classification" | "tags">
    > & { resource_id?: string | null },
  ) {
    return DocumentSchema.parse(
      await this.t(this.p(`/documents/${enc(id)}`), { method: "PATCH", body: patch }),
    );
  }
  async remove(id: string) {
    return z
      .object({ chunks_removed: z.number().int(), versions_removed: z.number().int() })
      .parse(await this.t(this.p(`/documents/${enc(id)}`), { method: "DELETE" }));
  }
  async retry(id: string, version: number) {
    return VersionSchema.parse(
      await this.t(this.p(`/documents/${enc(id)}/versions/${String(version)}/retry`), {
        method: "POST",
      }),
    );
  }
  /** Index a record owned by another module; same `source_ref` creates a new version. */
  async upsertSource(input: UploadInput & { source_ref: string }) {
    return UploadResponseSchema.parse(
      await this.t(this.p("/sources"), { method: "POST", body: input }),
    );
  }
  async removeSource(sourceRef: string) {
    return this.t(this.p(`/sources?source_ref=${enc(sourceRef)}`), { method: "DELETE" });
  }
  async search(
    query: string,
    o: {
      limit?: number;
      mode?: "hybrid" | "keyword" | "vector";
      rerank?: boolean;
      filters?: Filters;
    } = {},
  ) {
    return SearchResponseSchema.parse(
      await this.t(this.p("/search"), { method: "POST", body: { query, ...o } }),
    );
  }
  async ask(question: string, o: { limit?: number; filters?: Filters } = {}) {
    return AskResponseSchema.parse(
      await this.t(this.p("/ask"), { method: "POST", body: { question, ...o } }),
    );
  }
  async collections() {
    return z.array(CollectionSchema).parse(await this.t(this.p("/collections")));
  }
  async downloadBundle(collection: string, includeEmbeddings = true) {
    return SignedBundleSchema.parse(
      await this.t(this.p(`/collections/${enc(collection)}/bundle`), {
        method: "POST",
        body: { include_embeddings: includeEmbeddings },
      }),
    );
  }
  async process() {
    return this.t(this.p("/process"), { method: "POST" });
  }
  async reindex() {
    return this.t(this.p("/reindex"), { method: "POST" });
  }
}

/** Read a browser `File`/`Blob` as base64 for upload (no data URL prefix). */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
