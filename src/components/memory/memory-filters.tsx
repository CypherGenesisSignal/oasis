import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MEMORY_STATUSES,
  MEMORY_TYPES,
  MEMORY_VISIBILITIES,
  type MemoryStatus,
  type MemoryType,
  type MemoryVisibility,
} from "@/lib/memory/types";
import { cn } from "@/lib/utils";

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

  return (
    <div className="space-y-4 rounded-md border border-border bg-surface p-4">
      <div className="space-y-1.5">
        <Label htmlFor="memory-search" className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          Search
        </Label>
        <Input
          id="memory-search"
          value={value.text}
          onChange={(event) => set({ text: event.target.value })}
          placeholder="lexical recall over title, content, tags…"
          className="bg-background font-mono text-sm"
        />
      </div>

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

      <div className="flex items-center justify-between border-t border-border pt-3">
        <Toggle
          active={value.includeForgotten}
          onClick={() => set({ includeForgotten: !value.includeForgotten })}
        >
          include forgotten
        </Toggle>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-[11px]">
            {resultCount} shown
          </Badge>
          <Button variant="ghost" size="sm" onClick={() => onChange(defaultFilters)}>
            Reset
          </Button>
        </div>
      </div>
    </div>
  );
}
