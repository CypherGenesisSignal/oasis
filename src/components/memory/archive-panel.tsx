import { DetailsSection } from "@/components/memory/details-section";
import { Button } from "@/components/ui/button";
import { archiveFileName, serializeArchive, type ImportMode } from "@/lib/memory/archive";
import { useMemoryMutations } from "@/lib/memory/hooks";
import { getMemoryService } from "@/lib/memory/memory-store";
import { useRef, useState } from "react";
import { toast } from "sonner";

export function ArchivePanel() {
  const { importArchive } = useMemoryMutations();
  const [mode, setMode] = useState<ImportMode>("merge");
  const fileInput = useRef<HTMLInputElement>(null);

  async function handleExport() {
    try {
      const archive = await getMemoryService().exportArchive();
      const blob = new Blob([serializeArchive(archive)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = archiveFileName(archive.exportedAt);
      link.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${archive.records.length} records`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
    }
  }

  async function handleImport(file: File) {
    try {
      const raw: unknown = JSON.parse(await file.text());
      const diff = await importArchive.mutateAsync({ raw, mode });
      toast.success(
        `Imported: ${diff.added} added, ${diff.updated} updated, ${diff.skipped} skipped`,
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Import rejected");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="space-y-3 rounded-md border border-border bg-surface p-4">
      <h3 className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Your data
      </h3>

      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" variant="secondary" onClick={handleExport}>
          Export
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => fileInput.current?.click()}
          disabled={importArchive.isPending}
        >
          Import
        </Button>
      </div>

      <DetailsSection label="Import options" hint={mode}>
        <div className="flex overflow-hidden rounded-sm border border-border">
          {(["merge", "replace"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setMode(option)}
              className={
                "flex-1 px-2 py-1 font-mono text-[11px] uppercase tracking-wider transition-colors " +
                (mode === option
                  ? "bg-primary/20 text-primary"
                  : "bg-surface text-muted-foreground hover:text-foreground")
              }
            >
              {option}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Portable JSON. Imports are validated whole and applied in one transaction — a corrupt archive
          changes nothing. Replace swaps the whole pool; merge keeps what you have.
        </p>
      </DetailsSection>

      <input
        ref={fileInput}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleImport(file);
        }}
      />
    </div>
  );
}
