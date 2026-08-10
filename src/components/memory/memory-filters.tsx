import { DetailsSection } from "@/components/memory/details-section";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MEMORY_STATUSES,
  MEMORY_TYPES,
  MEMORY_VISIBILITIES,
  type MemoryStatus,
  type MemoryType,
  type MemoryVisibility,
} from "@/lib/memory/types";
import { cn } from "@/lib/utils";
import { Search } from "lucide-react";

export interface FilterState {
  text: string;
  types: MemoryType[];
  statuses: MemoryStatus[];
  visibility: MemoryVisibility[];
  includeForgotten: boolean;
}

export const defaultFilters: FilterState = {
  text: "",
  types: [],
  statuses: [],
  visibility: [],
  includeForgotten: false,
};

/** Consumer-facing shortcuts over the same status filter the core already understands. */
export type QuickView = "all" | "review" | "forgotten";

export function quickViewOf(value: FilterState): QuickView {
  if (value.includeForgotten && value.statuses.length === 1 && value.statuses[0] === "forgotten") {
    return "forgotten";
  }
  if (!value.includeForgotten && value.statuses.length === 1 && value.statuses[0] === "pending") {
    return "review";
  }
  return "all";
}

export function applyQuickView(value: FilterState, view: QuickView): FilterState {
  if (view === "review") return { ...value, statuses: ["pending"], includeForgotten: false };
  if (view === "forgotten") return { ...value, statuses: ["forgotten"], includeForgotten: true };
  return { ...value, statuses: [], includeForgotten: false };
}

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

function Toggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-sm border px-2 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors",
        active
          ? "border-primary/60 bg-primary/15 text-primary"
          : "border-border bg-surface text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function MemoryFilters({
  value,
  onChange,
  resultCount,
}: {
  value: FilterState;
  onChange: (next: FilterState) => void;
  resultCount: number;
}) {
  const set = (patch: Partial<FilterState>) => onChange({ ...value, ...patch });
  const view = quickViewOf(value);
  const advancedCount = value.types.length + value.visibility.length;

  return (
    <div className="space-y-3 rounded-md border border-border bg-surface p-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="memory-search"
          value={value.text}
          onChange={(event) => set({ text: event.target.value })}
          placeholder="Search memories…"
          aria-label="Search memories"
          className="bg-background pl-9 text-sm"
        />
      </div>

      <div className="flex overflow-hidden rounded-sm border border-border">
        {(
          [
            ["all", "All"],
            ["review", "Needs review"],
            ["forgotten", "Forgotten"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => onChange(applyQuickView(value, id))}
            className={cn(
              "flex-1 px-2 py-1.5 text-xs transition-colors",
              view === id
                ? "bg-primary/20 text-primary"
                : "bg-surface text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <Badge variant="outline" className="font-mono text-[11px]">
          {resultCount} shown
        </Badge>
        <Button variant="ghost" size="sm" onClick={() => onChange(defaultFilters)}>
          Reset
        </Button>
      </div>

      <DetailsSection
        label="Advanced filters"
        hint={advancedCount > 0 ? `${advancedCount} active` : undefined}
      >
        <div className="space-y-2">
          <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Status</p>
          <div className="flex flex-wrap gap-1.5">
            {MEMORY_STATUSES.map((status) => (
              <Toggle
                key={status}
                active={value.statuses.includes(status)}
                onClick={() => set({ statuses: toggle(value.statuses, status) })}
              >
                {status}
              </Toggle>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Type</p>
          <div className="flex flex-wrap gap-1.5">
            {MEMORY_TYPES.map((type) => (
              <Toggle
                key={type}
                active={value.types.includes(type)}
                onClick={() => set({ types: toggle(value.types, type) })}
              >
                {type}
              </Toggle>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">Privacy</p>
          <div className="flex flex-wrap gap-1.5">
            {MEMORY_VISIBILITIES.map((visibility) => (
              <Toggle
                key={visibility}
                active={value.visibility.includes(visibility)}
                onClick={() => set({ visibility: toggle(value.visibility, visibility) })}
              >
                {visibility}
              </Toggle>
            ))}
          </div>
        </div>

        <Toggle
          active={value.includeForgotten}
          onClick={() => set({ includeForgotten: !value.includeForgotten })}
        >
          include forgotten
        </Toggle>
      </DetailsSection>
    </div>
  );
}
