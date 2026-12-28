import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { lovable } from "@/integrations/lovable";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { oauthReturnPath } from "@/lib/oauth-return-path";
import "@lovable.dev/cloud-auth-js/styles.css";
export const Route = createFileRoute("/auth")({
  staticData: { sitemap: false },
  validateSearch: (s: Record<string, unknown>) => ({ next: oauthReturnPath(s["next"]) }),
  head: () => ({ meta: [{ title: "Oasis — Sign in" }, { name: "description", content: "Sign in to your private Oasis shared memory pool." }, { property: "og:title", content: "Oasis — Sign in" }, { property: "og:description", content: "Private shared memory, governed by you." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Auth,
});
function Auth() {
  const { next } = Route.useSearch();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) return;
      const stored = sessionStorage.getItem("oasis-auth-next");
      sessionStorage.removeItem("oasis-auth-next");
      void router.navigate({ href: oauthReturnPath(stored ?? next) });
    });
  }, [next, router]);
  async function signIn(provider: "google" | "lovable") {
    setBusy(true); setError(null);
    sessionStorage.setItem("oasis-auth-next", next);
    const callback = new URL("/auth", window.location.origin);
    callback.searchParams.set("next", next);
    try {
      const result = await lovable.auth.signInWithOAuth(provider, { redirect_uri: callback.href });
      if (result.error) { setError(result.error.message); setBusy(false); return; }
      if (!result.redirected) await router.navigate({ href: next });
    } catch { setError("Sign-in could not be completed. Try again."); setBusy(false); }
  }
  return <main className="flex min-h-screen items-center justify-center bg-background px-6"><section className="w-full max-w-sm space-y-6"><Link to="/" className="font-mono text-primary">OASIS</Link><h1 className="text-2xl font-semibold">Sign in to shared memory</h1><div className="space-y-3"><Button className="w-full" variant="secondary" disabled={busy} onClick={() => void signIn("google")}>Continue with Google</Button><Button className="lovable-auth-button w-full" disabled={busy} onClick={() => void signIn("lovable")}>Continue with Lovable</Button></div>{error && <p role="alert" className="text-destructive">{error}</p>}<Link to="/" className="text-sm text-muted-foreground">Return to local memories</Link></section></main>;
}