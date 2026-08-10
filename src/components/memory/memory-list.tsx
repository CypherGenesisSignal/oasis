import { AuthorityBadge, Chip, OriginBadge, StatusBadge, VisibilityBadge } from "@/components/memory/badges";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { MemoryRecord, RecalledMemory } from "@/lib/memory/types";
import { cn } from "@/lib/utils";

function scopeLabel(record: MemoryRecord): string {
  if (record.scope.kind === "project") return `project:${record.scope.projectId}`;
  if (record.scope.kind === "conversation") return `conv:${record.scope.conversationId}`;
  return "personal";
}

export function MemoryList({
  items,
  selectedId,
  onSelect,
  emptyLabel,
}: {
  items: Array<{ record: MemoryRecord; recall?: RecalledMemory }>;
  selectedId: string | null;
  onSelect: (record: MemoryRecord) => void;
  emptyLabel: string;
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border bg-surface p-10 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  return (
    <ScrollArea className="h-[calc(100vh-19rem)] rounded-md border border-border bg-surface">
      <ul className="divide-y divide-border">
        {items.map(({ record, recall }) => (
          <li key={record.id}>
            <button
              type="button"
              onClick={() => onSelect(record)}
              className={cn(
                "w-full space-y-2 px-4 py-3 text-left transition-colors hover:bg-surface-raised",
                selectedId === record.id && "bg-surface-raised ring-1 ring-inset ring-primary/40",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <span className="font-medium leading-tight">{record.title}</span>
                {recall ? (
                  <span className="shrink-0 font-mono text-[11px] text-primary">
                    {recall.retrievalScore.toFixed(3)}
                  </span>
                ) : null}
              </div>
              <p className="line-clamp-2 text-sm text-muted-foreground">{record.content}</p>
              <div className="flex flex-wrap gap-1.5">
                <StatusBadge status={record.status} />
                <AuthorityBadge status={record.status} />
                <Chip>{record.type}</Chip>
                <Chip>{scopeLabel(record)}</Chip>
                <VisibilityBadge visibility={record.visibility} />
                <OriginBadge origin={record.provenance.originating.origin} />
                {record.revision ? <Chip>rev {record.revision}</Chip> : null}
              </div>
              {recall ? (
                <p className="font-mono text-[11px] text-muted-foreground">{recall.explanation.reason}</p>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </ScrollArea>
  );
}
