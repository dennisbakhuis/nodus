# Technology share

Hand the technologies on your radar to another Nodus instance, without anything internal. The export writes a JSON file; the import on the other side turns it into technologies on that radar. Both exist in the web app and as API endpoints.

This is not the backup. A backup holds the whole database (users, people, projects, notes) and replaces everything on restore. A share holds only the fields listed below, and importing one adds technologies without changing what is already there.

## What a share contains

Name, slug and summary of each technology always travel. Everything else is a content group the exporter switches on or off.

| Group | Fields | Default |
|---|---|---|
| `description` | description, last updated date | on |
| `links` | publication links (http and https only) | on |
| `aliases` | the technology's own aliases | on |
| `placement` | ring and segment | on |
| `maturity` | TRL, time to mainstream | on |
| `images` | hero image | on |
| `scores` | strategic relevance, impact potential, implementation feasibility, collaboration potential | off |
| `key_players` | key players | off |

The four scores and the key players are off by default because they describe the exporting organisation's own position. A group that your [data visibility](auth.md) settings hide from public readers is also off by default, and a group your own role cannot see cannot be exported by you.

Never in a share, whatever is ticked:

- people, users, projects, decisions
- assessment notes, recommended next steps, current challenges, the tax-credit flag
- peer references and the names peers use for a technology
- movement history, technology groups and relations
- technologies flagged **not for external publication**
- technologies that are not on the radar (Backlog, Adopted, Archive)

The file format has no field for any of these, so they cannot be added by a request parameter.

Free text is copied as written. Read summaries and descriptions before sharing them.

## In the web app

**Export** (Writer or Admin). Open the Export menu in the radar or list view and choose **Technology share (JSON)…**. The dialog covers the rows in the current filter, or the rows ticked in the list view. It shows how many will be shared, which are left out and why, the content groups, the organisation named as the source (optional), and the estimated file size.

**Import** (Admin). Go to **Manage → Import technologies**:

1. Upload the file.
2. Choose which content groups to take, whether new technologies go on the radar or all into the Backlog, and what to do with each segment in the file: use the matching local segment, use another one, create it, or send its technologies to the Backlog.
3. Review the table. Each technology is **new**, **already here** (recognised by name, alias or slug, and never changed) or **twice in file**. Untick what you do not want, then import.

A new technology whose segment does not exist locally goes to the Backlog unless you map or create the segment. A failed technology does not stop the others. Importing the same file again only adds what is still missing. Technologies placed on the radar only show once a cycle exists.

## API

All endpoints take an API key as bearer token (Manage → API).

### Export

```
POST /api/manage/export/technologies            Writer or Admin
POST /api/manage/export/technologies?dry_run=true
```

Body, every field optional:

```json
{
  "slugs": ["graph-databases", "edge-ai"],
  "include": ["description", "links", "placement", "maturity", "images"],
  "source": { "name": "Example Org", "url": "https://example.org" }
}
```

- `slugs`: topic slugs to share. Omitted: the whole radar.
- `include`: content groups. Omitted: the defaults above. `[]`: name, slug and summary only.
- `source`: who the file says it is from. Omitted: the organisation name and URL from Settings. Both may be empty.

With `dry_run=true` the response is a preview instead of the file: `requested`, `included`, `excluded` (each with reason `private`, `not_on_radar` or `not_found`), the effective `content`, `internal_groups`, `unavailable_groups` and `estimated_bytes`.

```sh
curl -s -X POST https://radar.example.com/api/manage/export/technologies \
  -H "Authorization: Bearer $NODUS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"include": ["description", "links", "placement", "maturity", "images"]}' \
  -o technology-share.json
```

### Import

```
POST /api/manage/import/technologies            Admin
POST /api/manage/import/technologies?dry_run=true
```

Body:

```json
{
  "share": { "format": "nodus-technology-share", "version": "1.0", "...": "..." },
  "options": {
    "slugs": null,
    "placement": "as_shared",
    "take": ["description", "links", "placement", "maturity", "images"],
    "segments": {
      "energy": { "action": "create" },
      "data": { "action": "map", "to": "data-ai" },
      "misc": { "action": "backlog" }
    }
  }
}
```

- `slugs`: technologies to import, by the slug in the file. `null`: all new ones.
- `placement`: `as_shared` (default) or `backlog`.
- `take`: content groups to accept. `null`: everything in the file.
- `segments`: per segment slug in the file. Without an entry, a segment that matches an active local one by slug or name is used, and any other sends its technologies to the Backlog.

Dry run and real run return the same report: a row per technology (`status`, `match`, `outcome`, `ring`, `local_segment`, `reason`, `image`, and after a real run `result`), a row per file segment, totals and `warnings`.

```sh
jq '{share: ., options: {placement: "as_shared"}}' technology-share.json \
  | curl -s -X POST "https://other.example.org/api/manage/import/technologies?dry_run=true" \
      -H "Authorization: Bearer $OTHER_API_KEY" \
      -H "Content-Type: application/json" \
      --data-binary @-
```

### Peer references

The older peer-reference share (how you classify a topic, attached to topics the other instance already has) can also be exported by API:

```
POST /api/manage/export/peer-references         Reader, Writer or Admin
```

Body: `{"source": {"party_name": "...", "source_name": "...", "source_url": "..."}, "slugs": [...]}`. The result is accepted by `POST /api/manage/import/peer-references`.

## File format

`format` is `nodus-technology-share`, `version` is `1.0`. An instance reads any `1.x` file and ignores fields it does not know; other major versions are rejected. `content` lists the groups the file carries. A field of a group that was not shared is `null`, which is different from shared but empty.

Limits enforced on import:

| Item | Limit |
|---|---|
| technologies per file | 2000 |
| name, alias | 200 characters |
| summary | 120 characters |
| description | 50 000 characters |
| aliases per technology | 50 |
| links per technology | 50, each up to 2000 characters, http or https |
| image | JPEG, PNG, WebP or AVIF, up to 10 MB |

Images are embedded as base64. The bundled nginx accepts request bodies up to 50 MB, so a very large radar may need to be shared in parts or without images.

The slug in the file only identifies a row. The importing instance derives its own slug from the name.
