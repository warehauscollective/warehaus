# New resource form, lighter with files: design

Design for the Portal milestone "Better Resources Flow", task 01. Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-12-08 under `docs/design/figma-protocol.md`. The existing form was iterated in place. Nothing was moved, archived or made a component, so `figma-id-map.md` has no new rows. The library is not published.

Peter has not approved this design yet. No build task starts until he presses Approve designs.

Build tasks copy the strings below character for character.

## What it changes

The New resource form (`NewResourceForm` in `apps/portal/src/components/resources/NewResourceForm.tsx`) opens from Add resource on the Resources page and from Attach resources in the milestone form. It stays staff only. Today it needs a Title and a URL. After this milestone:

- One of a URL or at least one file is needed. Nothing else is required.
- Title is optional. When it is blank, the title is the first file's name, else the URL's host.
- Files can be dropped on the form or picked with Browse. Any file type, 25 MB per file, several files per resource, and at most 50 files and links per resource (the existing attachment limits). Files go to Convex storage through the existing upload intent (`portalResources.generateUploadUrl` / `addFile`), not Vercel Blob. Nothing about files goes to Notion.

## What changed in Figma

| What | Node | Where |
|---|---|---|
| `Molecule/DropZone` (new set, 7 variants) | [`1477:54824`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1477-54824) | Component Library / Molecules |
| `Organism/NewResourceForm`: all 10 variants edited in place (Title and URL lose the `*`, hint lines, new Files field, new validation copy, bottom sheets hug their content) | [`1468:41120`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1468-41120) | Portal - Projects / Local components |
| `Organism/AttachResourcesModal` moved down 421 to clear the taller set; Projects Exploration section moved down 421 | `1469:40984`, `1155:44932` | Portal - Projects |
| Add resource overlay (canonical screen), refit to the taller form | 1440 Dark `1409:16407`, 390 Dark `1409:16585`, Light instances `1409:16408`, `1409:16586` | Resources / R01 · Resources list, OVERLAYS |
| New resource overlay from the milestone, refit | 1440 Dark `1469:41209`, 390 Dark `1469:41321`, Light instances `1469:41265`, `1469:41375` | Projects / P02 · Project page, OVERLAYS |
| `Molecule/Row/Attachment` `Kind=file, State=error` is unchanged; inside DropZone `State=error-too-large` the instance hides Retry | `1477:54779` | Component Library / Molecules |
| Changelog lines | R01 `1478:50292`, P02 `1478:50293`, Molecules `1478:61083` | R01 Changelog `1198:8475`, P02 Changelog `1164:30808` (fixed 100 high and clipped, as before; the line is last), Molecules Changelog `1245:8208` |

The approval links: the component sets `1477:54824` and `1468:41120`, and the canonical screen `1409:16407` (R01, 1440 Dark). The Light frames are instances of the Dark components in Light mode.

### Form variants

`Sheet` = `center` (640) | `bottom` (390). `Source` = `milestone` | `resources`. `State` keeps the code values.

| Variant | Node | Drop zone shown |
|---|---|---|
| center, filled, milestone | `1468:40548` | `image` |
| center, filled, resources | `1468:40688` | `image` |
| center, validation-error, milestone | `1468:40814` | `empty`, danger border |
| center, saving, milestone | `1468:40858` | `uploading` |
| center, server-error, milestone | `1468:40923` | `file` |
| bottom, filled, milestone | `1468:40619` | `image` |
| bottom, filled, resources | `1468:40752` | `image` |
| bottom, validation-error, milestone | `1468:40971` | `empty`, danger border |
| bottom, saving, milestone | `1468:41014` | `uploading` |
| bottom, server-error, milestone | `1468:41073` | `file` |

### Drop zone variants

| `State` | Node | What it shows |
|---|---|---|
| `empty` | `1477:54647` | Dashed zone only |
| `drag-over` | `1477:54656` | Solid `portal/fg` border, `portal/surface-2` fill, title "Drop to upload" |
| `uploading` | `1477:54665` | Zone, then a file row with progress bar, percent and Cancel upload |
| `image` | `1477:54699` | Zone, then an image row whose 36 px tile is the image thumbnail (cover, radius 10) |
| `file` | `1477:54739` | Zone, then a file row: type icon, name, "<TYPE> · <size>", Remove |
| `error-too-large` | `1477:54779` | Zone, then the file row in error (danger border, Warning2 icon), no Retry, Remove only |
| `error-too-many` | `1477:54814` | Zone at 55% opacity (Browse disabled, drops refused), danger line below |

Rows are `Molecule/Row/Attachment` (`1408:11111`) with Drag handle, Move up and Move down hidden: the new form does not reorder. Several files make several rows, in the order added, gap 8.

## Fields and order

| Field | Label | Required | Below the input |
|---|---|---|---|
| Title | Title | No | Hint |
| URL | URL | One of URL or a file | Hint, or the field error |
| Files | Files | One of URL or a file | Drop zone, file rows, then the form error |
| Description | Description (optional) | No | (unchanged) |
| Project | Project * (picker, Source=resources) or Project (read-only, Source=milestone) | Yes, as today | (unchanged) |
| Visible to client | Visible to client | Switch, off by default | (unchanged) |

## Layout

- Field: label (Geist Mono 12, `portal/muted`), input, then hint, gap 6. Fields gap 16, padding 8 / 24 / 16, as today.
- Hint: Geist Mono 12 / 18, `portal/muted`, wraps.
- Drop zone: 1px dashed `portal/border-2` (6 / 4), radius 18, padding 20, gap 16, items centred. Cloud icon 16 `portal/muted`. Title Geist Medium 14 / 20 `portal/fg`, with "Browse" underlined and clickable (opens the file picker, `multiple`). Caption Geist Mono 12 / 18 `portal/muted`. The whole zone is the drop target. Zone and rows stack with gap 8.
- Validation error: URL input and drop zone get a `portal/danger` border; the error line is Geist 12 / 18 `portal/danger`, below the drop zone and its rows, `role="alert"`.
- Desktop modal grows to fit (about 824 at 1440 with one row). The phone sheet hugs its content and scrolls inside the sheet when taller than the screen; Create resource stays in the footer.

## Copy

| Element | String |
|---|---|
| Title label | Title |
| Title hint | Optional. Leave it blank to use the first file name or the link’s site. |
| URL label | URL |
| URL hint | Add a link, a file or both. One of them is enough. |
| Files label | Files |
| Drop zone title | Drop files or images here, or Browse |
| Drop zone title, dragging | Drop to upload |
| Drop zone caption | Any file type · up to 25 MB each |
| Uploading row meta | Uploading · `<done>` of `<total>` MB, with `<n>%` on the right |
| File row meta | `<TYPE>` · `<size>` (as `attachmentMeta` today, for example "PDF · 2.4 MB") |
| Error, nothing to save | Add a link or a file |
| Error, URL typed but not valid (shown under URL in place of its hint) | Add a valid URL |
| Error, file too large (row meta) | Files must be 25 MB or smaller |
| Error, empty file (row meta) | This file is empty |
| Error, too many | A resource can hold up to 50 files and links |

The limit strings come from `attachmentFileError()` and `attachmentLimitMessage()` in `apps/portal/src/lib/data/resourceAttachments.ts`, so the numbers follow `PORTAL_RESOURCE_FILE_MAX_BYTES` and `PORTAL_RESOURCE_ATTACHMENT_MAX`.

## Rules

- Valid when the URL is a valid link, or at least one file is attached that is not in error. A typed but invalid URL is an error even when a file is attached.
- Title fallback: trimmed Title, else the first file's name (as uploaded, with its extension), else the URL's host without `www.`.
- Limits: 25 MB per file, an empty file is refused, at most 50 files and links per resource. A file over the cap shows its row in error and is not uploaded; Remove clears it. When the limit is reached the zone turns `error-too-many` and further files are refused.
- Saving: Create resource shows "Creating…" and the rows show upload progress. The form stays open until every upload is done. A failed upload shows its row in error with Retry and keeps the entries.
- Staff only, as today. Clients never see the form.

## Sample values in the frames

Title "Launch checklist", URL `https://www.notion.so/warehaus/launch-checklist`, image "Moodboard.png" (PNG · 1.8 MB), file "Homepage wireframes v3.pdf" (PDF · 2.4 MB), upload "Brand photography.zip" (11.2 of 18 MB, 62%), too large "Shoot raw footage.mov".
