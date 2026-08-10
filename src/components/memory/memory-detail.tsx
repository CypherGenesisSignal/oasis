import { AuthorityBadge, Chip, OriginBadge, StatusBadge, VisibilityBadge } from "@/components/memory/badges";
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
import { Separator } from "@/components/ui/separator";
import { useLineage } from "@/lib/memory/hooks";
import type { MemoryRecord } from "@/lib/memory/types";
import { cn } from "@/lib/utils";

function ts(value: string) {
  return new Date(value).toLocaleString();
}

export function MemoryDetail({
  record,
  onEdit,
  onApprove,
  onReject,
  onForget,
  onRestore,
  onPurge,
  busy,
}: {
  record: MemoryRecord;
  onEdit: () => void;
  onApprove: (mode: "strict" | "supersede") => void;
  onReject: () => void;
  onForget: () => void;
  onRestore: () => void;
  onPurge: () => void;
  busy: boolean;
}) {
  const lineage = useLineage(record.lineageId);

  return (
    <div className="space-y-5 rounded-md border border-border bg-surface p-5">
      <header className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <StatusBadge status={record.status} />
          <AuthorityBadge status={record.status} />
          <VisibilityBadge visibility={record.visibility} />
          <Chip>{record.type}</Chip>
          <Chip>conf {record.sourceConfidence.toFixed(2)}</Chip>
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

      <Separator />

      <section className="space-y-2">
        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          Provenance (append-only)
        </h3>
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
      </section>

      <section className="space-y-2">
        <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Lineage</h3>
        <ol className="space-y-1.5">
          {lineage.data.map((entry) => (
            <li
              key={entry.id}
              className={cn(
                "flex flex-wrap items-center gap-2 rounded-sm border px-3 py-2 text-xs",
                entry.id === record.id ? "border-primary/50 bg-primary/10" : "border-border bg-background/60",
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
      </section>

      <Separator />

      <div className="flex flex-wrap gap-2">
        {record.status === "active" ? (
          <>
            <Button size="sm" onClick={onEdit} disabled={busy}>
              Edit (new revision)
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
              Approve &amp; supersede
            </Button>
            <Button size="sm" variant="ghost" onClick={onReject} disabled={busy}>
              Reject
            </Button>
          </>
        ) : null}

        {record.status === "forgotten" ? (
          <Button size="sm" variant="secondary" onClick={onRestore} disabled={busy}>
            Restore
          </Button>
        ) : null}

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button size="sm" variant="destructive" disabled={busy}>
              Purge lineage
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Purge this entire lineage?</AlertDialogTitle>
              <AlertDialogDescription>
                Forget only hides a memory from recall — it can be restored. Purge permanently deletes
                every revision and candidate in this lineage, including its provenance. This cannot be
                undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={onPurge}>Purge permanently</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
