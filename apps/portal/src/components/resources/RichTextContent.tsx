import { Fragment, type ReactNode } from 'react';
import { parseRichText, safeLinkHref, type RichTextMark, type RichTextNode } from '@convex/_lib/richText';

/**
 * Read-only rich text, for clients and for staff viewing a resource. Walks the
 * stored JSON and draws only the allowlisted nodes and marks as React
 * elements: no HTML string, no `dangerouslySetInnerHTML`. The JSON is cleaned
 * again here, so a row written before the sanitizer, or by hand, still
 * renders only what the allowlist permits. Styles live under
 * `.portal-rich-text` in `global.css`, shared with the editor.
 */
export function RichTextContent({
  value,
  empty = null,
  testId = 'rich-text-content',
}: {
  /** Serialized Tiptap JSON, as stored on the resource. */
  value: string | null | undefined;
  /** What to show when there is no content. */
  empty?: ReactNode;
  testId?: string;
}) {
  const doc = parseRichText(value);
  if (!doc?.content?.length) return <>{empty}</>;
  return (
    <div className="portal-rich-text" data-testid={testId}>
      {renderChildren(doc.content)}
    </div>
  );
}

function renderChildren(nodes: RichTextNode[] | undefined): ReactNode {
  if (!nodes) return null;
  return nodes.map((node, index) => <Fragment key={index}>{renderNode(node)}</Fragment>);
}

function renderNode(node: RichTextNode): ReactNode {
  switch (node.type) {
    case 'text':
      return renderText(node.text ?? '', node.marks);
    case 'paragraph':
      return <p>{renderChildren(node.content)}</p>;
    case 'heading':
      return node.attrs?.level === 3 ? <h3>{renderChildren(node.content)}</h3> : <h2>{renderChildren(node.content)}</h2>;
    case 'bulletList':
      return <ul>{renderChildren(node.content)}</ul>;
    case 'orderedList':
      return <ol start={typeof node.attrs?.start === 'number' ? node.attrs.start : 1}>{renderChildren(node.content)}</ol>;
    case 'listItem':
      return <li>{renderChildren(node.content)}</li>;
    case 'blockquote':
      return <blockquote>{renderChildren(node.content)}</blockquote>;
    case 'codeBlock':
      return (
        <pre>
          <code>{(node.content ?? []).map((child) => child.text ?? '').join('')}</code>
        </pre>
      );
    case 'hardBreak':
      return <br />;
    default:
      return null;
  }
}

function renderText(text: string, marks: RichTextMark[] | undefined): ReactNode {
  let out: ReactNode = text;
  if (!marks) return out;
  // Inner marks first so a link wraps its bold text, as ProseMirror draws it.
  for (const mark of [...marks].sort((a, b) => markRank(a) - markRank(b))) {
    switch (mark.type) {
      case 'bold':
        out = <strong>{out}</strong>;
        break;
      case 'italic':
        out = <em>{out}</em>;
        break;
      case 'strike':
        out = <s>{out}</s>;
        break;
      case 'code':
        out = <code>{out}</code>;
        break;
      case 'link': {
        const href = safeLinkHref(mark.attrs?.href);
        if (href) {
          out = (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {out}
            </a>
          );
        }
        break;
      }
    }
  }
  return out;
}

function markRank(mark: RichTextMark): number {
  return mark.type === 'link' ? 1 : 0;
}
