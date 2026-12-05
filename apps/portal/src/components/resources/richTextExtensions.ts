import StarterKit from '@tiptap/starter-kit';
import { RICH_TEXT_HEADING_LEVELS, safeLinkHref } from '@convex/_lib/richText';

/**
 * Tiptap extensions for Portal rich text. The schema they build must match the
 * allowlist in `convex/_lib/richText.ts` node for node and mark for mark;
 * `richText.test.ts` checks it. Pasted HTML is parsed through this schema, so
 * anything outside it never reaches the document.
 */
export function richTextExtensions() {
  return [
    StarterKit.configure({
      heading: { levels: [...RICH_TEXT_HEADING_LEVELS] },
      underline: false,
      horizontalRule: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: 'https',
        protocols: ['mailto'],
        isAllowedUri: (url) => safeLinkHref(url) !== null,
        shouldAutoLink: (url) => safeLinkHref(normalizeLinkInput(url) ?? '') !== null,
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
    }),
  ];
}

/**
 * Turn what staff type in the link box into a safe href: bare domains get
 * https://, an email address gets mailto:. Returns null for anything the
 * allowlist refuses (javascript:, data:, relative paths).
 */
export function normalizeLinkInput(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  // A scheme (javascript:, https:) but not host:port (example.com:8080).
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) return safeLinkHref(value);
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value)) return safeLinkHref(`mailto:${value}`);
  if (/^[^\s/]+\.[^\s/]+/.test(value)) return safeLinkHref(`https://${value}`);
  return null;
}
