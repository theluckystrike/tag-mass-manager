# Tag Mass Manager

Tag Mass Manager lets you inventory, add, rename, delete, and refactor inline `#tag` and YAML frontmatter `tags` across multiple Obsidian notes at once. Preview every planned change before touching a file, then write atomically while keeping fenced code blocks, inline code spans, URLs, wikilinks, and unrelated YAML frontmatter intact.

All tag scanning, previews, hierarchy refactoring, merge and split rules, case normalization, orphan and typo audits, and atomic undo run locally on desktop and mobile with no API key or cloud account needed for free features.

## Features

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/tag-mass-manager.gif" alt="Previewing and applying a mass tag rename inside Obsidian" width="720">

Pro costs $29 one time or $9 a month. Choose [GitHub Sponsors](https://github.com/sponsors/theluckystrike/sponsorships?tier_id=690565&metadata_source=tag-mass-manager) or the [$29 one-time offer](https://github.com/sponsors/theluckystrike/sponsorships?tier_id=690565&frequency=one-time&metadata_source=tag-mass-manager).

### Mass add, rename, or delete a tag

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/mass-action.png" alt="Mass tag action modal with folder prefix filter, action picker, and live preview list" width="720">

Choose Add, Rename, or Delete for any `#tag` across your vault or a specific folder prefix. Tag Mass Manager updates both YAML frontmatter `tags` (block lists, inline arrays, and scalar lists) and inline `#tag` occurrences in note bodies while preserving fenced code blocks, inline code spans, URL fragments, wikilink headings, and original line endings. The free tier previews and updates up to 30 matching notes per batch through atomic `vault.process` writes.

### Vault tag inventory

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/tag-inventory.png" alt="Vault tag inventory modal showing every tag, note counts, and YAML versus inline breakdown" width="720">

Scan every Markdown note in your vault to inspect all unique tags sorted by note count, with exact frontmatter versus inline counts and a live filter box. Select Rename or Delete next to any tag to open the mass action modal with that tag pre-filled.

### Nested tag hierarchy refactoring and rules (Pro)

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/tag-refactor.png" alt="Tag refactoring modal with nested hierarchy prefix move, merge, split, and case normalization rules" width="720">

Process unlimited notes across your entire vault with no 30-note cap. Move entire nested tag trees (`#project/*` to `#archive/2026/*`) without touching sibling prefixes like `#projects/*`, merge multiple synonym tags into one canonical tag with automatic deduplication, split a compound tag into multiple tags, or normalize tag casing to `lowercase`, `kebab-case`, or `snake_case`.

### Dry-run side-by-side diff preview (Pro)

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/diff-preview.png" alt="Dry-run side-by-side diff preview showing exact before and after lines before writing" width="720">

Inspect exact before and after lines side by side with line numbers for every matched note before modifying a single file. Unchanged notes and notes outside your folder prefix remain untouched.

### Orphan and typo tag audit with one-click atomic undo (Pro)

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/tag-audit.png" alt="Orphan and typo tag audit modal listing near-duplicate tag pairs and single-use orphan tags" width="720">

Spot single-use orphan tags and near-duplicate pairs caused by casing (`#Project` versus `#project`), separator drift (`#meeting-notes` versus `#meeting_notes`), or typos (`#meetng` versus `#meeting`), then launch a merge, rename, or delete in one click. Every applied Pro batch records before and after snapshots onto an in-memory undo stack (up to 20 recent batches) so "Undo last tag batch" restores unmodified notes atomically while skipping any note edited afterward.

## Install

Open Settings, then Community plugins, then Browse, and search for "Tag Mass Manager". Select Install, then Enable.

To install by hand, download `main.js`, `manifest.json`, and `styles.css` from the latest release. Place the three files in `<vault>/.obsidian/plugins/tag-mass-manager/`. Reload the list of community plugins, then enable Tag Mass Manager.

Tag Mass Manager requires Obsidian 1.13.4 or newer and works on both desktop and mobile.

## Usage

1. Run "Mass add, rename, or delete a tag" from the command palette, ribbon icon, or status bar to update a single tag across matching notes.
2. Select Preview changes to inspect every matched note and tag delta before selecting Apply batch.
3. Run "Inspect vault tag inventory" to browse all vault tags and jump directly into Rename or Delete for any tag.
4. For Pro workflows, run "Refactor, merge, split, or normalize tags" for unlimited vault-wide rules with dry-run side-by-side diffs, run "Audit orphan and typo tags" to clean up drift, or run "Undo last tag batch" to revert the last batch atomically.

## Pro

The command "What Pro adds" shows each paid feature with an interactive demo on sample data.

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/what-pro.png" alt="The What Pro adds window with interactive Try it demos" width="720">

- Update unlimited notes across your entire vault without the 30-note free cap.
- Refactor nested tag hierarchies, merge or split tags, normalize casing, and inspect dry-run side-by-side diffs.
- Audit single-use orphan tags and near-duplicate typo or case mismatches with one-click cleanup.
- Revert an entire tag batch atomically in one click while automatically skipping notes edited after the batch.

Sponsor $9 a month, or $29 once. When you have paid $29 in total, Pro stays on.

<img src="https://raw.githubusercontent.com/theluckystrike/tag-mass-manager/HEAD/docs/settings.png" alt="Settings panel with default folder prefix, add target, status bar toggle, and Pro controls" width="720">

Sponsor through the links above, then sign in from the plugin settings.

## Settings

After a minor or major update, this plugin opens one What's new tab in the background. The tab and settings card suggest other NoteMods plugins and Zovo Chat and link to notemods.com for feedback ([privacy](https://notemods.com/privacy/)). The tab sends no data. Turn the tab off in Settings.

| Setting | Default | Allowed values |
| --- | --- | --- |
| Default folder prefix | Empty | Any folder prefix, or empty for the entire vault. |
| Default add tag location | YAML frontmatter tags | YAML frontmatter tags or Inline at end of note. |
| Show status bar summary | On | On or off. |
| Require preview before writing | On | On or off. |

## FAQ

### Will mass tag edits corrupt code blocks, URLs, or wikilinks?

No. The tag parser skips fenced code blocks (backticks and tildes), inline code spans, HTML comments, URLs with `#` anchors, Markdown link destinations, and wikilink heading links such as `[[Note#Heading]]`. It also preserves your existing `LF` or `CRLF` line endings and writes each file atomically through `vault.process`.

### What happens when more than 30 notes match in the free tier?

Free mode previews and updates the first 30 matched notes and shows the exact count of remaining notes skipped by the free cap, along with a link to upgrade to Pro for unlimited vault-wide batches.

### How does one-click atomic undo protect notes I edited after a batch?

Each Pro batch saves exact before and after snapshots for every modified note. When you run "Undo last tag batch", each file is checked inside `vault.process` and restored only if its current content still matches the post-batch snapshot, skipping any note edited afterward.

### Does it work on mobile?

Yes. All tag scanning, previews, refactoring, diff rendering, audits, and undo run locally in pure JavaScript inside Obsidian with no desktop-only APIs.

## Payment, account and network

The core features are free. Pro features need a GitHub Sponsors sponsorship of theluckystrike: $9 a month or more, or $29 once. A total payment of $29 meets the payment requirement for Pro without further payment. Sign-in and the checks below still apply. Your notes stay readable and editable with or without Pro.

[One payment turns on Pro in every NoteMods plugin](https://notemods.com/pro/).

GitHub handles the payment. Sponsor at https://notemods.com/pro/go?p=tag-mass-manager&s=readme. You need no account for the free features. Pro needs the GitHub account that sponsors.

Until you select "Sign in with GitHub" in the settings, Tag Mass Manager makes no network requests. Sign in uses the GitHub device flow. Tag Mass Manager sends its public client ID and the scope `read:user` to `https://github.com/login/device/code` and shows you a code. While you enter the code at https://github.com/login/device, it asks `https://github.com/login/oauth/access_token` every few seconds to check the sign-in status. The scope permits profile reads only. GitHub needs this access to show the sponsorship tier. It grants no repository scope and no write access.

After sign in, Tag Mass Manager sends one query to `https://api.github.com/graphql`. It checks if the signed-in account sponsors theluckystrike. It asks for the tier and the total payment to theluckystrike. The plugin reuses a successful check for 7 days. Failed checks can retry after 6 hours. Select Refresh to request an earlier check. It sends no note content, file names or other vault data, and it has no telemetry.

After a successful check, Pro can work offline for up to 14 days. Sign out or a negative sponsorship answer turns Pro off. The plugin stores the GitHub token through the secret storage API of Obsidian. It does not put the token in its saved settings or its local sponsorship data. The local storage of this device keeps your GitHub login, the tier and the time of the last check. Sign out clears the token. You can also revoke the access in your GitHub settings, under Applications.

## More tools from the same developer

If you also work in Visual Studio Code, browse [vscode.zovo.one](https://vscode.zovo.one/) for 145 offline VS Code extensions that each do one job.

## Support

Plugin page: [tag-mass-manager](https://notemods.com/plugins/tag-mass-manager/).

Report a bug or ask for a feature in the issue tracker of this repository. Include your Obsidian version and a minimal sample note.

To build from source:

```
npm ci
npm run build
npm test
```

## License

MIT

## Community

Questions, bugs or plugin ideas? Talk to me and other Obsidian users in [Zovo Chat](https://t.me/+k2MM-BIc7SQ5OWM0) on Telegram. It has a topic for these plugins. You can also open an issue here.
