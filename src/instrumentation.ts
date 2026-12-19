// Structured server-side error logging (Phase 3). Vercel and most hosts
// collect stdout/stderr, so one JSON line per failed request is enough to
// search by route or by the digest shown to the user on the error screen.
export async function onRequestError(
  error: unknown,
  request: { path: string; method: string },
  context: { routerKind: string; routePath: string; routeType: string },
) {
  const err = error as Error & { digest?: string };
  console.error(
    JSON.stringify({
      level: "error",
      app: "oily",
      at: new Date().toISOString(),
      method: request.method,
      path: request.path,
      route: context.routePath,
      routeType: context.routeType,
      digest: err?.digest,
      message: err?.message,
    }),
  );
}
