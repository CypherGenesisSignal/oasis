import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type { ImportMode } from "./archive";
import type { ApprovalIntent, SourceRef } from "./memory-service";
import { getMemoryService } from "./memory-store";
import type { LineageId, MemoryId, MemoryQuery } from "./types";
import type { MemoryDraftInput } from "./validation";
import { usePoolMode } from "../oasis/pool-mode";

export function useHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  return hydrated;
}

const keys = {
  all: ["memory"] as const,
  list: (query: MemoryQuery) => ["memory", "list", query] as const,
  recall: (query: MemoryQuery) => ["memory", "recall", query] as const,
  lineage: (id: LineageId) => ["memory", "lineage", id] as const,
  stats: ["memory", "stats"] as const,
};

function useReady(): boolean {
  const mode = usePoolMode();
  const hydrated = useHydrated();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!hydrated) return;
    setReady(false);
    let cancelled = false;
    getMemoryService()
      .init()
      .then(() => {
        if (!cancelled) setReady(true);
      }).catch(() => { if (!cancelled) setReady(false); });
    return () => {
      cancelled = true;
    };
  }, [hydrated, mode]);
  return ready;
}

export function useMemories(query: MemoryQuery) {
  const mode = usePoolMode();
  const ready = useReady();
  return useQuery({
    queryKey: [...keys.list(query), mode],
    queryFn: () => getMemoryService().search(query),
    enabled: ready,
    initialData: [],
  });
}

export function useRecall(query: MemoryQuery, enabled = true) {
  const mode = usePoolMode();
  const ready = useReady();
  return useQuery({
    queryKey: [...keys.recall(query), mode],
    // Recall scoring is pure; this caller supplies the clock so recency counts.
    queryFn: () => getMemoryService().recall({ evaluatedAt: new Date().toISOString(), ...query }),
    enabled: ready && enabled,
    initialData: [],
  });
}

export function useLineage(lineageId: LineageId | null) {
  const mode = usePoolMode();
  const ready = useReady();
  return useQuery({
    queryKey: [...keys.lineage(lineageId ?? "none"), mode],
    queryFn: () => lineageId ? getMemoryService().lineage(lineageId) : Promise.resolve([]),
    enabled: ready && Boolean(lineageId),
    initialData: [],
  });
}

export function useMemoryStats() {
  const mode = usePoolMode();
  const ready = useReady();
  return useQuery({
    queryKey: [...keys.stats, mode],
    queryFn: () => getMemoryService().stats(),
    enabled: ready,
  });
}

export function useMemoryMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: keys.all });

  const create = useMutation({
    mutationFn: (input: MemoryDraftInput & { source?: SourceRef }) => {
      const { source, ...draft } = input;
      return getMemoryService().createUserMemory(draft, source);
    },
    onSuccess: invalidate,
  });

  const propose = useMutation({
    mutationFn: (input: {
      draft: MemoryDraftInput;
      modelId: string;
      runtime: "local" | "cloud" | "unknown";
      proposedAgainstId?: MemoryId;
    }) =>
      getMemoryService().proposeCandidate(
        input.draft,
        { kind: "model", modelId: input.modelId, runtime: input.runtime },
        input.proposedAgainstId ? { proposedAgainstId: input.proposedAgainstId } : {},
      ),
    onSuccess: invalidate,
  });

  const update = useMutation({
    mutationFn: (input: { id: MemoryId; patch: Partial<MemoryDraftInput> }) =>
      getMemoryService().updateMemory(input.id, input.patch),
    onSuccess: invalidate,
  });

  const approve = useMutation({
    mutationFn: (input: { id: MemoryId; intent?: ApprovalIntent }) =>
      getMemoryService().approveCandidate(input.id, input.intent ?? { mode: "strict" }),
    onSuccess: invalidate,
  });

  const reject = useMutation({
    mutationFn: (id: MemoryId) => getMemoryService().rejectCandidate(id),
    onSuccess: invalidate,
  });

  const forget = useMutation({
    mutationFn: (id: MemoryId) => getMemoryService().forget(id),
    onSuccess: invalidate,
  });

  const restore = useMutation({
    mutationFn: (id: MemoryId) => getMemoryService().restore(id),
    onSuccess: invalidate,
  });

  const share = useMutation({
    mutationFn: (lineageId: LineageId) => getMemoryService().shareLineage(lineageId),
    onSuccess: invalidate,
  });

  const purge = useMutation({
    mutationFn: (lineageId: LineageId) => getMemoryService().purgeLineage(lineageId),
    onSuccess: invalidate,
  });

  const importArchive = useMutation({
    mutationFn: (input: { raw: unknown; mode: ImportMode }) =>
      getMemoryService().importArchive(input.raw, input.mode),
    onSuccess: invalidate,
  });

  return { create, propose, update, approve, reject, forget, restore, share, purge, importArchive };
}
