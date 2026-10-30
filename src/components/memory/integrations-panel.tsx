import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { DetailsSection } from "./details-section";
import { listClients, saveClient, sharedOperation } from "@/lib/oasis/functions";
import { getMemoryService } from "@/lib/memory/memory-store";
import { setPoolMode, usePoolMode } from "@/lib/oasis/pool-mode";
import type { ImportDiff } from "@/lib/memory/archive";
import type { MemoryArchive } from "@/lib/memory/types";
import { toast } from "sonner";

export function IntegrationsPanel({ signedIn }: { signedIn: boolean }) {
  const mode = usePoolMode();
  const cache = useQueryClient();
  const list = useServerFn(listClients);
  const save = useServerFn(saveClient);
  const operate = useServerFn(sharedOperation);
  const clients = useQuery({ queryKey: ["oasis", "clients"], queryFn: () => list(), enabled: signedIn });
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState("");
  const [label, setLabel] = useState("");
  const [migration, setMigration] = useState<{ archive: MemoryArchive; diff: ImportDiff } | null>(null);
  const [allowLocal, setAllowLocal] = useState(false);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); } catch (e) { toast.error(e instanceof Error ? e.message : "Operation failed"); } finally { setBusy(false); }
  }
  async function previewMigration() {
    if (mode !== "local") return;
    const archive = await getMemoryService().exportArchive();
    const inspected = await operate({ data: { operation: "inspect", payload: { archive, mode: "merge", migration: true, allowLocalOnly: true } } });
    setMigration({ archive, diff: inspected.result as unknown as ImportDiff });
  }
  return <div className="space-y-3 border-t border-border pt-4"><DetailsSection label="Shared pool & integrations" hint={mode}>
    {!signedIn ? <Button variant="secondary" asChild><Link to="/auth" search={{ next: "/" }}>Sign in for shared memory</Link></Button> : <>
      <div className="flex gap-2"><Button size="sm" variant={mode === "local" ? "default" : "secondary"} onClick={() => setPoolMode("local")}>Local pool</Button><Button size="sm" variant={mode === "shared" ? "default" : "secondary"} disabled={busy} onClick={() => void run(async () => { await operate({ data: { operation: "stats", payload: {} } }); setPoolMode("shared"); })}>Shared pool</Button></div>
      <p className="text-xs text-muted-foreground">{mode === "local" ? "This browser only. Nothing uploads automatically." : "Private Cloud pool. External clients see only complete externally-shareable histories."}</p>
      <p className="text-xs text-muted-foreground">MCP configured · publication and client connection required</p>
      <LabelledAddress />
      {mode === "local" && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(previewMigration)}>Preview copy to shared pool</Button>}
      {migration && <div className="space-y-3 border-l-2 border-primary pl-3"><p className="text-sm">Copy {migration.archive.records.length} records: {migration.diff.added} new, {migration.diff.skipped} unchanged. Local records stay intact.</p><p className="text-xs text-muted-foreground">{migration.archive.records.filter(r => r.visibility === "local-only").length} records are marked local-only. Their labels stay unchanged; external access remains blocked.</p><label className="flex items-start gap-2 text-xs"><Checkbox checked={allowLocal} onCheckedChange={v => setAllowLocal(v === true)} />I explicitly allow uploading local-only records to my private shared pool.</label><div className="flex gap-2"><Button size="sm" disabled={busy || (!allowLocal && migration.archive.records.some(r => r.visibility === "local-only"))} onClick={() => void run(async () => { await operate({ data: { operation: "import", payload: { archive: migration.archive, mode: "merge", migration: true, allowLocalOnly: allowLocal } } }); setMigration(null); await cache.invalidateQueries(); toast.success("Copied complete histories; local pool retained."); })}>Confirm copy</Button><Button size="sm" variant="ghost" onClick={() => setMigration(null)}>Cancel</Button></div></div>}
      <h3 className="text-sm font-medium">Authorized clients</h3>
      {clients.error && <p role="alert" className="text-xs text-destructive">Could not load client permissions.</p>}
      {clients.data?.clients.length === 0 && <p className="text-xs text-muted-foreground">No authorized clients</p>}
      {clients.data?.clients.map(client => <div key={client.client_id} className="space-y-2 border-b border-border py-3"><p className="text-sm">{client.label} {client.revoked ? "· revoked" : ""}</p><p className="break-all font-mono text-[10px] text-muted-foreground">{client.client_id}</p><div className="flex flex-wrap gap-3">{(["read", "propose", "revise", "revoke"] as const).map(permission => <label key={permission} className="flex items-center gap-1 text-xs"><Checkbox disabled={busy || client.revoked} checked={client.permissions.includes(permission)} onCheckedChange={checked => void run(async () => { await save({ data: { clientId: client.client_id, label: client.label, revoked: client.revoked, permissions: (checked ? [...client.permissions, permission] : client.permissions.filter(p => p !== permission)) as Array<"read" | "propose" | "revise" | "revoke"> } }); await clients.refetch(); })} />{permission}</label>)}</div><Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await save({ data: { clientId: client.client_id, label: client.label, permissions: client.permissions as Array<"read" | "propose" | "revise" | "revoke">, revoked: !client.revoked } }); await clients.refetch(); })}>{client.revoked ? "Restore access" : "Revoke access"}</Button></div>)}
      <DetailsSection label="Add registered client"><Input aria-label="OAuth client ID" placeholder="OAuth client ID" value={clientId} onChange={e => setClientId(e.target.value)} /><Input aria-label="Client label" placeholder="Client label" value={label} onChange={e => setLabel(e.target.value)} /><Button size="sm" disabled={busy || !clientId.trim() || !label.trim()} onClick={() => void run(async () => { await save({ data: { clientId: clientId.trim(), label: label.trim(), permissions: ["read", "propose"], revoked: false } }); setClientId(""); setLabel(""); await clients.refetch(); })}>Grant read and propose</Button></DetailsSection>
    </>}
  </DetailsSection></div>;
}
function LabelledAddress() {
  const [copied, setCopied] = useState(false);
  return <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(new URL("/mcp", window.location.origin).href).then(() => setCopied(true)).catch(() => toast.error("Could not copy the address.")); }}>{copied ? "Address copied" : "Copy current MCP address"}</Button>;
}