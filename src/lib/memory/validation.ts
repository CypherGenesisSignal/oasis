import { z } from "zod";

import {
  MEMORY_STATUSES,
  MEMORY_TYPES,
  MEMORY_VISIBILITIES,
  PROVENANCE_ACTIONS,
} from "./types";
import type { MemoryArchive, MemoryRecord } from "./types";

const isoDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
  message: "must be an ISO date string",
});

export const memoryOriginSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user") }),
  z.object({
    kind: z.literal("model"),
    modelId: z.string().min(1),
    runtime: z.enum(["local", "cloud", "unknown"]),
  }),
  z.object({ kind: z.literal("import"), fileName: z.string().min(1) }),
  z.object({ kind: z.literal("system") }),
]);

export const memoryScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("personal") }),
  z.object({ kind: z.literal("project"), projectId: z.string().min(1) }),
  z.object({ kind: z.literal("conversation"), conversationId: z.string().min(1) }),
]);

export const provenanceEntrySchema = z.object({
  origin: memoryOriginSchema,
  recordedAt: isoDate,
  action: z.enum(PROVENANCE_ACTIONS),
  sourceExcerpt: z.string().optional(),
  sourceRef: z.string().optional(),
  note: z.string().optional(),
});

export const memoryProvenanceSchema = z.object({
  originating: provenanceEntrySchema,
  events: z.array(provenanceEntrySchema).min(1),
});

const memoryIdSchema = z.string().regex(/^mem_[A-Za-z0-9_-]+$/, "malformed memory id");
const lineageIdSchema = z.string().regex(/^lin_[A-Za-z0-9_-]+$/, "malformed lineage id");

export const memoryRecordSchema = z.object({
  id: memoryIdSchema,
  lineageId: lineageIdSchema,
  revision: z.number().int().min(1).optional(),
  supersedesId: memoryIdSchema.optional(),
  supersededById: memoryIdSchema.optional(),
  proposedAgainstId: memoryIdSchema.optional(),

  title: z.string().min(1).max(200),
  content: z.string().min(1).max(20000),
  type: z.enum(MEMORY_TYPES),
  scope: memoryScopeSchema,
  tags: z.array(z.string().min(1).max(60)).max(50),

  status: z.enum(MEMORY_STATUSES),
  sourceConfidence: z.number().min(0).max(1),
  visibility: z.enum(MEMORY_VISIBILITIES),

  provenance: memoryProvenanceSchema,
  createdAt: isoDate,
  updatedAt: isoDate,
  forgottenAt: isoDate.optional(),

  schemaVersion: z.number().int().min(1),
});

export const memoryArchiveSchema = z.object({
  schemaVersion: z.number().int().min(1),
  exportedAt: isoDate,
  records: z.array(memoryRecordSchema),
});

/** Consumer-facing input shapes (the service turns these into records). */
export const memoryDraftSchema = z.object({
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(20000),
  type: z.enum(MEMORY_TYPES),
  scope: memoryScopeSchema,
  tags: z.array(z.string().min(1).max(60)).max(50).default([]),
  sourceConfidence: z.number().min(0).max(1).default(0.9),
  visibility: z.enum(MEMORY_VISIBILITIES).default("local-only"),
});

/**
 * Conservative default for anything a model proposes: a candidate that does not
 * state its own confidence must not look as certain as a memory the user wrote.
 */
export const MODEL_DEFAULT_SOURCE_CONFIDENCE = 0.5;

export const candidateDraftSchema = memoryDraftSchema.extend({
  sourceConfidence: z.number().min(0).max(1).default(MODEL_DEFAULT_SOURCE_CONFIDENCE),
});

export const memoryEditSchema = memoryDraftSchema.partial().refine(
  (value) => Object.keys(value).length > 0,
  { message: "an edit must change at least one field" },
);

export type MemoryDraftInput = z.input<typeof memoryDraftSchema>;
export type MemoryDraft = z.output<typeof memoryDraftSchema>;
export type MemoryEdit = z.output<typeof memoryEditSchema>;

export function parseRecord(value: unknown): MemoryRecord {
  return memoryRecordSchema.parse(value) as MemoryRecord;
}

export function parseArchive(value: unknown): MemoryArchive {
  return memoryArchiveSchema.parse(value) as MemoryArchive;
}
