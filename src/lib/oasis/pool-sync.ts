import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { usePoolMode } from "./pool-mode";

/**
 * One cheap check instead of re-downloading the pool on a timer: every write
 * bumps the pool's version number, so the shared view only reloads memories
 * when that number moves. The owner reads their own row; nothing else is fetched.
 */
export function useSharedPoolSync(): void {
  const mode = usePoolMode();
  const cache = useQueryClient();
  const seen = useRef<number | null>(null);
  const version = useQuery({
    queryKey: ["oasis", "pool-version"],
    enabled: mode === "shared",
    refetchInterval: mode === "shared" ? 5000 : false,
    queryFn: async () => {
      const { data, error } = await supabase.from("oasis_pools").select("version").maybeSingle();
      if (error) throw new Error("Could not check the shared pool.");
      return data?.version ?? null;
    },
  });
  const current = mode === "shared" ? (version.data ?? null) : null;
  useEffect(() => {
    if (current === null) { seen.current = null; return; }
    if (seen.current !== null && seen.current !== current) void cache.invalidateQueries({ queryKey: ["memory"] });
    seen.current = current;
  }, [current, cache]);
}
