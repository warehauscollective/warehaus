# Local preview on the milestone tile: design

Design for the Portal milestone "Local Preview", task 01 (Local preview button states and preview panel). Drawn in [Warehaus Studio](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio) on 2026-12-20 under `docs/design/figma-protocol.md`. Nothing was moved to Archive, so `figma-id-map.md` has no new rows. The library is not published.

Peter has not approved this design yet. No build task starts until he presses Approve designs.

Build tasks copy the strings below character for character. Sample values in the frames: runner Mac `studio-mini`, port 3101, branch `milestone/local-preview`, the other milestone `Deploy fix`.

## Where it shows

The tile links row of the milestone tile (`MilestoneListCard` in `apps/portal/src/components/projects/MilestoneListCard.tsx`), where the Local preview button and its mono hint are today. Staff only, as today. Clients never see the button, the hint or the panel.

The row now holds three parts: the **Local preview button**, a **Details** icon button (InfoCircle) that opens the Local preview panel, and the **hint** in Geist Mono 11. At Stopped and Failed a **Start again** text link follows the hint.

- The button opens the link only at Live (and for the older-runner default link and a link set by hand). At every other state it is not a link.
- Details opens the panel at every state, so staff can always see the reason, edit the link or clear it.
- The panel is a `PortalModal` titled "Local preview": center modal, width 520, at 1440; bottom sheet at 390. No footer; the actions sit at the bottom of the body.

## What changed in Figma

| What | Node | Where |
|---|---|---|
| New `Molecule/LocalPreviewLink`: `State` = `dimmed`, `starting`, `live`, `stopped`, `failed`, `older-runner`, `manual` × `Size` = `1440`, `390` | set [`1523:18167`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1523-18167); variants below | Component Library / Molecules |
| `Organism/MilestoneListCard`: every staff and Peter variant now holds a `Molecule/LocalPreviewLink` instance in place of the old `Link / Local preview` frame and `Hint`. The old nodes are hidden, not deleted. Building and Ready to Ship variants use `State=live`; `preview-off`, `shipped-approved` and `shipped-not-deployed` use `State=dimmed`. At 390 the link buttons row wraps, so Figma moves to its own line. | set [`770:11999`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=770-11999) | Component Library / Organisms |
| New `Organism/LocalPreviewPanel` (the modal body): same 7 `State` values × `Size` = `1440` (472 wide), `390` (342 wide) | set [`1524:63816`](https://www.figma.com/design/TS3DcaCgrIdYf0jhvnMy3k/Warehaus-Studio?node-id=1524-63816); variants below | Portal - Projects / Local components |
| `Organism/Milestones` tiles: Ready to Ship tile `live`, Building tile `starting`, Planning tile `dimmed` (nested instance swaps) | `1164:28948` (1440), `1164:29187` (390) | Portal - Projects / Local components |
| Project page screen picks this up through the Milestones instance | 1440 Dark `1166:13111`, 390 Dark `1166:13344` (Light instances follow) | P02 · Project page, SCREEN |
| Local preview overlays, one per state | table below | P02 · Project page, OVERLAYS |
| Options awaiting Peter | table below | Portal - Projects / Exploration |
| Changelog lines | P02 `1525:66528`, Exploration `1525:66529`, library Molecules `1525:77998`, library Organisms `1525:77999` | |

### Button variants (`Molecule/LocalPreviewLink`)

| State | 1440 | 390 |
|---|---|---|
| dimmed | `1523:17985` | `1523:17997` |
| starting | `1523:18008` | `1523:18021` |
| live | `1523:18033` | `1523:18046` |
| stopped | `1523:18059` | `1523:18073` |
| failed | `1523:18086` | `1523:18101` |
| older-runner | `1523:18115` | `1523:18128` |
| manual | `1523:18141` | `1523:18154` |

### Panel variants (`Organism/LocalPreviewPanel`)

| State | 1440 | 390 |
|---|---|---|
| dimmed | `1524:63154` | `1524:63196` |
| starting | `1524:63238` | `1524:63282` |
| live | `1524:63326` | `1524:63370` |
| stopped | `1524:63414` | `1524:63463` |
| failed | `1524:63512` | `1524:63562` |
| older-runner | `1524:63612` | `1524:63667` |
| manual | `1524:63722` | `1524:63769` |

### Overlays (P02 · Project page, OVERLAYS row)

Frame names follow `Projects / Project page / Local preview <state> - <width> <mode>`. Dark frames are components; Light frames are instances on the Light mode.

| State | 1440 Dark | 1440 Light | 390 Dark | 390 Light |
|---|---|---|---|---|
| not running (dimmed) | `1524:63817` | `1524:63877` | `1524:63930` | `1524:63992` |
| starting | `1524:64047` | `1524:64109` | `1524:64164` | `1524:64228` |
| live | `1524:64285` | `1524:64347` | `1524:64402` | `1524:64466` |
| stopped | `1524:64523` | `1524:64590` | `1524:64650` | `1524:64719` |
| failed | `1524:64781` | `1524:64849` | `1524:64910` | `1524:64980` |
| older runner | `1524:65043` | `1524:65116` | `1524:65182` | `1524:65257` |
| set by hand (manual) | `1524:65325` | `1524:65390` | `1524:65448` | `1524:65515` |

## Button states

Layout and sizes are the existing link button: 1px `portal/border`, radius `radius/portal-button`, Monitor icon, Geist Mono 11 label in `portal/muted`. 1440 padding 6/10, 390 padding 8/12. Label is "Local preview" at 1440 and "Preview" at 390.

| State | When | Button | Clickable | Hint at 1440 | Hint at 390 |
|---|---|---|---|---|---|
| dimmed | Idea, Planning, Awaiting Go, Shipped, Parked | Local preview / Preview, opacity 40% | No | Building and Ready to Ship only | (none) |
| starting | Runner reported Starting | Refresh icon, "Starting…", opacity 60% | No | `<runner Mac>` · port `<port>` | (none) |
| live | Runner reported Live | `portal/approve` dot, Local preview / Preview | Opens the link | localhost:`<port>` · `<runner Mac>` | localhost:`<port>` |
| stopped | Runner reported Stopped | `portal/faint` dot, "Stopped" | No | `<reason>`, then **Start again** | **Start again** |
| failed | Runner reported Failed | Warning2 icon and "Failed" in `portal/danger` | No | `<reason>` in `portal/danger`, then **Start again** | **Start again** |
| none | Runner reported None (runner setup per project) | Monitor icon and label, dimmed | No | "No local preview for this project", then **Setup needed** (underlined, opens the panel) when the Runner setup is missing | — |
| older-runner | Building or Ready to Ship, runner without the preview protocol | `portal/approve` dot, Local preview / Preview | Opens http://localhost:3100/ | localhost:3100 · update the runner (in `portal/warning`) | update runner (in `portal/warning`) |
| manual | Staff typed a link by hand | `portal/approve` dot, Local preview / Preview | Opens the hand link | `<host:port>` · set by hand | set by hand |

The Stopped reason on the tile reads "Stopped to make room for `<milestone>`". **Start again** is Geist Mono Medium 11, `portal/accent`, underlined. It does the same thing as Start again in the panel. The Details button is 31×31 at 1440 and 35×35 at 390, same border and radius, InfoCircle icon, accessible name "Preview details".

## Panel states

Every panel has, top to bottom: a status row (dot, status label in Geist Medium 14, mono meta on the right), the fields (LINK, RUNS ON, BRANCH; mono keys in `portal/faint`), the state's own block, the Notes block, then the actions right-aligned.

### Notes block (every state)

`portal/surface-2` box, radius 12, three lines at 13/18:

1. (InfoCircle) UI changes show during Building; Convex changes show from Ready to Ship.
2. (Eye) For watching the build. Approval stays on the Vercel preview link.
3. (Warning2, `portal/warning`) Shared dev uses the production Notion token, so a preview that writes can change the real Warehaus Notion.

### Per state

| State | Status (dot) | Meta | LINK | RUNS ON | State block | Actions |
|---|---|---|---|---|---|---|
| dimmed | Not running (faint) | `<milestone status>` | — | The runner that builds this milestone | The preview starts by itself when a runner claims the first task in Building, and runs through Ready to Ship. | Set link by hand (Secondary) |
| starting | Starting… (info) | `<runner Mac>` | http://localhost:`<port>`/ (faint) | `<runner Mac>` | The runner is starting the preview from its own worktree of `<branch>`. The link opens when it is Live. | Edit link (Ghost), Open preview (Primary, disabled at 40%) |
| live | Live (approve) | since `<time>` | http://localhost:`<port>`/ | `<runner Mac>` | The link opens only on `<runner Mac>`. On another Mac, localhost points at that Mac instead. | Edit link, Open preview |
| stopped | Stopped (faint) | `<time>` | http://localhost:`<port>`/ (faint) | `<runner Mac>` | Bordered box, InfoCircle: Stopped to make room for `<milestone>`. A runner keeps at most 2 previews running. | Edit link, Start again (Primary) |
| failed | Failed (danger) | `<time>` | http://localhost:`<port>`/ (faint) | `<runner Mac>` | `portal/danger` box, Warning2: `<reason>`. Sample: npm install failed in the preview worktree. The runner log on `<runner Mac>` has the details. | Edit link, Start again |
| none | No local preview (faint) · meta "Setup recipe" or "Setup needed" | — | no LINK row; RECIPE `.warehaus/runner.json · no preview` when the recipe turns it off | `<runner Mac>` | plain box, InfoCircle: No local preview for this project. Its Setup recipe (.warehaus/runner.json) turns the preview off. Or, setup missing: No local preview for this project yet. `<reason>`. The setup Ask on `<runner Mac>` names the file and the keys to fill in. No notes block. | Set link by hand |
| older-runner | Default link (warning) | Older runner | http://localhost:3100/ | Your Mac | `portal/warning` box: Update the runner to start the preview by itself. Then: Until then, run this on your Mac, then open the link: and the command box `npm run preview:pr -- <branch>` with a Copy button (Ghost). | Edit link, Open preview |
| manual | Set by hand (approve) | Staff link | Input (accent border) holding the link | Whichever Mac serves it | Helper under the input: A link staff typed by hand. The runner never overwrites it. Clear it to go back to the runner's link. | Clear (Ghost), Cancel (Secondary), Save (Primary) |

Edit link turns the panel into the manual state with the current link in the input. Staff on another Mac see the button as live; the live panel's sentence about localhost covers them.

## Every string

Local preview · Preview · Starting… · Stopped · Failed · Building and Ready to Ship only · `<runner Mac>` · port `<port>` · localhost:`<port>` · `<runner Mac>` · Stopped to make room for `<milestone>` · Start again · localhost:3100 · update the runner · update runner · `<host:port>` · set by hand · Preview details · Local preview (modal title) · Not running · Live · Default link · Older runner · Set by hand · Staff link · since `<time>` · LINK · RUNS ON · BRANCH · — · The runner that builds this milestone · Your Mac · Whichever Mac serves it · The preview starts by itself when a runner claims the first task in Building, and runs through Ready to Ship. · The runner is starting the preview from its own worktree of `<branch>`. The link opens when it is Live. · The link opens only on `<runner Mac>`. On another Mac, localhost points at that Mac instead. · Stopped to make room for `<milestone>`. A runner keeps at most 2 previews running. · npm install failed in the preview worktree. The runner log on `<runner Mac>` has the details. · Update the runner to start the preview by itself. · Until then, run this on your Mac, then open the link: · npm run preview:pr -- `<branch>` · Copy · A link staff typed by hand. The runner never overwrites it. Clear it to go back to the runner's link. · UI changes show during Building; Convex changes show from Ready to Ship. · For watching the build. Approval stays on the Vercel preview link. · Shared dev uses the production Notion token, so a preview that writes can change the real Warehaus Notion. · Set link by hand · Edit link · Open preview · Clear · Cancel · Save

## Options awaiting Peter (Exploration)

Each option is a 1440 Dark component with a Light instance below it, in Portal - Projects / Exploration. The canonical panel draws option A of each.

### 1. How a hand-typed link sits beside the runner's link and state

| Option | Node (Dark / Light) | What it does |
|---|---|---|
| A (drawn as canonical) | `1525:65972` / `1525:66026` | Your link replaces the runner's. Tile and panel show only the hand link (Set by hand); the runner's preview state is hidden until the link is cleared. |
| B | `1525:66080` / `1525:66134` | Both links. The button opens the hand link; the panel lists YOUR LINK and RUNNER ("Live · http://localhost:3101/ on studio-mini") with Open runner link. Tile hint: localhost:3200 · set by hand · runner Live. |
| C | `1525:66188` / `1525:66243` | Runner first. While the runner is Live the button opens its link; the hand link is a FALLBACK used at Stopped, Failed or with an older runner. Still never overwritten. |

### 2. Does the copy-command panel also show at Failed

| Option | Node (Dark / Light) | What it does |
|---|---|---|
| A (drawn as canonical) | `1525:66298` / `1525:66353` | Failed shows the reason and Start again only. |
| B | `1525:66408` / `1525:66468` | Failed also shows "Or run it by hand on your Mac, then open http://localhost:3100/:" and the `npm run preview:pr -- <branch>` command with Copy. |

## Other open items (not drawn)

- Which preview stops first when a third would start (first started, or longest without a commit). The Stopped copy names the other milestone either way.
- Whether new runners show Starting… until Live while older runners get the default link at once. The states above assume yes.
- The Notion test token for shared dev is still pending; the panel names the risk.
