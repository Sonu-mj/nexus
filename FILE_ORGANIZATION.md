# NEXUS Intelligent File Organization and Lifecycle

Project-first workspaces (`projects/<project>/<category>/...`) plus
`shared/resources/` for reusable assets. Classification by extension,
purpose keywords, content, task and importance; naming
`project__purpose_YYYY-MM-DD_vN.ext`.

Central D1 index (`file_index`): metadata, logical path, actual location,
project, tags, SHA-256 hash, version, retention, storage class, task ID.
Small text content (<=100k chars) stored for preview/search; large/binary
metadata-only until authorized Drive. Unified virtual filesystem lists only
NEXUS-managed authorized locations (GitHub source, D1, Drive after OAuth);
existing personal Drive files are never exposed.

Search: filename/content/project/date/type/category/tag + keyword-semantic
synonyms. Versions: identical hash = no copy; changed content preserves the
previous version in `file_versions`; source code belongs in GitHub.
Auto-organization: classify on entry, hash dedupe, organize-plan moves,
archive suggestions for finished projects (suggestion only).
Storage: normal <=30% of verified authorized capacity (see
STORAGE_INTELLIGENCE.md). Security: secrets/OTPs/passwords refused;
delete and cross-account transfer require approval; approved delete is a
soft tombstone. Every project has a persistent overview (objective,
progress, important files, next steps) via `file_projects`.

API: GET /api/files/status|tree|recent|search|projects|projects/:id/overview|organize-plan
POST /api/files/projects|organize|archive-suggest|demo
GET /api/files/entries/:id|preview|versions
POST /api/files/entries/:id/version|move|archive|transfer
DELETE /api/files/entries/:id (approval)
