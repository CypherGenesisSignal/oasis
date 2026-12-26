/**
 * Order of work when the owner answers a connection request.
 *
 * The auth library navigates away by itself as soon as an approval succeeds,
 * which cancelled the permission save while it was still in flight. Callers
 * must therefore decide WITHOUT navigating (skipBrowserRedirect), and this
 * helper only hands back the return address once permissions are stored.
 */
export type ConsentOutcome =
  | { status: "done"; target: string }
  | { status: "grant-failed"; target: string };

export interface ConsentSteps {
  /** Approve or deny at the auth server without leaving the page. Returns the client's return address. */
  decide(approve: boolean): Promise<string>;
  /** Store the client's first permissions. Must leave an existing grant untouched. */
  saveGrant(): Promise<void>;
}

export async function resolveConsent(approve: boolean, steps: ConsentSteps): Promise<ConsentOutcome> {
  const target = await steps.decide(approve);
  if (!approve) return { status: "done", target };
  // A network blip should not strand a freshly connected client without permissions.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await steps.saveGrant();
      return { status: "done", target };
    } catch {
      // retry once, then report
    }
  }
  return { status: "grant-failed", target };
}
