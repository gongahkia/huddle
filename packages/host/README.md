# Huddle host storage references

This private server-side package implements the host-backed design. It does not deploy a Huddle service or create Huddle accounts. Your application supplies its access policy, stable reviewer identities, CSRF protection and API execution. Both open review without interactive login and existing authenticated review use the same callback; no Huddle accounts are required. It is separate from the browser package and must never be imported into client code.

Current implementation: SQLite, PostgreSQL, MySQL and MongoDB core collaboration storage, plus S3-compatible bucket, GitHub branch and git-remote document stores (`@huddle/host/s3`, `@huddle/host/git`). After installing this package, run `npx huddle init` to compare the options and generate server wiring; see [choosing team feedback storage](./dist/docs/storage-options.md). The S3 and GitHub stores are verified against protocol simulations only. Core HTTP bridges pass all twelve Next.js/Express/Fastify/database wiring combinations using real private archives, including restart persistence and uninstall/data retention. Positive transfers and sixteen ordered database portability pairs now pass; full browser/resource and Pronto hosted acceptance remain pending. See [host transfers](./dist/docs/host-transfers.md) for deliberate execute/resume, bounds and cleanup. See [the HTTP integration foundation](./dist/docs/host-http.md) for the verified subset. Consult the repository implementation plan and progress record before deployment.

Build the repository and pack this package with `pnpm --dir packages/host pack --pack-destination ../../output/packages`. It requires Node 22.13 or later and includes compiled JavaScript and bundled declarations. Nothing is published to a registry.

```ts
import {ReviewStore} from '@huddle/host';
import {installSqlite,SqliteBackend} from '@huddle/host/sqlite';

// Run this deliberately during installation against your verified destination.
installSqlite('/your/durable/data/feedback.sqlite');

// Reuse one backend per process; opening it does not install or upgrade schema.
const backend = new SqliteBackend('/your/durable/data/feedback.sqlite');
const store = new ReviewStore(backend, async (scope, signal) => {
  // Implement this with the host session and internal-team workspace policy.
  // Denial must throw CollaborationError('unauthenticated'|'forbidden', safeMessage).
  // Never derive authorization from arbitrary request headers or supplied author fields.
  return yourHostAuthorization(scope, signal);
});
```

`ReviewStore` exposes session, scoped list/detail, create/reply/update, change polling and optional directory operations. Every operation accepts an abort signal. The host must apply its own request deadline and invoke authorization for each request. Host identities are opaque ID/name pairs; email addresses and Huddle roles are not required. Optional directory capabilities require a host-approved lookup/list provider; unknown members and unsupported fields fail validation.

SQLite installation uses additive schema version 2 in dedicated `huddle_*` tables. Version 2 adds flow, attachment, blob and reaction collections ([ADR 0003](./dist/docs/decisions/0003-review-contract-v3.md)); rerunning installation upgrades a version 1 store in place, and opening a version 1 store fails until you do. Repeating installation preserves metadata and data. Unknown versions fail rather than guessing an upgrade. Legacy standalone Huddle tables are a different schema; this setup does not migrate them. Future upgrades must be invoked deliberately, after a consistent backup and against an explicitly selected database. Mounting the browser cannot run installation.

Create and protect the parent directory through the host's deployment setup. Newly created database files use mode 0600; existing file permissions are left under host control. Secure backups and exported feedback as private data too.

WAL mode, one writer connection and short immediate transactions protect atomic feedback/audit/change/idempotency writes. Independent read-only connections pin snapshots while writes continue. Busy handling is bounded to one second; lock exhaustion becomes a sanitized unavailable error. Use one backend object per file per process; this is a single-instance local-file deployment. Ephemeral filesystems, network mounts and multiple application replicas are unsuitable. The host owns durable storage, backups, restore testing and retention.

Indexes cover scoped list ordering, status/page filtering, comment/history ordering and request actor/progress lookup. IDs, filters and values are parameterized; identifiers come from a fixed internal collection list. Continuations are authenticated opaque cursors bound to their original scope, filters and collection. Author/timestamps are server-derived. Uncertain unchanged retries reuse their original key and return current authorized thread detail without applying another mutation. Keys are bound to actor/scope/operation and payload hashes; audit and change records commit with the mutation.

`backend.close()` cancels owned work and active snapshots. SQLite closes its owned connection; PostgreSQL/MySQL release checked-out connections and leave the host pool open; MongoDB ends its sessions and leaves the host client open. Package removal leaves all tables and feedback intact. Storage deletion is a separate explicit host decision after a complete verified export; no uninstall hook deletes data.

## Open or authenticated review

For open review, use the ready-made pair: `openReview({origin, workspace, environments})` from `@huddle/host/open` supplies `authorize` and `verifyMutation`, and `createOpenOptions({namespace, workspace, environment})` from `@huddle/browser/open` configures the widget. `npx huddle init --access open` generates both. Each browser keeps a random secret; the reviewer ID is its hash, so one visitor cannot post as another without that secret. Clearing site data creates a new reviewer. Everyone who can reach the site can read and write that workspace, so do not use it for confidential feedback.

For your own login, `npx huddle init --access app` leaves `authorize` for you to connect and refuses every request until you do.

`ReviewStore` does not require a login provider or user table. Its authorization callback returns a stable `{id, name}` and capabilities for each allowed scope. For internal review, resolve the existing application session and membership. For open UAT, resolve a host-issued anonymous visitor cookie/session instead, issue a different opaque ID for each visitor and permit only the explicitly public workspace/environment. The host can create that identity automatically without an account form. Pronto reuses its existing view chooser for this purpose.

Keep an anonymous identity stable across requests so attribution, drafts, retries and idempotency remain attached to that visitor. Display names are labels, not proof of identity. Never accept an author ID or scope grant directly from request headers/body, use a shared author for every visitor, or turn off mutation protection. Revalidate the chosen policy for reads, writes, imports, exports and live updates. A development/preproduction URL alone does not restrict who can reach its feedback. Omit directory support and advertise disabled mentions/assignment when those features are inappropriate for an open review.

The browser mount/HTTP API is identical in both policies. Access is selected on the server, not through a browser `auth: false` flag. Changing policy does not rewrite authors, delete user records or erase feedback.

## PostgreSQL

Use `installPostgres(existingPool, options)` from `@huddle/host/postgres` deliberately during installation against the verified destination. It creates additive schema version 1 in a dedicated `huddle` schema, configurable with a simple lowercase schema identifier. Repeating installation preserves existing data and metadata; unknown versions fail. `await PostgresBackend.open(existingPool, options)` reads existing metadata without creating schema. Pass that backend to the same ReviewStore and host authorization callback shown above.

The adapter accepts a node-postgres-compatible pool, never a browser database URL. The host retains its existing TLS, credentials, pool configuration and shutdown ownership. It does not import a PostgreSQL driver or install one into a SQLite/browser consumer. The verified driver is pg 8.20.0, matching Pronto's current dependency; tests have exercised PostgreSQL 18.6. Other provider/server versions are not verified by this result.

Each transaction uses one checked-out client, following the [node-postgres transaction contract](https://node-postgres.com/features/transactions). Per-scope [transaction advisory locks](https://www.postgresql.org/docs/18/explicit-locking.html#ADVISORY-LOCKS) serialize mutations across backend instances. Read-only [repeatable-read snapshots](https://www.postgresql.org/docs/18/transaction-iso.html#XACT-REPEATABLE-READ) keep paginated reads consistent while writers commit. Binary collation orders internal keys deterministically. Scope/page/actor hash indexes retain exact-value checks; JSON text encoding preserves control characters without relying on JSONB's Unicode limitations. External host identities remain opaque strings; reference discussion IDs are generated on the server.

`beforeQuery({text, values, scope})` integrates the host's tenant SQL guard. Every record query supplies its actual raw scope; setup, metadata and transaction-control statements may have no scope. This hook supplements the mandatory ReviewStore authorization callback and scoped predicates; it is not a replacement for them. Each host must still supply its chosen feedback policy and tenant boundary. Do not assume a host's existing SQL guard automatically recognizes a new schema.

Timeouts are configurable: default whole write/connection-checkout deadline 15 seconds, snapshot lifetime 120 seconds and lock wait one second. Statement/lock settings are transaction-local and restored when the connection returns to the pool. Cancellation destroys only the checked-out client for that request; a late checkout after cancellation is released. Raw database errors are sanitized. A lost acknowledgement after COMMIT may mean the write persisted: explicitly retry the original request key rather than creating another write.

For a real disposable fixture, run `pnpm fixtures:postgres` to build the checksum-pinned official PostgreSQL 18.6 source into ignored output, then set `HUDDLE_TEST_PG_BIN` to `output/runtime/postgresql-source-18.6/bin` and run `pnpm test:storage:postgres`. Source build prerequisites are make, a C compiler, bison and flex. Alternatively point the variable at an existing server binary directory. The harness always initializes a fresh marked cluster on a private Unix socket with TCP disabled. It does not accept an existing database URL. Its cleanup checks the marker and drops only allocated test schemas before removing the owned cluster. No production data is a fixture.

After `pnpm build`, `pnpm test:package:postgres` installs the actual host archive into a fresh consumer and exercises setup, type declarations, persistence, retry and denial against another owned cluster. CI has an explicit pinned-source PostgreSQL job; remote CI execution must be reported separately from local results. The remaining database/HTTP matrix and transfer tests remain required.

## MySQL

Use `installMysql(existingPool, options)` from `@huddle/host/mysql` deliberately during installation against the verified destination. It creates additive schema version 1 in dedicated `huddle_*` tables; `prefix` accepts a simple lowercase identifier of at most 24 characters. Repeating installation preserves data and metadata. `await MysqlBackend.open(existingPool, options)` verifies the existing tables and metadata without creating schema. Pass that backend to the common ReviewStore authorization seam.

The adapter accepts a mysql2/promise-compatible host pool and does not import or bundle the driver. Verified locally: MySQL 8.4.13 with mysql2 3.24.6. MariaDB and other MySQL versions have not been established by these results. The host retains TLS, credential, connection-limit, shutdown and backup ownership. Supply ordinary unused pool checkouts, never a connection participating in an unrelated host transaction.

All feedback tables must use InnoDB and utf8mb4_bin. Client, connection and result encodings must be utf8mb4, with STRICT_TRANS_TABLES or STRICT_ALL_TABLES enabled; incompatible connections/tables fail visibly. Indexed scope/page/actor hashes retain exact encoded-text comparisons, and binary record keys order paging deterministically. Bound parameters carry data; fixed transaction commands use the ordinary query protocol because MySQL does not prepare START TRANSACTION. JSON text encoding preserves Unicode and control characters.

A transactional scope-clock row serializes writes across backend instances. Read-only repeatable-read transactions use [consistent snapshots](https://dev.mysql.com/doc/refman/8.4/en/commit.html) while other transactions commit. MySQL [DDL implicitly commits](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html): installation is **not** an atomic schema transaction. It holds a dedicated installer lock, creates tables reentrantly, validates their engines/collations, then commits the metadata/version marker last. An interrupted install can leave additive tables and must be explicitly rerun. Unknown schema versions fail; no runtime installation or guessed upgrade occurs.

The same `beforeQuery` hook supplies raw scope on record access and supplements host authorization. Whole-operation defaults are 15 seconds for writes/open and 120 seconds for snapshots. The InnoDB lock-wait default is one second; MySQL's setting rounds configured milliseconds up to whole seconds. The adapter restores the host's session lock timeout and leaves its default isolation unchanged. Cancellation destroys only the owned checkout; a cancelled pool wait releases its late checkout. Closing a backend leaves the host pool usable. After an uncertain COMMIT response, explicitly retry the original request key.

`pnpm fixtures:mysql` downloads checksum-pinned MySQL 8.4.13 Linux x86_64 binaries into ignored `output/runtime/mysql-binary-8.4.13`. A checksum-pinned libaio library stays in that runtime's private library directory; no system library/config changes occur. It needs tar with xz/zstd support and a compatible glibc (the vendor binary targets glibc 2.28). On other systems supply native MySQL 8.4 binaries through `HUDDLE_TEST_MYSQL_BIN`. This command only prepares binaries; the conformance harness initializes a new marked temporary data directory, disables TCP, verifies its nonce and data directory, and deletes only owned prefixes and the owned cluster. It never accepts a database URL or an existing data directory. Insecure initialization is restricted to that private disposable Unix-socket fixture.

Run `pnpm test:storage:mysql` and, after `pnpm build`, `pnpm test:package:mysql`. The latter installs/types/runs the actual host archive in a fresh consumer against a separate owned cluster. CI has an explicit pinned-binary job; remote execution must be reported separately. Transfer operations remain pending; the twelve core HTTP combinations are documented in the runtime matrix.

## MongoDB

Use `installMongodb(existingClient, existingDatabase, options)` from `@huddle/host/mongodb` deliberately during installation against the verified destination. Then `await MongodbBackend.open(existingClient, existingDatabase, options)` supplies a backend to the same ReviewStore. The database must come from that client. The host keeps its existing MongoClient, pool, credentials, TLS, backup and shutdown ownership. No client or schema is created by mounting the browser.

Verified locally: MongoDB 8.0.38 on a single-member disposable replica set, driver mongodb 7.9.0. Production requires a transaction-capable replica set; standalone servers are explicitly rejected. Sharded topologies and other server/driver versions are not established by these tests. The driver is an optional, pinned **type peer** of this server-only entry point, not a runtime import; install it explicitly for the selected server integration. SQLite/browser consumers do not require it.

Installation uses dedicated `huddle_*` ordinary collections with simple binary collation and schema version 1. `prefix` accepts a simple lowercase identifier of at most 24 characters. Comments, history, changes, retry records and transfer records occupy separate collections rather than growing thread arrays. Scoped unique/order/thread/status/page/actor indexes cover lookups and paging; opening validates required index definitions, including uniqueness and absence of partial/sparse/TTL changes. Encoded JSON text preserves content without interpreting Mongo operators or imposing BSON field-name restrictions on view context. The setup reuses existing metadata/data, rejects unknown versions, and marks installation only after collection/index setup succeeds. DDL is reentrant, not an atomic collection migration; interrupted installation requires an explicit rerun. Run schema changes during a host-controlled maintenance window.

Transactions use primary reads, snapshot read concern and majority write concern, following the [MongoDB transaction contract](https://www.mongodb.com/docs/drivers/node/current/crud/transactions/transaction-core/). A scoped fence write causes competing transactions to abort rather than overwrite discussion or retry ledgers. The adapter retries only definitely aborted write attempts within the operation deadline. Transaction callbacks must contain sequential database work, with no external side effects that would be repeated on an aborted attempt. Snapshot callbacks run once: a read failure must not replay already streamed output. Uncertain commits require an explicit retry using the original request key; no background mutation replay occurs.

`beforeOperation({operation, collection, scope})` supplements host authorization with raw scope on record access; setup/topology/control operations may have no scope. Errors are sanitized. Default write/open deadline is 15 seconds; snapshot deadline is 120 seconds. The pinned driver deprecates `timeoutMS` as a no-op, so the adapter uses explicit abort deadlines instead. The host client must configure positive finite `serverSelectionTimeoutMS`, `connectTimeoutMS` and `socketTimeoutMS`, each no greater than the feedback write deadline. This is checked before work. CRUD cancellation stops owned work; cleanup drains native operations before ending sessions, and `close()` awaits owned cleanup without closing the host client. The server's transaction lifetime also bounds snapshots; exports/jobs must fail visibly when that limit is exceeded. This package does not silently change server lifetime or network settings.

`pnpm fixtures:mongodb` downloads the pinned official Ubuntu 24.04 x86_64 artifact into ignored `output/runtime/mongodb-fixture-8.0.38` and checks SHA-256 `2885d4382bd47b96bfaf3edc7dec0ef44463e3e2a79479f584d20deb6182cda9` against the recorded publisher checksum. It requires compatible glibc, OpenSSL 3, libcurl and tar/gzip. Supply native MongoDB 8.0 binaries through `HUDDLE_TEST_MONGODB_BIN` on other systems. Preparing the runtime starts no database. The harness creates a new marked data directory and loopback-only process on an allocated port, configures its own replica set, then verifies data path, set name and nonce before cleanup. It never accepts an existing database URL. Unauthenticated access and test fault commands are restricted to this disposable fixture; they are not deployment instructions.

Run `pnpm test:storage:mongodb` and, after `pnpm build`, `pnpm test:package:mongodb`. CI has a pinned-runtime job; remote execution remains a separate claim. `pnpm test:storage` runs all four real core storage suites and fails when a required runtime is absent; set `HUDDLE_TEST_PG_BIN` for the source-built PostgreSQL fixture. The command also runs shared export/import conformance and the sixteen portability pairs. The twelve core/transfer HTTP combinations are documented in [the runtime matrix](./dist/docs/server-matrix.md).

## Optional colors and anonymous names

With matched v0.3 browser/host readers, opt in to shared palette colors by returning `commentColors: true` in the existing capabilities object. Create/reply validate the six supported `CommentColor` values and store them as optional fields in existing JSON records; no destructive schema migration is required. JSON/Markdown exports and imports retain them. Legacy hosts without the flag keep uncolored writes. Older strict v2 readers cannot read colored snapshots, so upgrade paired readers before enabling the flag or importing colors.

For an explicitly public review host, `createAnonymousIdentity()` returns a random ID and a friendly generated display name. Call it once and retain the identity in your existing protected visitor session, rather than generating a new identity on each request. Your host may accept a self-chosen display name or restore its generated default, with the same scope policy, input validation and mutation protection as other host actions. Names are not unique and grant no permissions. Never accept a supplied author ID as authentication. The browser callback `onDisplayNameChange(name, signal)` is an optional UI hook into your own profile endpoint.

## Comment editing, reactions, rich text, search and notifications

Return any of `editing`, `reactions`, `richText`, `search` and `moderation` in the capabilities object to enable [ADR 0003](./dist/docs/decisions/0003-review-contract-v3.md) part A. `ReviewStore` then serves `editComment`, `deleteComment` (auditable tombstone), `react` and `search`, and the HTTP handler routes them; see the collaboration contract for exact semantics. Only authors may edit or delete their comments unless `moderation` is returned for that actor.

```ts
const store = new ReviewStore(backend, authorize, directory, {
  onActivity: async event => queue.push(event), // after commit: created, replied, mentioned, assigned, status, edited, deleted
  onActivityError: (error, event) => log.warn({error, kind: event.kind}), // a failing hook never rolls back feedback
});
```

For Slack, Discord, JSON webhooks and GitHub Issues, use `@huddle/host/notify`; see [notifications](./dist/docs/notifications.md). To let a coding agent read and resolve feedback, see [agents](./dist/docs/agents.md).

The hook is awaited before the response is sent; enqueue email, chat or in-app delivery rather than sending inline. Huddle sends nothing unless you configure a handler. Search currently scans every store (at most 2,000 threads per request, resumed by cursor); no database text index is used yet.
