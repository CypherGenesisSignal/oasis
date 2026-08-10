import { isRecallable } from "./transitions";
import type {
  MemoryQuery,
  MemoryRecord,
  RecallExplanation,
  RecallMatchField,
  RecalledMemory,
} from "./types";

/** Deterministic, pure lexical ranking. No clock access, no IO, no mutation. */

export const FIELD_WEIGHTS = {
  title: 3,
  content: 1.5,
  tag: 2,
  type: 1,
  scope: 1,
  sourceConfidence: 0.5,
  recency: 0.5,
} as const;

const RECENCY_HALF_LIFE_DAYS = 30;

export function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/g)
    .filter((token) => token.length > 1);
}

function round(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function countMatches(tokens: string[], terms: string[]): { hits: number; matched: string[] } {
  const matched: string[] = [];
  let hits = 0;
  for (const term of terms) {
    const count = tokens.filter((token) => token === term || token.startsWith(term)).length;
    if (count > 0) {
      hits += count;
      matched.push(term);
    }
  }
  return { hits, matched };
}

export function matchesFilters(record: MemoryRecord, query: MemoryQuery): boolean {
  if (query.statuses && !query.statuses.includes(record.status)) return false;
  if (query.types && !query.types.includes(record.type)) return false;
  if (query.scopeKinds && !query.scopeKinds.includes(record.scope.kind)) return false;
  if (query.visibility && !query.visibility.includes(record.visibility)) return false;
  if (
    query.projectId !== undefined &&
    !(record.scope.kind === "project" && record.scope.projectId === query.projectId)
  )
    return false;
  if (
    query.conversationId !== undefined &&
    !(record.scope.kind === "conversation" && record.scope.conversationId === query.conversationId)
  )
    return false;
  if (query.minSourceConfidence !== undefined && record.sourceConfidence < query.minSourceConfidence)
    return false;
  if (query.tags && query.tags.length > 0) {
    const tags = record.tags.map((t) => t.toLowerCase());
    if (!query.tags.every((tag) => tags.includes(tag.toLowerCase()))) return false;
  }
  if (query.text && query.text.trim().length > 0) {
    const terms = tokenize(query.text);
    if (terms.length > 0 && scoreRecord(record, terms, 0).lexical === 0) return false;
  }
  return true;
}

interface RawScore {
  lexical: number;
  matchedOn: RecallMatchField[];
  matchedTerms: string[];
}

function scoreRecord(record: MemoryRecord, terms: string[], _unused: number): RawScore {
  const matchedOn: RecallMatchField[] = [];
  const matchedTerms = new Set<string>();
  let lexical = 0;

  const title = countMatches(tokenize(record.title), terms);
  if (title.hits > 0) {
    lexical += title.hits * FIELD_WEIGHTS.title;
    matchedOn.push("title");
    title.matched.forEach((t) => matchedTerms.add(t));
  }

  const content = countMatches(tokenize(record.content), terms);
  if (content.hits > 0) {
    lexical += content.hits * FIELD_WEIGHTS.content;
    matchedOn.push("content");
    content.matched.forEach((t) => matchedTerms.add(t));
  }

  const tag = countMatches(record.tags.flatMap((value) => tokenize(value)), terms);
  if (tag.hits > 0) {
    lexical += tag.hits * FIELD_WEIGHTS.tag;
    matchedOn.push("tag");
    tag.matched.forEach((t) => matchedTerms.add(t));
  }

  const type = countMatches(tokenize(record.type), terms);
  if (type.hits > 0) {
    lexical += type.hits * FIELD_WEIGHTS.type;
    matchedOn.push("type");
    type.matched.forEach((t) => matchedTerms.add(t));
  }

  const scopeText = [
    record.scope.kind,
    record.scope.kind === "project" ? record.scope.projectId : "",
    record.scope.kind === "conversation" ? record.scope.conversationId : "",
  ].join(" ");
  const scope = countMatches(tokenize(scopeText), terms);
  if (scope.hits > 0) {
    lexical += scope.hits * FIELD_WEIGHTS.scope;
    matchedOn.push("scope");
    scope.matched.forEach((t) => matchedTerms.add(t));
  }

  return {
    lexical: round(lexical),
    matchedOn,
    matchedTerms: [...matchedTerms].sort(),
  };
}

function recencyTerm(record: MemoryRecord, evaluatedAt: number): number {
  const updated = Date.parse(record.updatedAt);
  if (Number.isNaN(updated)) return 0;
  const ageDays = Math.max(0, (evaluatedAt - updated) / 86_400_000);
  return round(1 / (1 + ageDays / RECENCY_HALF_LIFE_DAYS));
}

function explain(
  raw: RawScore,
  recency: number,
  record: MemoryRecord,
  hasQueryText: boolean,
): RecallExplanation {
  const parts: string[] = [];
  if (hasQueryText) {
    parts.push(
      raw.matchedOn.length > 0
        ? `matched ${raw.matchedTerms.join(", ")} in ${raw.matchedOn.join(", ")}`
        : "no lexical match",
    );
  } else {
    parts.push("no query text — ranked by recency and source confidence");
  }
  parts.push(`source confidence ${record.sourceConfidence.toFixed(2)}`);
  parts.push(`recency factor ${recency.toFixed(2)}`);

  return {
    matchedOn: raw.matchedOn,
    matchedTerms: raw.matchedTerms,
    fieldWeights: { ...FIELD_WEIGHTS },
    reason: parts.join("; "),
  };
}

/** Fixed, total tie-break cascade. */
export function compareRecalled(a: RecalledMemory, b: RecalledMemory): number {
  if (b.retrievalScore !== a.retrievalScore) return b.retrievalScore - a.retrievalScore;
  if (a.record.updatedAt !== b.record.updatedAt)
    return a.record.updatedAt < b.record.updatedAt ? 1 : -1;
  if (a.record.createdAt !== b.record.createdAt)
    return a.record.createdAt < b.record.createdAt ? 1 : -1;
  if (a.record.lineageId !== b.record.lineageId)
    return a.record.lineageId < b.record.lineageId ? -1 : 1;
  if (a.record.id !== b.record.id) return a.record.id < b.record.id ? -1 : 1;
  return 0;
}

export function compareRecords(a: MemoryRecord, b: MemoryRecord): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  if (a.lineageId !== b.lineageId) return a.lineageId < b.lineageId ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Recall: only "active" records participate, scoring is pure, ordering is total.
 */
export function rankRecall(records: MemoryRecord[], query: MemoryQuery): RecalledMemory[] {
  const evaluatedAt = Date.parse(query.evaluatedAt ?? "1970-01-01T00:00:00.000Z");
  const terms = query.text ? tokenize(query.text) : [];
  const hasQueryText = terms.length > 0;

  const recallQuery: MemoryQuery = { ...query, statuses: ["active"] };

  const scored: RecalledMemory[] = [];
  for (const record of records) {
    if (!isRecallable(record.status)) continue;
    if (!matchesFilters(record, recallQuery)) continue;

    const raw = hasQueryText
      ? scoreRecord(record, terms, 0)
      : { lexical: 0, matchedOn: [] as RecallMatchField[], matchedTerms: [] as string[] };
    if (hasQueryText && raw.lexical === 0) continue;

    const recency = recencyTerm(record, evaluatedAt);
    const retrievalScore = round(
      raw.lexical +
        record.sourceConfidence * FIELD_WEIGHTS.sourceConfidence +
        recency * FIELD_WEIGHTS.recency,
    );

    scored.push({
      record,
      retrievalScore,
      explanation: explain(raw, recency, record, hasQueryText),
    });
  }

  scored.sort(compareRecalled);
  return typeof query.limit === "number" ? scored.slice(0, query.limit) : scored;
}
