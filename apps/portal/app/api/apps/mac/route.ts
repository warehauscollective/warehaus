import { fetchQuery } from 'convex/nextjs';
import { ConvexError } from 'convex/values';
import { api } from '@convex/_generated/api';
import { getToken } from '@/lib/auth-server';
import { MAC_APP_DOWNLOAD_PATH, appDownloadAnswer, appDownloadRefusal, type AppDownloadLookup } from '@/lib/data/appDownloads';

export const dynamic = 'force-dynamic';

async function lookup(): Promise<AppDownloadLookup> {
  try {
    const token = await getToken();
    if (!token) return { state: 'signed-out' };
    return { state: 'staff', release: await fetchQuery(api.runnerApp.latestDownload, {}, { token }) };
  } catch (error) {
    if (error instanceof ConvexError) return appDownloadRefusal(error.data);
    // A fixed line: the error itself could carry the token or the file URL.
    console.error('Mac app download: could not read the latest release');
    return { state: 'unavailable' };
  }
}

/** The newest Mac app, for staff. Convex decides who and which; this only redirects. */
export async function GET() {
  const { status, headers, body } = appDownloadAnswer(await lookup(), MAC_APP_DOWNLOAD_PATH);
  return new Response(body, { status, headers });
}
