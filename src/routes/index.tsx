import { ArchivePanel } from "@/components/memory/archive-panel";
import { DetailsSection } from "@/components/memory/details-section";
import { MemoryDetail } from "@/components/memory/memory-detail";
import { defaultFilters, MemoryFilters, type FilterState } from "@/components/memory/memory-filters";
import { MemoryForm, toDraft, useDraftForm } from "@/components/memory/memory-form";
import { MemoryList } from "@/components/memory/memory-list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useSharedPoolSync } from "@/lib/oasis/pool-sync";
import { useHydrated, useMemories, useMemoryMutations, useMemoryStats, useRecall } from "@/lib/memory/hooks";
import { MemoryConflictError } from "@/lib/memory/errors";
import type { MemoryQuery, MemoryRecord, RecalledMemory } from "@/lib/memory/types";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { IntegrationsPanel } from "@/components/memory/integrations-panel";
import { SharedSummaryPanel } from "@/components/memory/shared-summary-panel";
import { usePoolMode, setPoolMode } from "@/lib/oasis/pool-mode";
import { useSignedIn } from "@/lib/oasis/session";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { useWebMCP } from "use-webmcp-tool";
import { runWebMCPTool } from "@/lib/webmcp-telemetry";

export const Route = createFileRoute("/")({
  staticData: { sitemap: true },
  head: () => ({
    meta: [
      { title: "Oasis — Memory Pool Inspector" },
      {
        name: "description",
        content:
          "Oasis is a private, local-first memory pool for inspecting, approving, and curating memories.",
      },
      { property: "og:title", content: "Oasis — Memory Pool Inspector" },
      {
        property: "og:description",
        content:
          "A provenance-aware memory store with authoritative revisions, model candidates, and portable archives.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: MemoryInspector,
});

type Mode = "browse" | "recall";

function MemoryInspector() {
  const poolMode = usePoolMode();
  const signedIn = useSignedIn();
  const cache = useQueryClient();
  const hydrated = useHydrated();
  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [mode, setMode] = useState<Mode>("browse");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { kind: "create" } | { kind: "edit"; record: MemoryRecord }>(
    null,
  );
  const [modelId, setModelId] = useState("llama3:local");

  const query = useMemo<MemoryQuery>(() => {
    const statuses = filters.statuses.length
      ? filters.statuses
      : filters.includeForgotten
        ? undefined
        : (["pending", "active", "superseded", "rejected"] as const).slice();
    return {
      ...(filters.text.trim() ? { text: filters.text.trim() } : {}),
      ...(filters.types.length ? { types: filters.types } : {}),
      ...(statuses ? { statuses } : {}),
      ...(filters.visibility.length ? { visibility: filters.visibility } : {}),
    };
  }, [filters]);

  const browse = useMemories(query);
  const recall = useRecall(query, mode === "recall");
  const stats = useMemoryStats();
  useSharedPoolSync();
  const mutations = useMemoryMutations();

  const items = useMemo<Array<{ record: MemoryRecord; recall?: RecalledMemory }>>(
    () =>
      mode === "recall"
        ? recall.data.map((hit) => ({ record: hit.record, recall: hit }))
        : browse.data.map((record) => ({ record })),
    [mode, recall.data, browse.data],
  );

  const selectedItem = items.find((item) => item.record.id === selectedId) ?? null;
  const selected = selectedItem?.record ?? null;
  const form = useDraftForm();
  const busy = Object.values(mutations).some((m) => m.isPending);
  useEffect(() => { setSelectedId(null); setDialog(null); }, [poolMode]);
  useWebMCP({
    name: "oasis_visible_memories", description: "Read the memories currently shown in the inspector.",
    enabled: hydrated && !browse.isFetching && !recall.isFetching,
    annotations: { readOnlyHint: true, untrustedContentHint: true },
    execute: () => runWebMCPTool("oasis_visible_memories", () => items.length ? items.map(({ record }) => `${record.id}: ${record.title} (${record.status})`).join("\n") : "No memories shown."),
  });
  useWebMCP({
    name: "oasis_select_memory", description: "Select a memory already visible in the inspector.",
    enabled: hydrated && !busy,
    inputSchema: { type: "object", properties: { id: { type: "string", description: "ID returned by oasis_visible_memories." } }, required: ["id"] },
    execute: ({ id }: { id: string }) => runWebMCPTool("oasis_select_memory", () => {
      if (typeof id !== "string" || !items.some(item => item.record.id === id)) throw new Error("Memory is not visible in the current view.");
      setSelectedId(id); return "Memory selected.";
    }),
  });

  function openCreate() {
    form.reset();
    setDialog({ kind: "create" });
  }

  function openEdit(record: MemoryRecord) {
    form.reset(record);
    setDialog({ kind: "edit", record });
  }

  async function run<T>(action: () => Promise<T>, success: string) {
    try {
      await action();
      toast.success(success);
    } catch (error) {
      if (error instanceof MemoryConflictError) {
        toast.error(`${error.code}: ${error.message}`);
      } else {
        toast.error(error instanceof Error ? error.message : "Operation failed");
      }
    }
  }

  async function submitDialog(as: "user" | "model") {
    if (!dialog) return;
    const draft = toDraft(form.value);
    if (dialog.kind === "edit") {
      const record = dialog.record;
      await run(() => mutations.update.mutateAsync({ id: record.id, patch: draft }), "New revision saved");
    } else if (as === "user") {
      await run(() => mutations.create.mutateAsync(draft), "Memory saved as authoritative");
    } else {
      await run(
        () =>
          mutations.propose.mutateAsync({
            draft,
            modelId: modelId.trim() || "unknown-model",
            runtime: modelId.includes(":local") ? "local" : "cloud",
          }),
        "Candidate queued for review",
      );
    }
    setDialog(null);
  }

  return (
    <main className="min-h-screen bg-background">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-end justify-between gap-4 px-6 py-6">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-primary">
              Oasis · local-first memory
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight">Memory Pool Inspector</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              {poolMode === "local" ? "Your local memory pool stays in this browser." : "Your shared memory pool is stored privately in Cloud."} Models propose candidates; only you make a memory authoritative.
            </p>
          </div>
          <div className="flex gap-2">{signedIn && <Button variant="ghost" onClick={() => void (async () => { await cache.cancelQueries(); cache.clear(); setPoolMode("local"); await supabase.auth.signOut(); })()}>Sign out</Button>}<Button onClick={openCreate}>Add memory</Button></div>
        </div>

        {hydrated && stats.data ? (
          <div className="mx-auto max-w-7xl px-6 pb-5">
            <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
              <span>
                <span className="font-mono text-lg text-foreground">{stats.data.total}</span> memories
              </span>
              <span>
                <span className="font-mono text-lg text-status-pending">
                  {stats.data.byStatus.pending}
                </span>{" "}
                waiting for review
              </span>
            </div>
            <DetailsSection label="Pool breakdown" className="mt-3 max-w-md">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-[11px] text-muted-foreground">
                {[
                  ["lineages", stats.data.lineages],
                  ["active", stats.data.byStatus.active],
                  ["pending", stats.data.byStatus.pending],
                  ["superseded", stats.data.byStatus.superseded],
                  ["rejected", stats.data.byStatus.rejected],
                  ["forgotten", stats.data.byStatus.forgotten],
                ].map(([label, value]) => (
                  <div key={String(label)} className="flex items-center justify-between gap-2">
                    <dt className="uppercase tracking-wider">{label}</dt>
                    <dd className="text-foreground/80">{value}</dd>
                  </div>
                ))}
              </dl>
            </DetailsSection>
          </div>
        ) : null}
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-6 py-6 lg:grid-cols-[20rem_minmax(0,1fr)_24rem]">
        <aside className="space-y-4">
          <MemoryFilters value={filters} onChange={setFilters} resultCount={items.length} />
          <ArchivePanel />
          <IntegrationsPanel signedIn={signedIn} />
          <div className="rounded-md border border-border bg-surface p-4">
            <DetailsSection label="Model settings" hint={modelId}>
              <Label
                htmlFor="model-id"
                className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground"
              >
                Proposing model
              </Label>
              <Input
                id="model-id"
                value={modelId}
                onChange={(event) => setModelId(event.target.value)}
                className="bg-background font-mono text-xs"
              />
              <p className="text-xs text-muted-foreground">
                Used when a memory is written as a model candidate. Suffix with <code>:local</code> to
                mark it as an on-device runtime.
              </p>
            </DetailsSection>
          </div>
        </aside>

        <section className="space-y-3">
          {poolMode === "shared" && signedIn && <SharedSummaryPanel />}
          <Tabs value={mode} onValueChange={(next) => setMode(next as Mode)}>
            <TabsList>
              <TabsTrigger value="browse">Browse</TabsTrigger>
              <TabsTrigger value="recall">Best matches</TabsTrigger>
            </TabsList>
          </Tabs>
          <MemoryList
            items={items}
            selectedId={selectedId}
            onSelect={(record) => setSelectedId(record.id)}
            emptyLabel={
              hydrated ? "No memories match these filters yet." : "Opening the local memory store…"
            }
          />
        </section>

        <aside>
          {selected ? (
            <MemoryDetail
              record={selected}
              recall={selectedItem?.recall}
              busy={busy}
              onEdit={() => openEdit(selected)}
              onApprove={(mode) =>
                void run(
                  () => mutations.approve.mutateAsync({ id: selected.id, intent: { mode } }),
                  "Candidate approved",
                )
              }
              onReject={() => void run(() => mutations.reject.mutateAsync(selected.id), "Candidate rejected")}
              onForget={() =>
                void run(() => mutations.forget.mutateAsync(selected.id), "Memory excluded from recall")
              }
              onRestore={() => void run(() => mutations.restore.mutateAsync(selected.id), "Memory restored")}
              onShareHistory={() =>
                void run(
                  () => mutations.share.mutateAsync(selected.lineageId),
                  "Full history is now shareable with connected clients",
                )
              }
              onPurge={() =>
                void run(async () => {
                  await mutations.purge.mutateAsync(selected.lineageId);
                  setSelectedId(null);
                }, "Lineage purged")
              }
            />
          ) : (
            <div className="rounded-md border border-dashed border-border bg-surface p-10 text-center text-sm text-muted-foreground">
              Select a memory to inspect its provenance and lineage.
            </div>
          )}
        </aside>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{dialog?.kind === "edit" ? "Edit memory" : "Add memory"}</DialogTitle>
            <DialogDescription>
              {dialog?.kind === "edit"
                ? "Editing writes a new authoritative revision and supersedes the current one. The original provenance is preserved."
                : "Save it yourself to make it authoritative, or record it as a model candidate that waits for your approval."}
            </DialogDescription>
          </DialogHeader>
          <MemoryForm value={form.value} onChange={form.setValue} />
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            {dialog?.kind === "create" ? (
              <Button variant="secondary" disabled={!form.valid || busy} onClick={() => void submitDialog("model")}>
                Save as candidate
              </Button>
            ) : null}
            <Button disabled={!form.valid || busy} onClick={() => void submitDialog("user")}>
              {dialog?.kind === "edit" ? "Save revision" : "Save as authoritative"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
