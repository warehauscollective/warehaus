/**
 * The Portal's app download links, and what each one answers.
 *
 * A button never holds a file URL. It goes to the Portal link, which checks for
 * a staff sign-in and redirects to the newest recorded release on every press.
 */

/** Staff only: always the newest Mac app. Served by `app/api/apps/mac/route.ts`. */
export const MAC_APP_DOWNLOAD_PATH = '/api/apps/mac';

/** What the route learned from the session and `api.runnerApp.latestDownload`. */
export type AppDownloadLookup =
  | { state: 'signed-out' }
  | { state: 'not-staff' }
  | { state: 'unavailable' }
  | { state: 'staff'; release: { url: string } | null };

export type AppDownloadAnswer = {
  status: 302 | 404 | 503;
  headers: Record<string, string>;
  body: string | null;
};

/**
 * Reads a refusal from `adminQuery`. Only a ConvexError's `data` crosses the
 * wire, and for a PortalAuthError that is its message. Every refusal other than
 * a missing sign-in (a client, no contact, access turned off) is not staff.
 */
export function appDownloadRefusal(data: unknown): AppDownloadLookup {
  return { state: data === 'Not authenticated' ? 'signed-out' : 'not-staff' };
}

/** Never cached: a stored redirect would keep serving an old release. */
export function appDownloadAnswer(lookup: AppDownloadLookup, path: string): AppDownloadAnswer {
  const redirect = (location: string): AppDownloadAnswer => ({
    status: 302,
    headers: { 'Cache-Control': 'no-store', Location: location },
    body: null,
  });
  const plain = (status: 404 | 503, body: string): AppDownloadAnswer => ({
    status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
    body,
  });

  switch (lookup.state) {
    case 'signed-out':
      return redirect(`/login?next=${encodeURIComponent(path)}`);
    case 'not-staff':
      // No hint that a download exists.
      return plain(404, 'Not found');
    case 'unavailable':
      return plain(503, 'The download is not available right now. Try again in a minute.');
    case 'staff':
      return lookup.release ? redirect(lookup.release.url) : plain(404, 'No release yet');
  }
}
