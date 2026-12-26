import { AuthorityBadge, Chip, OriginBadge, StatusBadge, VisibilityBadge } from "@/components/memory/badges";
import { DetailsSection } from "@/components/memory/details-section";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useLineage } from "@/lib/memory/hooks";
import type { MemoryRecord, RecalledMemory } from "@/lib/memory/types";
import { cn } from "@/lib/utils";

function ts(value: string) {
  return new Date(value).toLocaleString();
}

export function MemoryDetail({
  record,
  recall,
  onEdit,
  onApprove,
  onReject,
  onForget,
  onRestore,
  onShareHistory,
  onPurge,
  busy,
}: {
  record: MemoryRecord;
  recall?: RecalledMemory | undefined;
  onEdit: () => void;
  onApprove: (mode: "strict" | "supersede") => void;
  onReject: () => void;
  onForget: () => void;
  onRestore: () => void;
  onShareHistory: () => void;
  onPurge: () => void;
  busy: boolean;
}) {
  const lineage = useLineage(record.lineageId);
  // Connected clients see a memory only when every version in its history is shareable.
  // Until the loaded history includes this record, its sharing status is not known;
  // never claim "visible" on a guess.
  const historyKnown = !lineage.isError && lineage.data.some((entry) => entry.id === record.id);
  const history = lineage.data;
  const privateVersions = history.filter((entry) => entry.visibility !== "externally-shareable").length;
  const fullyShared = historyKnown && privateVersions === 0;

  return (
    <div className="space-y-4 rounded-md border border-border bg-surface p-5">
      <header className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={record.status} />
          <Chip>{record.type}</Chip>
        </div>
        <h2 className="text-lg font-semibold leading-tight">{record.title}</h2>
        <p className="whitespace-pre-wrap text-sm text-foreground/90">{record.content}</p>
        {record.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {record.tags.map((tag) => (
              <Chip key={tag}>#{tag}</Chip>
            ))}
          </div>
        ) : null}
      </header>

      {/* Primary actions, always visible and first. */}
      <div className="flex flex-wrap gap-2">
        {record.status === "active" ? (
          <>
            <Button size="sm" onClick={onEdit} disabled={busy}>
              Edit
            </Button>
            <Button size="sm" variant="secondary" onClick={onForget} disabled={busy}>
              Forget
            </Button>
          </>
        ) : null}

        {record.status === "pending" ? (
          <>
            <Button size="sm" onClick={() => onApprove("strict")} disabled={busy}>
              Approve
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onApprove("supersede")} disabled={busy}>
              Approve &amp; replace
            </Button>
            <Button size="sm" variant="ghost" onClick={onReject} disabled={busy}>
              Reject
            </Button>
          </>
        ) : null}

        {record.status === "forgotten" ? (
          <Button size="sm" onClick={onRestore} disabled={busy}>
            Restore
          </Button>
        ) : null}
      </div>

      <p className="text-xs text-muted-foreground">
        {record.status === "active"
          ? "Editing keeps the old version in history. Forgetting hides it from recall — you can restore it later."
          : record.status === "pending"
            ? "A model proposed this. It stays out of recall as authoritative until you approve it."
            : record.status === "forgotten"
              ? "Hidden from recall. Restoring brings it back untouched."
              : "Kept for history. It no longer answers recalls."}
      </p>

      {/* Everything below is internal machinery: secondary and collapsed. */}
      <div className="space-y-2">
        <DetailsSection label="Details" hint={record.status === "active" ? "authoritative" : "candidate"}>
          <div className="flex flex-wrap gap-1.5">
            <AuthorityBadge status={record.status} />
            <VisibilityBadge visibility={record.visibility} />
            <Chip>confidence {record.sourceConfidence.toFixed(2)}</Chip>
            {record.revision ? <Chip>rev {record.revision}</Chip> : null}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 font-mono text-[11px] text-muted-foreground">
            <div>
              <dt className="uppercase tracking-wider">id</dt>
              <dd className="break-all text-foreground/80">{record.id}</dd>
            </div>
            <div>
              <dt className="uppercase tracking-wider">lineage</dt>
              <dd className="break-all text-foreground/80">{record.lineageId}</dd>
            </div>
            <div>
              <dt className="uppercase tracking-wider">created</dt>
              <dd className="text-foreground/80">{ts(record.createdAt)}</dd>
            </div>
            <div>
              <dt className="uppercase tracking-wider">updated</dt>
              <dd className="text-foreground/80">{ts(record.updatedAt)}</dd>
            </div>
            {record.proposedAgainstId ? (
              <div className="col-span-2">
                <dt className="uppercase tracking-wider">proposed against</dt>
                <dd className="break-all text-foreground/80">{record.proposedAgainstId}</dd>
              </div>
            ) : null}
          </dl>
        </DetailsSection>

        {recall ? (
          <DetailsSection label="Why this ranked" hint={recall.retrievalScore.toFixed(3)}>
            <p className="text-xs text-muted-foreground">{recall.explanation.reason}</p>
            <p className="text-xs text-muted-foreground">
              This is a relative ranking score, not a probability of correctness. Exact full titles
              take priority. Common English filler words earn no general-match points, and each
              distinct term counts once per field. Source confidence describes the source, not the match.
            </p>
            <dl className="space-y-1 font-mono text-[11px] text-muted-foreground">
              <div className="flex items-center justify-between gap-2">
                <dt className="uppercase tracking-wider">matched on</dt>
                <dd className="text-foreground/80">{recall.explanation.matchedOn.join(", ") || "—"}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="uppercase tracking-wider">terms</dt>
                <dd className="text-foreground/80">{recall.explanation.matchedTerms.join(", ") || "—"}</dd>
              </div>
              {Object.entries(recall.explanation.fieldWeights).map(([field, weight]) => (
                <div key={field} className="flex items-center justify-between gap-2">
                  <dt className="uppercase tracking-wider">weight · {field}</dt>
                  <dd className="text-foreground/80">{weight.toFixed(3)}</dd>
                </div>
              ))}
            </dl>
          </DetailsSection>
        ) : null}

        <DetailsSection label="Provenance" hint={`${record.provenance.events.length} events`}>
          <div className="rounded-sm border border-border bg-background p-3">
            <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">origin</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <OriginBadge origin={record.provenance.originating.origin} />
              <span className="font-mono text-[11px] text-muted-foreground">
                {ts(record.provenance.originating.recordedAt)}
              </span>
            </div>
          </div>
          <ol className="space-y-1.5">
            {record.provenance.events.map((event, index) => (
              <li
                key={`${event.recordedAt}-${index}`}
                className="flex flex-wrap items-center gap-2 rounded-sm border border-border/70 bg-background/60 px-3 py-2"
              >
                <span className="font-mono text-[11px] uppercase tracking-wider text-primary">
                  {event.action}
                </span>
                <OriginBadge origin={event.origin} />
                <span className="font-mono text-[11px] text-muted-foreground">{ts(event.recordedAt)}</span>
                {event.note ? <span className="text-xs text-muted-foreground">{event.note}</span> : null}
              </li>
            ))}
          </ol>
        </DetailsSection>

        <DetailsSection label="History" hint={`${lineage.data.length} versions`}>
          <ol className="space-y-1.5">
            {lineage.data.map((entry) => (
              <li
                key={entry.id}
                className={cn(
                  "flex flex-wrap items-center gap-2 rounded-sm border px-3 py-2 text-xs",
                  entry.id === record.id
                    ? "border-primary/50 bg-primary/10"
                    : "border-border bg-background/60",
                )}
              >
                <StatusBadge status={entry.status} />
                <span className="font-mono text-[11px] text-muted-foreground">
                  {entry.revision ? `rev ${entry.revision}` : "candidate"}
                </span>
                <span className="truncate">{entry.title}</span>
              </li>
            ))}
          </ol>
        </DetailsSection>

        <DetailsSection label="Sharing" hint={!historyKnown ? (lineage.isError ? "unknown" : "checking") : fullyShared ? "visible to clients" : "private"}>
          {!historyKnown ? (
            <p className="text-xs text-muted-foreground">
              {lineage.isError
                ? "This memory's history could not be loaded, so whether clients can see it is unknown. Reload to check again."
                : "Checking this memory's history…"}
            </p>
          ) : fullyShared ? (
            <p className="text-xs text-muted-foreground">
              Every version in this history is shareable, so connected clients you have authorized
              can read the approved version.
            </p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Connected clients cannot see this memory: {privateVersions} of {history.length}{" "}
                {history.length === 1 ? "version" : "versions"} in its history {privateVersions === 1 ? "is" : "are"} private.
                Changing privacy in the editor only affects the new version, so older private
                versions keep the whole history hidden.
              </p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="outline" disabled={busy}>
                    Share full history
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Share this memory's full history?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This marks all {history.length} {history.length === 1 ? "version" : "versions"} as
                      externally shareable, including older versions and suggestions you have not
                      approved. Connected clients read the approved version and can see that the
                      earlier versions exist. Nothing is rewritten; the change is recorded in each
                      version's provenance. To make it private again you edit the memory, which
                      hides the history from clients once more.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={onShareHistory}>Share full history</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </>
          )}
        </DetailsSection>

        <DetailsSection label="Danger zone">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button size="sm" variant="destructive" disabled={busy}>
                Delete permanently
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete this memory and all its history?</AlertDialogTitle>
                <AlertDialogDescription>
                  Forget only hides a memory from recall — it can be restored. This deletes every version
                  and candidate in its history, including provenance. It cannot be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={onPurge}>Delete permanently</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </DetailsSection>
      </div>
    </div>
  );
}
