import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

/**
 * Secondary, internal-machinery disclosure. Collapsed by default everywhere:
 * provenance, lineage, ids, confidence, recall explanations, conflict details.
 */
export function DetailsSection({
  label,
  hint,
  children,
  className,
  defaultOpen = false,
}: {
  label: string;
  hint?: string | undefined;
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("rounded-sm border border-border/70", className)}>
      <CollapsibleTrigger className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-surface-raised">
        <ChevronRight
          className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
        />
        <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">{label}</span>
        {hint ? <span className="ml-auto text-[11px] text-muted-foreground/70">{hint}</span> : null}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-3 border-t border-border/70 px-3 py-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
