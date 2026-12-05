'use client';

import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { parseRichText, type RichTextNode } from '@convex/_lib/richText';
import { Icon } from '@/components/ui/Icon';
import { normalizeLinkInput, richTextExtensions } from './richTextExtensions';

/**
 * Staff rich-text editor for Portal resource content (Figma: Organism/Resource
 * editor, Molecule/Editor toolbar). Emits Tiptap JSON as a string; the server
 * sanitizes it against the same allowlist (`convex/_lib/richText.ts`) before
 * it is stored. Clients never get this component: they read content through
 * `RichTextContent`.
 *
 * `value` seeds the editor once. To load a different resource, change `key`.
 */
export function RichTextEditor({
  value,
  onChange,
  label = 'Content',
  placeholder = 'Write what this resource is for',
  disabled = false,
  testId = 'rich-text-editor',
}: {
  value: string | null | undefined;
  onChange: (json: string) => void;
  /** Accessible name of the editing surface. */
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  testId?: string;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: richTextExtensions(),
    content: (parseRichText(value) as RichTextNode | null) ?? undefined,
    editable: !disabled,
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'portal-rich-text',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': label,
        'data-testid': `${testId}-surface`,
      },
    },
    onUpdate: ({ editor: current }) => {
      onChangeRef.current(JSON.stringify(current.getJSON()));
    },
  });

  const isEmpty = useEditorState({ editor, selector: ({ editor: current }) => current?.isEmpty ?? true });

  return (
    <div data-testid={testId} style={FRAME_STYLE} aria-disabled={disabled || undefined}>
      {editor ? <EditorToolbar editor={editor} disabled={disabled} /> : <div style={{ ...TOOLBAR_STYLE, height: 46 }} />}
      <div style={{ position: 'relative', padding: '12px 16px 16px' }}>
        {isEmpty ? (
          <span aria-hidden="true" style={PLACEHOLDER_STYLE}>
            {placeholder}
          </span>
        ) : null}
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

type BlockType = 'paragraph' | 'h2' | 'h3' | 'codeBlock';

function EditorToolbar({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      block: (current.isActive('heading', { level: 2 })
        ? 'h2'
        : current.isActive('heading', { level: 3 })
          ? 'h3'
          : current.isActive('codeBlock')
            ? 'codeBlock'
            : 'paragraph') as BlockType,
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      strike: current.isActive('strike'),
      bulletList: current.isActive('bulletList'),
      orderedList: current.isActive('orderedList'),
      blockquote: current.isActive('blockquote'),
      link: current.isActive('link'),
      href: (current.getAttributes('link').href as string | undefined) ?? '',
    }),
  });
  const [linkOpen, setLinkOpen] = useState(false);

  const chain = () => editor.chain().focus();
  const setBlock = (block: BlockType) => {
    if (block === 'h2') chain().setHeading({ level: 2 }).run();
    else if (block === 'h3') chain().setHeading({ level: 3 }).run();
    else if (block === 'codeBlock') chain().setCodeBlock().run();
    else chain().setParagraph().run();
  };

  return (
    <div>
      <div role="toolbar" aria-label="Formatting" style={TOOLBAR_STYLE}>
        <label style={{ position: 'relative', display: 'inline-flex' }}>
          <span style={VISUALLY_HIDDEN}>Block type</span>
          <select
            value={state.block}
            disabled={disabled}
            onChange={(event) => setBlock(event.target.value as BlockType)}
            data-testid="rich-text-block-type"
            style={SELECT_STYLE}
          >
            <option value="paragraph">Text</option>
            <option value="h2">Heading 2</option>
            <option value="h3">Heading 3</option>
            <option value="codeBlock">Code</option>
          </select>
          <span aria-hidden="true" style={{ position: 'absolute', right: 10, top: 7, fontSize: 9, pointerEvents: 'none' }}>
            ▾
          </span>
        </label>
        <Divider />
        <Tool label="Heading 2" active={state.block === 'h2'} disabled={disabled} onPress={() => chain().toggleHeading({ level: 2 }).run()}>
          H2
        </Tool>
        <Tool label="Heading 3" active={state.block === 'h3'} disabled={disabled} onPress={() => chain().toggleHeading({ level: 3 }).run()}>
          H3
        </Tool>
        <Divider />
        <Tool label="Bold" active={state.bold} disabled={disabled} onPress={() => chain().toggleBold().run()}>
          <strong>B</strong>
        </Tool>
        <Tool label="Italic" active={state.italic} disabled={disabled} onPress={() => chain().toggleItalic().run()}>
          <em>I</em>
        </Tool>
        <Tool label="Strikethrough" active={state.strike} disabled={disabled} onPress={() => chain().toggleStrike().run()}>
          <s>S</s>
        </Tool>
        <Divider />
        <Tool label="Bullet list" active={state.bulletList} disabled={disabled} onPress={() => chain().toggleBulletList().run()}>
          • List
        </Tool>
        <Tool label="Numbered list" active={state.orderedList} disabled={disabled} onPress={() => chain().toggleOrderedList().run()}>
          1. List
        </Tool>
        <Tool label="Quote" active={state.blockquote} disabled={disabled} onPress={() => chain().toggleBlockquote().run()}>
          ❝
        </Tool>
        <Divider />
        <Tool label="Link" active={state.link || linkOpen} disabled={disabled} onPress={() => setLinkOpen((open) => !open)}>
          <Icon name="Link" size="md" />
        </Tool>
      </div>
      {linkOpen && !disabled ? (
        <LinkForm
          initial={state.href}
          hasLink={state.link}
          onApply={(href) => {
            chain().extendMarkRange('link').setLink({ href }).run();
            setLinkOpen(false);
          }}
          onRemove={() => {
            chain().extendMarkRange('link').unsetLink().run();
            setLinkOpen(false);
          }}
          onCancel={() => {
            setLinkOpen(false);
            editor.commands.focus();
          }}
        />
      ) : null}
    </div>
  );
}

function LinkForm({
  initial,
  hasLink,
  onApply,
  onRemove,
  onCancel,
}: {
  initial: string;
  hasLink: boolean;
  onApply: (href: string) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const apply = () => {
    const href = normalizeLinkInput(draft);
    if (!href) {
      setError('Use a web address (https://…) or an email address');
      return;
    }
    onApply(href);
  };
  return (
    <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          autoFocus
          type="text"
          inputMode="url"
          aria-label="Link address"
          placeholder="https://"
          value={draft}
          data-testid="rich-text-link-input"
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              apply();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onCancel();
            }
          }}
          aria-invalid={error ? true : undefined}
          style={INPUT_STYLE}
        />
        <button type="button" onClick={apply} style={SMALL_BUTTON_STYLE}>
          Apply
        </button>
        {hasLink ? (
          <button type="button" onClick={onRemove} style={SMALL_BUTTON_STYLE}>
            Remove
          </button>
        ) : null}
      </div>
      {error ? (
        <span role="alert" style={{ fontSize: 13, color: 'var(--danger)' }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

function Tool({
  label,
  active,
  disabled,
  onPress,
  children,
}: {
  label: string;
  active: boolean;
  disabled: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the selection in the editor while pressing a tool.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      style={{
        ...TOOL_STYLE,
        background: active ? 'var(--surface-2)' : 'transparent',
        color: active ? 'var(--fg)' : 'var(--muted)',
        cursor: disabled ? 'not-allowed' : 'pointer',
      }}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span aria-hidden="true" style={{ width: 1, height: 20, background: 'var(--border)', margin: '0 1px', flex: 'none' }} />;
}

const FRAME_STYLE: CSSProperties = {
  border: '1px solid var(--border)',
  borderRadius: 12,
  background: 'var(--surface)',
  overflow: 'hidden',
};

const TOOLBAR_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 2,
  margin: 6,
  padding: 7,
  borderRadius: 9,
  background: 'var(--bg-2, var(--surface-2))',
  border: '1px solid var(--border)',
};

const TOOL_STYLE: CSSProperties = {
  minHeight: 32,
  minWidth: 24,
  padding: '0 10px',
  border: 'none',
  borderRadius: 7,
  fontSize: 14,
  fontWeight: 500,
  lineHeight: '21px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
};

const SELECT_STYLE: CSSProperties = {
  ...TOOL_STYLE,
  appearance: 'none',
  paddingRight: 22,
  background: 'transparent',
  color: 'var(--muted)',
  cursor: 'pointer',
};

const PLACEHOLDER_STYLE: CSSProperties = {
  position: 'absolute',
  top: 12,
  left: 16,
  right: 16,
  color: 'var(--muted)',
  fontSize: 15,
  lineHeight: 1.45,
  pointerEvents: 'none',
};

const INPUT_STYLE: CSSProperties = {
  flex: '1 1 220px',
  minWidth: 0,
  fontSize: 14,
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--fg)',
};

const SMALL_BUTTON_STYLE: CSSProperties = {
  fontSize: 14,
  fontWeight: 500,
  padding: '8px 12px',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'transparent',
  color: 'var(--fg)',
  cursor: 'pointer',
};

const VISUALLY_HIDDEN: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
};
