import type { MemoryOrigin, MemoryStatus, MemoryVisibility } from "@/lib/memory/types";
import { cn } from "@/lib/utils";

const statusStyle: Record<MemoryStatus, string> = {
  active: "bg-status-active-soft text-status-active border-status-active/40",
  pending: "bg-status-pending-soft text-status-pending border-status-pending/40",
  superseded: "bg-status-superseded-soft text-status-superseded border-status-superseded/40",
  rejected: "bg-status-rejected-soft text-status-rejected border-status-rejected/40",
  forgotten: "bg-status-forgotten-soft text-status-forgotten border-status-forgotten/40",
};

const chip =
  "inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 font-mono text-[11px] uppercase tracking-wider";

export function StatusBadge({ status }: { status: MemoryStatus }) {
  return <span className={cn(chip, statusStyle[status])}>{status}</span>;
}

export function AuthorityBadge({ status }: { status: MemoryStatus }) {
  const authoritative = status === "active";
  return (
    <span
      className={cn(
        chip,
        authoritative
          ? "border-primary/50 bg-primary/15 text-primary"
          : "border-border bg-muted text-muted-foreground",
      )}
    >
      {authoritative ? "authoritative" : "candidate"}
    </span>
  );
}

export function OriginBadge({ origin }: { origin: MemoryOrigin }) {
  const label =
    origin.kind === "model"
      ? `${origin.runtime} · ${origin.modelId}`
      : origin.kind === "import"
        ? `import · ${origin.fileName}`
        : origin.kind;
  return <span className={cn(chip, "border-border bg-surface-raised text-muted-foreground")}>{label}</span>;
}

export function VisibilityBadge({ visibility }: { visibility: MemoryVisibility }) {
  return (
    <span
      className={cn(
        chip,
        visibility === "local-only"
          ? "border-border bg-surface-raised text-muted-foreground"
          : "border-chart-2/40 bg-chart-2/10 text-chart-2",
      )}
    >
      {visibility}
    </span>
  );
}

export function Chip({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn(chip, "border-border bg-surface-raised text-muted-foreground", className)}>{children}</span>;
}
