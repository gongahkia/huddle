# Choosing team feedback storage

Team mode needs one shared place where every reviewer's feedback lives. Huddle never hosts it: you choose a store your server already can reach. Local-only review needs none of this; see [local and team review](local-review.md).

Run the setup command from your server project. It shows this comparison, asks for your framework and store, and generates editable wiring in `huddle/`. It never connects to or changes any storage.

```sh
npx huddle init                                   # interactive; needs @huddle/host installed first
npx huddle init --framework next --storage s3     # non-interactive
npx huddle options                                # print the comparison only
```

Generated files: `storage.ts` (store, authorization callback, mutation check), `install.ts` (run once, deliberately) and a framework file (`next-route.ts`, `express.ts` or `fastify.ts`). The authorization callback fails closed until you connect it to your app session.

## Comparison

| Store | `--storage` | Needs | Serverless | Several app instances | Writes |
|---|---|---|---|---|---|
| Your existing database | `--storage postgres`, `--storage mysql`, `--storage mongodb` | Existing pool/client | Yes | Yes | Row-level, fastest |
| SQLite file | `--storage sqlite` | Persistent disk | No | No (single process) | Row-level |
| S3-compatible bucket | `--storage s3` | Bucket + access key | Yes | Yes | Rewrites one JSON object |
| GitHub branch | `--storage github` | Repo-scoped token | Yes | Yes | One commit per write |
| Any git remote | `--storage git-remote` | git binary + writable cache dir | Usually no | Yes | One commit per write |

### Your existing database (PostgreSQL, MySQL, MongoDB)

- **Pros:** no new infrastructure, credentials or backups; your existing backups already cover feedback. Safe with several app instances. Fastest option, with consistent paged snapshots.
- **Cons:** adds a dedicated `huddle` schema (PostgreSQL) or `huddle_*` tables/collections (MySQL, MongoDB) to your database. MongoDB needs a replica set or Atlas.
- **Choose it when** you want the least setup. The tables are isolated from yours, and removing them is a separate decision after a verified export.

### SQLite file

- **Pros:** keeps feedback outside your app database; no driver or service (built into Node 22.13 and later).
- **Cons:** needs a persistent local disk. Unsuitable for serverless, ephemeral containers or multiple replicas. You back up the file.
- **Choose it when** you run one long-lived server with a durable volume.

### S3-compatible bucket (AWS S3, Cloudflare R2, MinIO)

- **Pros:** no database tables, works on serverless, safe with several instances, cheap durable storage.
- **Cons:** another set of cloud credentials. The whole dataset is one JSON object, so every write re-uploads it (default cap 32 MiB, `maxDocumentBytes`). Higher latency than a database.
- **Requires** a provider that honours conditional writes (`If-Match`, `If-None-Match: *`). AWS S3 documents support for both; confirm it for other providers before use.
- **Choose it when** you don't want Huddle in your database and your host is serverless.

### GitHub branch

- **Pros:** no database tables, works on serverless, safe with several instances. Feedback is versioned JSON on a dedicated branch (`huddle-feedback`, file `.huddle/feedback.json`), readable by people and coding agents.
- **Cons:** the server holds a token with contents write access to the repository. Every write is a commit, so **feedback stays in git history permanently**, including text later edited or imported over. Slowest option; GitHub API rate limits apply. One JSON file with the same 32 MiB default cap. The repository needs at least one existing commit.
- **Choose it when** your team wants feedback to live with the code and accepts permanent history. Prefer a private repository.

### Any git remote (GitLab, Gitea, self-hosted)

- **Pros:** the git-based benefits above for any host reachable by `git fetch`/`git push`.
- **Cons:** needs the `git` binary and a writable cache directory, so most serverless hosts are excluded. Credentials live in the remote URL or git configuration. Same permanent history and size cap as the GitHub store.

## How the non-database stores work

S3, GitHub and git-remote share one engine (`DocumentBackend` in `@huddle/host`). The whole dataset is a single versioned JSON document. Each write transaction reads the current version, applies the change in memory and saves it with a compare-and-swap: S3 conditional `PUT`, a non-forced GitHub ref update, or a non-forced `git push`. If another process wrote first, the transaction reruns against the new version (bounded retries with jittered backoff). Retried request keys stay idempotent, so a lost acknowledgement does not duplicate feedback. Snapshots read one immutable version, so exports and paged reads stay consistent.

The cursor secret is supplied by host configuration (`HUDDLE_CURSOR_SECRET`, at least 32 random bytes in hex) and is never written into the bucket or repository. Opening a store never creates it; `install*` creates the document only when absent and refuses unknown formats instead of overwriting them.

`DocumentBackend.openTransport` accepts any object implementing `DocumentTransport` (`read` with version, `write` with expected version), so other object stores can reuse the engine.

Screenshot attachments never enter the JSON document. A transport can add the optional `blobs` extension; the S3 transport stores immutable `sha256/<digest>` objects beside the document (`blobPrefix`), and the GitHub/git transports commit them to a separate `<branch>-attachments` branch. Without it, attachments report as unavailable. Database stores keep attachment chunks in the `blobs` collection. See [attachments.md](attachments.md).

## Verification evidence (2026-12-20)

- All three stores pass the shared storage, export and import conformance suites used by SQLite/PostgreSQL/MySQL/MongoDB (`tests/document-stores.test.ts`).
- **git-remote** ran against a real git 2.56.1 bare repository. Local-disk latency over 50 sequential creates: write p50 51 ms, p95 55 ms; list p50 15 ms. A network remote adds a fetch per read and a push per write. Network latency is not measured.
- **S3** and **GitHub** ran against in-process simulations of their documented conditional-write semantics (`tests/fixtures/object-stores.ts`), not against AWS, R2, MinIO or GitHub. SigV4 signing matches the published AWS GET Object example. **Real-provider behaviour, latency and rate limits are unverified.**
- Concurrent writers on separate backend instances lose and duplicate nothing for all three stores (tests: six concurrent creates, including one duplicated request key).
