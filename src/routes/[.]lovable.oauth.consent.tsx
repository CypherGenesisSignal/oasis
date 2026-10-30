import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { saveClient } from "@/lib/oasis/functions";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
export const Route = createFileRoute("/.lovable/oauth/consent")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>) => ({ authorization_id: typeof s["authorization_id"] === "string" ? s["authorization_id"] : "" }),
  head: () => ({ meta: [{ title: "Oasis — Connect a client" }, { name: "description", content: "Review an external client's request to connect to Oasis." }, { property: "og:title", content: "Oasis — Connect a client" }, { property: "og:description", content: "Authorize shared memory access without granting approval authority." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  beforeLoad: async ({ search, location }) => {
    if (!search.authorization_id) throw new Error("Missing connection request.");
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/auth", search: { next: location.pathname + location.searchStr } });
  },
  loader: async ({ location }) => {
    const id = new URLSearchParams(location.search).get("authorization_id");
    if (!id) throw new Error("Missing connection request.");
    const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
    if (error) throw new Error("This connection request expired or could not be loaded.");
    if (data && "redirect_url" in data && !('client' in data)) throw redirect({ href: data.redirect_url });
    return data;
  },
  errorComponent: ({ error }) => <main className="mx-auto max-w-md space-y-4 px-6 py-20"><h1 className="text-xl">Connection unavailable</h1><p role="alert">{error instanceof Error ? error.message : "Could not load request."}</p><a href="/">Return to Oasis</a></main>,
  component: Consent,
});
function Consent() {
  const details = Route.useLoaderData();
  const { authorization_id } = Route.useSearch();
  const save = useServerFn(saveClient);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsedClient = z.object({ id: z.string(), name: z.string().optional() }).safeParse(details && "client" in details ? details.client : null);
  const client = parsedClient.success ? parsedClient.data : null;
  async function decide(approve: boolean) {
    setBusy(true); setError(null);
    try {
      if (approve) {
        if (!client) throw new Error("Client details are missing.");
        await save({ data: { clientId: client.id, label: client.name ?? "External client", permissions: ["read", "propose"], revoked: false } });
      }
      const response = approve ? await supabase.auth.oauth.approveAuthorization(authorization_id) : await supabase.auth.oauth.denyAuthorization(authorization_id);
      if (response.error) throw new Error("The connection decision could not be saved. Try again.");
      const target = response.data?.redirect_url;
      if (!target) throw new Error("No return address was provided.");
      window.location.href = target;
    } catch (e) { setError(e instanceof Error ? e.message : "Connection failed."); setBusy(false); }
  }
  return <main className="mx-auto max-w-lg space-y-6 px-6 py-20"><p className="font-mono text-primary">OASIS</p><h1 className="text-2xl font-semibold">Connect {client?.name ?? "a client"} to Oasis</h1><p className="text-muted-foreground">Allow approved shareable memory reads and proposals awaiting your review. This never grants memory approval.</p>{details && "redirect_uri" in details && <p className="break-all text-sm text-muted-foreground">Return address: {details.redirect_uri}</p>}<p className="text-sm">Private and local-only memory stays unavailable to external clients. You can revoke access in Integrations.</p>{error && <p role="alert" className="text-destructive">{error}</p>}<div className="flex gap-3"><Button disabled={busy} onClick={() => void decide(true)}>Allow read and propose</Button><Button disabled={busy} variant="secondary" onClick={() => void decide(false)}>Cancel connection</Button></div></main>;
}