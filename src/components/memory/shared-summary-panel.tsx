import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { summarizeSharedMemories } from "@/lib/oasis/summary.functions";
import { noteOwnWrite } from "@/lib/oasis/pool-mode";

export function SharedSummaryPanel() {
  const summarize = useServerFn(summarizeSharedMemories);
  const cache = useQueryClient();
  const generation = useMutation({
    mutationFn: () => summarize(),
    onSuccess: async result => {
      if (result.kind === "saved") {
        noteOwnWrite(result.version);
        await cache.invalidateQueries({ queryKey: ["memory"] });
      }
    },
    retry: false,
  });
  return <section aria-label="Newly approved memories summary" className="space-y-3 rounded-md border border-border bg-surface p-4">
    <div>
      <h2 className="text-sm font-semibold">Newly approved memories</h2>
      <p className="mt-1 text-xs text-muted-foreground">AI Gateway summarizes approvals from the last seven days. Only fully shareable histories are sent; local memories never leave this browser.</p>
    </div>
    <Button size="sm" variant="secondary" disabled={generation.isPending} onClick={() => generation.mutate()}>
      {generation.isPending ? "Summarizing…" : "Generate summary candidate"}
    </Button>
    <p className="text-xs text-muted-foreground">Uses workspace AI credits. Saved summaries wait for your approval, just like model proposals.</p>
    {generation.isPending && <p role="status" className="text-xs text-muted-foreground">Reading approved memories and generating a concise summary…</p>}
    {generation.error && <p role="alert" className="text-xs text-destructive">{generation.error instanceof Error ? generation.error.message : "Could not save the summary. Check the pool before trying again."}</p>}
    {generation.data?.kind === "saved" ? <div className="space-y-2 border-t border-border pt-3">
      <p role="status" className="text-xs text-status-pending">Saved as a candidate · {generation.data.sourceCount} of {generation.data.eligibleCount} eligible memories</p>
      <p className="whitespace-pre-wrap text-sm">{generation.data.record.content}</p>
      <p className="text-xs text-muted-foreground">Select “Newly approved memories: summary” in Browse to review and approve it.</p>
    </div> : generation.data && <p role={generation.data.kind === "error" ? "alert" : "status"} className="text-xs text-muted-foreground">{generation.data.message}</p>}
  </section>;
}