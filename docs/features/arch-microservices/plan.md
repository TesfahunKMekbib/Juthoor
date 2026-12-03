Status: approved (2026-11-25, by project owner) — Q-F8 defaults pending (package checks passed 2026-11-25, §12)

# Plan: four-layer microservices migration (Add an Activity scope)

ADR: `docs/adr/0013-microservices-architecture.md` (accepted 2026-11-25, supersedes ADR-0004). Source: owner
decisions 2026-11-25 (quoted in ADR-0013 and §11) and `docs/proposal/system-design.md` + `architecture-diagram.jpg`.
Functional scope unchanged: FR-009–028, FR-054 as delivered in `docs/features/FR-009-028-054-add-activity/`.
Sign-in (FR-001 etc.) stays out of scope; existing functionality, AI agent, frontend screens, security controls,
tests and teammates' contributions are preserved; existing PR approval gates apply to every slice.
Remaining gates: Q-F8 production rate-limit defaults (§3.1). §12 package checks passed for the four packages;
any further package needs its own check before the task that adds it (Q-F9 Redis throttler store).

## 1. Audit — current code vs. the diagram
| Layer / concern | Diagram | Current (evidence) | Gap |
|---|---|---|---|
| Client | Web + mobile via gateway | Flutter calls the backend directly: `frontend/lib/services/activity_api.dart:36-54` (`API_BASE_URL`, default `:3000`, paths `/api/...`) | Base URL must point at the gateway; nothing else |
| Gateway | Single entry; authN/Z, routing, validation, rate limiting & monitoring | None. One app sets `/api` prefix and filter: `backend/src/main.ts:18-22`. Identity = global guard + dev resolver: `common/identity/identity.module.ts:12-20`, `participant.guard.ts:24-27`, `src/dev/dev-participant.ts:7-11`. No rate limiting, no request IDs | All four responsibilities missing |
| Service boundaries | Activity, Verification … as separate services | All modules in one root: `src/app.module.ts:24-28`. Verification imports Activity: `modules/verification/verification.module.ts:4-6,31`; calls `getForVerification/decide/markPending/findWaiting` and `ActivityTypesService.findById`: `verification.service.ts:17-18,77,121-135,209`; `agent-input.ts:1-2` imports activity types | Direct cross-domain calls and writes |
| Communication | Message broker | In-process `EventEmitter`: `common/events/events.service.ts:50-56`; publish after save `activities.service.ts:147-155`, decision events `:246-261`; worker subscribes `verification.worker.ts:32-34` | No broker, no outbox; an event lost in a crash is recovered only by `findWaiting` (`activities.service.ts:325-331`) |
| Data ownership | Per-service DBs + object storage | One connection `app.module.ts:24` (`MONGODB_URI`); photos in GridFS in the same DB `integration/storage/storage.module.ts:6` | Shared database |
| AI | AI services in data/external layer, used by Verification | `integration/ai/` behind `MultimodalModel` (ADR-0012), wired in `verification.module.ts:44-57` | Already aligned; moves with verification |
| Deployment | Independent services | No Dockerfile/compose in repo; `src/dev/dev-participant.module.ts:2` refers to a "production image" that does not exist; CI runs only `npm run test:cov` `.github/workflows/backend.yml:58-60` (Q-E8) | NFR-038 unmet |

Already reusable unchanged: pure rules (`activity/submission-rules.ts`), agent (`verification/agent/**`),
`decide-outcome.ts`, `retry-policy.ts`, job store + leases (`mongo-job-store.ts`, `verification-job.schema.ts:46-49`
unique `activityId`), audit (`audit/**`, unique `idempotencyKey` `audit-entry.schema.ts:42-43`), integration adapters.

## 2. Target for this phase
```
Flutter ──HTTP /api──▶ api-gateway:3000 ──▶ activity-service:3001 ──▶ mongo-activity (juthoor_activity) + object storage
                           │                     ▲  internal REST (subject, photo)          │ outbox relay
                           └──▶ (no route) ──    │                                          ▼
                                       verification-service:3002 ◀──────── Kafka topics ──────┘
                                       (agent, jobs, audit) ──▶ mongo-verification (juthoor_verification), AI provider
```
**Layout (recommended):** single package `backend/` with `apps/api-gateway/src`, `apps/activity-service/src`,
`apps/verification-service/src`, `libs/common` (ex `src/common`), `libs/integration` (ex `src/modules/integration`),
`libs/contracts` (event names, envelopes, topic names, internal DTO types), `libs/messaging` (EventBus port,
in-memory + Kafka adapters, outbox relay). Relative `.js` imports (ADR-0003; no alias tooling); ESLint
`no-restricted-imports` forbids `apps/X` → `apps/Y`. Each app has its own `main.ts`, root module, config
validation, Dockerfile. *Why:* one `npm ci`, one Jest config, CI and coverage unchanged, `git mv` keeps history.
*Alternatives:* npm workspaces per service (true per-service dependency sets, but lockfile/CI churn and ESM
linking work now — revisit when a service needs different deps); separate repos (contradicts ADR-0002); leaving
code in `src/` and adding thin `apps/` roots (no moves, but boundaries stay invisible and easy to break).

**Ownership:** activity-service: `activities`, `activityTypes`, photo metadata, object-storage bucket
`evidence`, `LOCATION_ENCRYPTION_KEY` (only it can decrypt the emirate, NFR-004), seed (`src/dev/seed.ts`).
verification-service: `verificationJobs`, `auditEntries`. *Audit rationale:* verification is the only writer
(FR-054 decisions + AI flags); keeping it local lets the decision and its audit retry loop (`verification.service.ts:160-169`)
stay unchanged. Audit is an architecture.md domain but not a diagram service; a future Audit service would
consume `audit.*` events (OD-4). Status history stays on the activity document (activity-service).

**Flow (FR-015, FR-018–021, FR-026–028, FR-054):**
1. `POST /api/activities` → gateway → activity-service: idempotency, pure rules (422 unchanged), sanitize,
   store photos, create activity **with an embedded outbox entry `ActivitySubmitted`** (one atomic insert).
   Response 201/200 is returned without waiting for verification (NFR-020, NFR-036).
2. Outbox relay publishes to `juthoor.activity.submitted.v1` (key = activityId), marks the entry published.
3. verification-service consumer → `store.enqueue(activityId)` (unique index = idempotent) → claim with lease →
   `GET /internal/v1/activities/:id/verification-subject` (status, description, answers, amount, doneAt,
   emirate, photo refs, type snapshot `{code, category, descriptionEn, neededKinds}`) → photos via
   `GET /internal/v1/activities/:id/photos/:photoId` → agent → `decideOutcome`.
4. If the subject is no longer waiting → job done, nothing published. Otherwise `result` **and an embedded
   outbox entry `VerificationDecided`** are written to the leased job in one conditional update (only if
   `result` is still null — the new "winning write"), then the audit entries are appended; the job becomes
   `done` only after the append succeeds (existing retry-only-the-append path, `verification.service.ts:114-119,160-169`). Technical failure → job retry/exhaust + outbox `VerificationDeferred`
   (`reasonCode` = `processing.retrying` / `processing.failedPermanently`, Q-E4).
5. activity-service consumers apply `markPending` / `decide` (existing conditional updates, `activities.service.ts:227-301`).
   The winning `decide` to `accepted` pushes outbox `ActivityAccepted` in the same update → published once.
   Duplicate or late deliveries match no document → no-op (order-insensitive).

**Events** (envelope `{eventId, type, version: 1, occurredAt, activityId, producer, payload}`; partition key
activityId; IDs/codes/numbers only — no coordinates, description, answers, emirate or photos):
| Topic | Producer → consumer | `eventId` | Payload |
|---|---|---|---|
| `juthoor.activity.submitted.v1` | activity → verification | `ActivitySubmitted:<id>` | `userId, activityTypeCode, category, submittedAt` |
| `juthoor.verification.decided.v1` | verification → activity | `VerificationDecided:<id>` | `status (accepted/returned_for_correction/rejected), reasonCode, decidedAt` |
| `juthoor.verification.deferred.v1` | verification → activity | `VerificationDeferred:<id>:<attempt>` | `reasonCode, attempt` |
| `juthoor.activity.accepted.v1` | activity → (future Rewards/Impact/Campaign) | `ActivityAccepted:<id>` | as `ActivityAcceptedEvent` today (`events.service.ts:27-33`) |
`ActivityDecided` (today, `events.service.ts:19-24`) is republished by activity-service as
`juthoor.activity.decided.v1` only when a consumer exists (Notification, FR-028) — not this phase.

**Outbox:** an `outbox: [{eventId, type, payload, createdAt, publishedAt|null}]` array on the aggregate
(activity / job) written in the same single-document update — atomic without multi-document transactions,
so the standalone `mongo:8` CI service still works. Relay: poll partial index `{'outbox.publishedAt': null}`
every `OUTBOX_POLL_MS`, publish, then `$set publishedAt` (at-least-once). *Alternative:* `outbox` collection +
transactions (needs a replica set in compose and CI). **Consumers:** idempotent by business guard (unique job
per activity; conditional status updates); future crediting consumers must use a unique index on `activityId`
(FR-046). Kafka offsets committed after the handler succeeds; handler failure → retry with backoff, then the
`.dlq` topic (logged by eventId only).

## 3. API Gateway (`apps/api-gateway`)
| Diagram duty | This phase |
|---|---|
| Authentication & authorization | **Sign-in is out of scope this phase** (owner, 2026-11-25): no login, registration or token issuance; no `/api/auth/**` route exists (whitelist → 404). Reuses `IdentityModule` + `ParticipantGuard`; dev participant (ADR-0010) resolved here (same NODE_ENV/flag checks and `X-Juthoor-Dev-Participant` marker); with it disabled every participant route answers 401 `auth.required` as today. Strips inbound `X-Juthoor-*` headers, adds `X-Juthoor-Participant` + HMAC-SHA256 signature over `participantId|requestId|timestamp` (`GATEWAY_SIGNING_KEY`, 60 s skew). Services use a new `GatewayParticipantResolver` (implements existing `ParticipantResolver`) → controllers unchanged; ownership checks (404 for another participant's activity/photo) stay in activity-service unchanged. **Future hook:** the gateway's `PARTICIPANT_RESOLVER` binding is the only seam — a later `TokenParticipantResolver` verifying Identity Service tokens (FR-001) replaces the dev binding; services, signing and contracts do not change |
| Request routing | Whitelist: `GET /api/activity-types[/:id]` (public), `POST/GET /api/activities`, `GET /api/activities/:id[/photos/:photoId]` → activity-service; anything else 404 `resource.notFound`; `/internal/**` never routed. Streaming proxy (multipart not buffered) |
| Request validation | Coarse only: method/path whitelist, `Content-Length` cap from `UPLOAD_MAX_FILES × UPLOAD_MAX_FILE_MB` → 413 `upload.tooLarge`, `Idempotency-Key` presence/length on POST (service keeps its own check). Domain validation (FR-018–021) stays in activity-service |
| Rate limiting & monitoring | `@nestjs/throttler` keyed by participant (IP only for requests without a participant) → 429 `request.rateLimited` + `Retry-After` (values §3.1, Q-F8); `X-Request-Id` generated/propagated; access log of method, route template, status, latency, requestId (no bodies, IDs, coordinates); `GET /api/health` aggregating `/health` of services |
Contract unchanged: same paths, status codes, bodies, headers (`Cache-Control: private, no-store`), 422
`{message, code, errors[]}` passed through untouched; gateway errors use the existing `ApiExceptionFilter`.
Upstream down → 503 `service.unavailable`. *Alternatives:* Kong (rich plugins, declarative; custom Lua/Go
plugin for ADR-0010 and signing, +DB/ops), Traefik (simple routing/rate limit via labels; auth = forward-auth
service anyway), nginx (`limit_req`, fast; custom auth via `auth_request` subservice, no JSON error shape).
All three would still need a Node auth sidecar — the NestJS gateway is the same code with fewer parts.
New packages (approved with conditions, §12): `http-proxy-middleware` (streaming proxy; fixed target
allowlist from config, never request-derived — SSRF; `changeOrigin`; drop/overwrite inbound `X-Forwarded-*`),
`@nestjs/throttler` (in-memory store is per instance; a shared Redis store is required before running more
than one gateway instance, NFR-027 — Q-F9).

### 3.1 Rate-limit verification (Q-F8)
Source check (2026-11-25): no approved FR/NFR states a rate-limit number. The proposal §2 (reference only) says the
gateway is responsible for "rate limiting"; NFR-033 (OWASP secure coding) supports having limits but fixes no value;
the "Deploy rate limiting" risk-table entry cited in the brief is **not present** in `docs/proposal/system-design.md`
(only line 25). The approved requirements give **lower bounds** the limits must not violate:
| Requirement | Constraint on limits |
|---|---|
| NFR-001 | 95 % of non-upload API requests within 3 s with 1,000 concurrent users — a 429 to a legitimate user is a failed request |
| NFR-035 | ≥ 99 % of valid non-upload requests succeed with 1,000 concurrent users → no global cap; per-key limits above normal workflow rates |
| NFR-027 | 1,000 concurrent users by adding instances without code change → limits are configuration; no global/per-gateway cap; shared store before scale-out (Q-F9) |
| NFR-036 | 250 simultaneous submissions, ≥ 99 % acknowledged in 5 s — campaign events share one NAT/Wi-Fi IP → **no per-IP limit on identified requests** |
| NFR-002 / FR-028 | Status screen polls every 3 s for ≤ 60 s (`activity_status_screen.dart:103-104`) = 20 GET/min per open screen → read limit well above |
| FR-021 | File-size limits and attachment counts are configured (`UPLOAD_MAX_FILE_MB` 8, `UPLOAD_MAX_FILES` 6, `app-config.ts:62-64`) |

| Limit | Value | Basis | Verdict |
|---|---|---|---|
| Gateway body cap `POST /api/activities` | `UPLOAD_MAX_FILES × UPLOAD_MAX_FILE_MB` + 1 MB multipart overhead (49 MB at defaults) → 413 | FR-021 mechanism; values = existing approved config | **Final** (requirement-backed mechanism, configured value) |
| Global / per-gateway request cap | none | NFR-027, NFR-035, NFR-036 forbid a fixed cap | **Final** |
| Per IP, identified requests | none | NFR-036 (shared event IP) | **Final** |
| Per participant, all `/api` routes | 120 req / 60 s | ≥ 6× status polling (NFR-002/FR-028 UI); no requirement fixes it | Engineering default — Q-F8 |
| Per participant, `POST /api/activities` | 20 / 60 s | Retries reuse `Idempotency-Key` (FR-015); revisit if offline sync (NFR-019, deferred ADR-0009) batches uploads | Engineering default — Q-F8 |
| Per IP, requests without a participant (public `GET /api/activity-types*`, 401 paths) | 3,000 / 60 s | Must exceed 1,000 users behind one NAT opening the form (NFR-027/035) | Engineering default — Q-F8 |
Configuration: `RATE_LIMIT_ENABLED` (default `true`), `RATE_LIMIT_PARTICIPANT_PER_MIN`, `RATE_LIMIT_SUBMIT_PER_MIN`,
`RATE_LIMIT_ANON_IP_PER_MIN`; validated at boot. Under the single dev participant (ADR-0010) every request has one
key, so NFR-036/NFR-027 load runs set `RATE_LIMIT_ENABLED=false` in `compose.test.yml`; a unit/e2e test with a
test-only resolver proves 250 distinct participants from one IP are not throttled and the 121st request of one
participant is (allowed + denied, NFR-025).

## 4. Message broker — decided: Kafka, single node (owner, 2026-11-25, OD-1)
| Option | Fit | Effort | Ops (compose/CI) |
|---|---|---|---|
| **Kafka 4 (KRaft, 1 node)** — recommended | Diagram icon; per-key ordering; replayable log; consumer groups fan out to future Rewards/Impact/Notification | Medium: client lib + topic bootstrap + DLQ | ~1 GB RAM, 20–40 s start in CI; no ZooKeeper |
| RabbitMQ — fallback | Mature queues, DLX, delayed retry; Nest RMQ transport exists | Low–medium | Light (~150 MB), fast start |
| NATS JetStream | Light, simple, persistent streams | Low–medium | Very light; less familiar to the team |
| Redis Streams | Simple; Redis also useful for throttler store | Low | Light; weaker tooling for DLQ/replay |
Retries/backoff for AI already live in the job store (FR-028), so the broker only needs at-least-once delivery.
Client (decided by package check, §12): `@confluentinc/kafka-javascript` (official, librdkafka, prebuilt
binaries for Node 24 win32-x64/linux glibc+musl/darwin, TLS via librdkafka), used through its KafkaJS-like API
behind our own `EventBus` port in `libs/messaging` (NFR-023). `kafkajs` rejected (no release since 2023);
`@nestjs/microservices` Kafka transport not used (requires kafkajs; we also need commit control and the
in-memory test adapter). Install note: its install script must run — CI/Docker use `npm ci` normally, or
`npm rebuild @confluentinc/kafka-javascript` after `npm ci --ignore-scripts`; a source build (MSVC/Python) is
never expected.

## 5. Docker (NFR-038)
- `backend/apps/<svc>/Dockerfile`: multi-stage (build on `node:24-trixie-slim`, run on distroless `nodejs24-debian13`; glibc for `sharp`), `npm ci` → build → runtime
  with `npm ci --omit=dev`, non-root user, `HEALTHCHECK`, removes `dist/**/dev` (ADR-0010) in production target.
- `backend/compose.yml`: `api-gateway` (only published port 3000), `activity-service`, `verification-service`,
  `kafka`, `mongo-activity`, `mongo-verification`, `minio` (+ bucket init), one-shot `certs-init` (§5.1); internal network; named volumes;
  `depends_on: condition: service_healthy`. `backend/compose.test.yml`: `AI_PROVIDER=mock`, tmpfs volumes,
  dev participant on, test keys generated by the runner.
- Config per service (validated at boot as today): gateway `PORT, ACTIVITY_SERVICE_URL, GATEWAY_SIGNING_KEY,
  RATE_LIMIT_*, UPLOAD_*, NODE_ENV, JUTHOOR_DEV_PARTICIPANT`; activity `MONGODB_URI, LOCATION_ENCRYPTION_KEY,
  GATEWAY_SIGNING_KEY, INTERNAL_SERVICE_KEY, STORAGE_*, BROKER_*, OUTBOX_POLL_MS`; verification `MONGODB_URI,
  ACTIVITY_SERVICE_URL, INTERNAL_SERVICE_KEY, BROKER_*, AI_*, VERIFY_*`. Secrets only via an untracked `.env`
  and `${VAR:?}` interpolation. `.env.example` per service: agents are blocked from writing `.env*` (Q-E9/Q-F7)
  — the variable table lives in this plan; the owner creates the files. TLS variables for every service:
  `TLS_CA_FILE, TLS_CERT_FILE, TLS_KEY_FILE` (paths to mounted certs, §5.1); Mongo `MONGODB_URI` carries
  `tls=true&tlsCAFile=…`; `BROKER_SSL_CA_FILE`; `STORAGE_ENDPOINT=https://minio:9000` + `STORAGE_FORCE_PATH_STYLE=true`.
  Storage also takes `STORAGE_PROVIDER` (`gridfs`|`s3`), `STORAGE_REGION, STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, STORAGE_SECRET_ACCESS_KEY, STORAGE_MAX_OBJECT_BYTES, STORAGE_CONNECT_TIMEOUT_MS, STORAGE_REQUEST_TIMEOUT_MS`; `TLS_CA_FILE` **replaces** the system trust store for storage too (only that CA is trusted).

### 5.1 Internal TLS (owner decision 5, 2026-11-25: *"Enable internal TLS in accordance with NFR-005."*)
NFR-005: *"The system shall protect personal data transmitted over network connections using TLS 1.2 or later."*
Internal links carrying personal data: gateway→activity (submission body, photos, emirate), verification→activity
internal API (description, answers, emirate, photos), services→MongoDB, activity→MinIO (photos), services→Kafka
(user IDs). All are TLS ≥ 1.2 in compose and in the CI docker job; no plaintext listener is exposed.
| Link | Server side | Client side |
|---|---|---|
| gateway → activity-service; verification → activity `/internal/**` | each service's Nest app starts HTTPS (`httpsOptions` cert/key, `minVersion: 'TLSv1.2'`) | proxy / internal HTTP adapter with `ca` = dev CA, hostname verification on |
| services → Kafka | KRaft broker: only `SASL_SSL` listener (SCRAM, §7), `ssl.keystore.type=PEM`, `ssl.enabled.protocols=TLSv1.3,TLSv1.2` | librdkafka `security.protocol=sasl_ssl`, `ssl.ca.location` |
| services → MongoDB | `mongod --tlsMode requireTLS --tlsCertificateKeyFile … --tlsDisabledProtocols TLS1_0,TLS1_1` | `tls=true&tlsCAFile=…` in URI |
| activity → MinIO | MinIO `--certs-dir` (`public.crt`/`private.key`) | S3 client `https` endpoint, `forcePathStyle: true`, request handler agent with `ca` |
**Certificates:** `backend/scripts/dev-certs.sh` runs inside the `certs-init` one-shot container (openssl image, so
Windows hosts need no openssl): creates a throwaway dev CA and one server cert per hostname (SANs = compose service
names) into a named volume `certs`, mounted read-only into each container; private keys never leave the volume.
Nothing is committed (`backend/.gitignore` adds `certs/`); `compose down -v` destroys them; CI generates fresh
ones per run. Production certificates come from the hosting platform (hosting deferred, ADR-0009).
**Server-auth TLS, not mTLS (recommended):** NFR-005 requires confidentiality in transit, which server-auth TLS
gives; client identity on each link is already enforced by application credentials (gateway HMAC signature,
`INTERNAL_SERVICE_KEY`, Kafka SCRAM users + ACLs, per-DB Mongo users, MinIO access key). mTLS would add per-client
certs, rotation and broker/Mongo client-cert config with no requirement asking for it; it remains a config-only
upgrade later (same CA, script emits client certs).
**Boot rule:** with `NODE_ENV=production`, a service whose TLS vars are missing or whose Mongo/broker/storage
config is plaintext fails at boot (config validation, like ADR-0010's fail-fast). The in-process Jest e2e harness
(single process, loopback, in-memory bus) stays plaintext; TLS is proven by unit + docker integration tests (§6).
**The gateway too (T8):** in production it also needs `TLS_CA_FILE`, `TLS_CERT_FILE` and `TLS_KEY_FILE` and refuses to start without them, even when the hosting platform terminates public TLS in front of it: the edge→gateway hop carries personal data and is covered by NFR-005 as well. A platform that terminates TLS must therefore re-encrypt to the gateway (a certificate for the gateway's hostname).
Out of this decision: the public client→gateway edge (TLS at the hosting edge, ADR-0009 deferral); in local dev
the gateway publishes HTTP on `localhost:3000` so the Flutter default `API_BASE_URL` keeps working.

### 5.2 Environment variables per service (basis for the `.env.example` files, owner creates them at T9)
Legend: **R** required, **O** optional (default shown), **-** not read. "Dev value" is what to put in a local env file; `$KEY` = a random
value from `openssl rand -hex 32` (>= 32 characters, not guessable; the same value wherever the same name appears). Secrets have no code default.
With `NODE_ENV=development` the values marked *auto* may also be left out (see T8 notes); in production every R must be set and TLS rules apply.
| Variable | gateway | activity | verification | Default / dev value | Notes |
|---|---|---|---|---|---|
| `NODE_ENV` | R | R | R | `development` locally; `production` deployed | `development` only enables the dev defaults, the dev participant and non-mock AI; unset/`test` enable none |
| `PORT` | O | O | O | 3000 / 3001 / 3002 | per service |
| `TLS_CA_FILE`, `TLS_CERT_FILE`, `TLS_KEY_FILE` | O (R in prod) | O (R in prod) | O (R in prod) | unset locally (plain HTTP) | all three or none; CA is also the trust anchor for outgoing https (upstream, internal API, storage) |
| `TLS_REQUIRED` | O | O | O | `false` | `true` forces the production TLS rules outside production |
| `JUTHOOR_DEV_PARTICIPANT` | O | O | O | `true` for the gateway only | only with `NODE_ENV=development`; any value elsewhere stops the boot (ADR-0010); only the gateway acts on it |
| `GATEWAY_SIGNING_KEY` | R | R | - | `$KEY` (same in both) | HMAC of the participant identity |
| `INTERNAL_SERVICE_KEY` | - | R | R | `$KEY` (same in both, not the signing key) | `/internal/**` service key |
| `ACTIVITY_SERVICE_URL` | R | - | R | `http://127.0.0.1:3001` *auto* | https in production |
| `VERIFICATION_SERVICE_URL` | R | - | - | `http://127.0.0.1:3002` *auto* | health only; https in production |
| `MONGODB_URI` | - | R | R | `mongodb://127.0.0.1:27017/juthoor_activity` / `.../juthoor_verification` *auto* | one database per service; `tls=true` (or `mongodb+srv`) in production |
| `LOCATION_ENCRYPTION_KEY` | - | R | - | `$KEY` (64 hex characters, never shared) | NFR-004; only activity-service can decrypt the emirate |
| `CORS_ALLOWED_ORIGINS` | O | - | - | empty (CORS off) | comma-separated exact origins `scheme://host[:port]` the browser may call the gateway from (Flutter web). No `*`, path or trailing slash; `https://` only in production; invalid values stop the boot. Opt-in, see 5.4 |
| `RATE_LIMIT_ENABLED`, `RATE_LIMIT_PARTICIPANT_PER_MIN`, `RATE_LIMIT_SUBMIT_PER_MIN`, `RATE_LIMIT_ANON_IP_PER_MIN` | O | - | - | `true`, 120, 20, 3000 | section 3.1 (Q-F8) |
| `UPSTREAM_TIMEOUT_MS`, `REQUEST_TIMEOUT_MS` | O | - | - | 30000, 120000 | |
| `UPLOAD_MAX_FILE_MB`, `UPLOAD_MAX_FILES` | O | O | - | 8, 6 | same values on gateway and activity (the gateway derives its body cap) |
| `GATEWAY_REPLAY_CAPACITY` | - | O | - | derived from the rate limit | replay guard size (Q-F9) |
| `STORAGE_PROVIDER` | - | O | - | `gridfs` (`s3` for MinIO) | |
| `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | - | R if `s3` | - | `https://minio:9000`, `evidence`, ... | https in production |
| `STORAGE_REGION`, `STORAGE_FORCE_PATH_STYLE`, `STORAGE_MAX_OBJECT_BYTES`, `STORAGE_CONNECT_TIMEOUT_MS`, `STORAGE_REQUEST_TIMEOUT_MS` | - | O | - | `us-east-1`, `false` (`true` for MinIO), 20 MiB, 3000, 20000 | |
| `BROKER_PROVIDER` | - | R | R | `kafka` | no default; `memory` is refused (tests inject a bus in code) |
| `BROKER_BROKERS` | - | R | R | `127.0.0.1:9092` *auto* | |
| `BROKER_SECURITY_PROTOCOL` | - | R | R | `plaintext` *auto*; `sasl_ssl` in production | `ssl`/`sasl_ssl` required in production |
| `BROKER_GROUP_ID` | - | O | O | `activity-service` / `verification-service` | one consumer group per service |
| `BROKER_SELF_PRODUCER` | - | O | O | `activity-service` / `verification-service` | must equal the service |
| `BROKER_CLIENT_ID`, `BROKER_SSL_CA_FILE`, `BROKER_SASL_MECHANISM`, `BROKER_SASL_USERNAME`, `BROKER_SASL_PASSWORD`, `BROKER_CREATE_TOPICS`, `BROKER_TOPIC_PARTITIONS`, `BROKER_TOPIC_REPLICATION`, `BROKER_RETRY_*`, `BROKER_HANDLER_TIMEOUT_MS`, `BROKER_MAX_POLL_INTERVAL_MS` | - | O | O | see `libs/messaging/kafka-config.ts` | SASL variables only with a `sasl_*` protocol |
| `OUTBOX_POLL_MS`, `OUTBOX_BATCH_SIZE`, `OUTBOX_LOCK_MS`, `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_RETENTION_MS` | - | O | O | 500, 50, 10000, 10, 24 h | T4a notes |
| `AI_PROVIDER` | - | - | O | `mock` | `gemini` only with `NODE_ENV=development`/`test` (ADR-0012) |
| `AI_MOCK_MODE`, `AI_MOCK_SCORE`, `AI_MODEL`, `GEMINI_API_KEY` | - | - | O | `fixed`, 0.85, unset, unset | `GEMINI_API_KEY` + `AI_MODEL` required for `gemini` |
| `AI_TIMEOUT_MS`, `AI_MAX_CALLS`, `AI_TOTAL_BUDGET_MS`, `AI_MIN_CALL_MS`, `AI_FOLLOWUP_BELOW`, `AI_IMAGE_MAX_PX`, `AI_MAX_IMAGES`, `AI_MAX_OUTPUT_TOKENS`, `AI_ACCEPT_THRESHOLD`, `AI_REJECT_THRESHOLD` | - | - | O | 20000, 5, 24000, 3000, 0.5, 1024, 6, 800, 0.7, 0.3 | |
| `VERIFY_WORKER`, `VERIFY_POLL_MS`, `VERIFY_LEASE_MS`, `VERIFY_BATCH_SIZE`, `VERIFY_MAX_ATTEMPTS`, `VERIFY_BACKOFF_BASE_MS` | - | - | O | `on`, 2000, 60000, 5, 5, 30000 | lease >= `AI_TOTAL_BUDGET_MS` + 30 s |

### 5.3 Running the three services on the host (without Docker; for Docker see 5.4)
Needs MongoDB on `127.0.0.1:27017`, Kafka on `127.0.0.1:9092`, `npm ci`, `npm run build:native` once, and one env file per service
(`backend/.env` for shared values, `.env.gateway`, `.env.activity`, `.env.verification` for the rest; all gitignored).
1. Kafka, bound to loopback only (same pinned image as `npm run test:int`; `docker pull` it once):
   ```
   docker run -d --rm --name juthoor-kafka --label juthoor-test=t8 -p 127.0.0.1:9092:9092 \
     -e KAFKA_NODE_ID=1 -e KAFKA_PROCESS_ROLES=broker,controller \
     -e KAFKA_LISTENERS=PLAINTEXT://:9092,CONTROLLER://:9093,LOCAL://:9094 \
     -e KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://127.0.0.1:9092,LOCAL://localhost:9094 \
     -e KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER \
     -e KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT,LOCAL:PLAINTEXT \
     -e KAFKA_INTER_BROKER_LISTENER_NAME=LOCAL -e KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:9093 \
     -e KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1 -e KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR=1 \
     -e KAFKA_TRANSACTION_STATE_LOG_MIN_ISR=1 -e KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0 \
     apache/kafka@sha256:833b867a9585a141da455dc2b57431c65cbccb27f11c91f694444cca9f777e0f
   ```
   Stop it with `docker stop juthoor-kafka` (`--rm` removes it). The services create their topics in development.
2. Env values: see 5.2 (`NODE_ENV=development`, `BROKER_PROVIDER=kafka`, `AI_PROVIDER=mock`, the three keys, `JUTHOOR_DEV_PARTICIPANT=true` in the gateway file).
3. `npm run seed:dev` once (activity types), then in three terminals `npm run dev:activity`, `npm run dev:verification`,
   `npm run dev:gateway` (or `npm run build` once and the `start:*` scripts). Check `GET http://localhost:3000/api/health`
   (`activity` and `verification` up); the Flutter default `API_BASE_URL` already points at the gateway.

### 5.4 Run with Docker (T9)
Files: `backend/apps/<svc>/Dockerfile` (3), `backend/.dockerignore`, `backend/compose.yml` (production posture), `backend/compose.dev.yml` (local demo override), `backend/compose.test.yml` (CI/integration override), `backend/docker/**` (Kafka, Mongo, MinIO helper scripts and the container health check), `backend/scripts/dev-certs.sh`, `backend/scripts/compose-test-env.mjs`.
**Env file (owner creates it; agents may not write `.env*`):** one untracked file `backend/.env.compose` (ignored by `.gitignore` `.env.*`). Always pass it explicitly, because compose would otherwise read `backend/.env`, which is for host runs. Use `openssl rand -hex N` for every value. **Every password and secret must match `^[0-9a-f]{32,}$`** (lowercase hex, 32+ characters): the Kafka, Mongo and MinIO scripts refuse anything else, because these values end up in a connection string, a SCRAM spec or a JAAS line. `MINIO_ROOT_*` is the MinIO root identity (only minio, `minio-init`, `minio-users` get it); `STORAGE_ACCESS_KEY_ID`/`STORAGE_SECRET_ACCESS_KEY` is the scoped identity that only activity-service gets. The services receive only what `compose.yml` lists, never this whole file.
```
GATEWAY_SIGNING_KEY=<openssl rand -hex 32>
INTERNAL_SERVICE_KEY=<openssl rand -hex 32, different from the signing key>
LOCATION_ENCRYPTION_KEY=<openssl rand -hex 32>
MONGO_ACTIVITY_ROOT_PASSWORD=<openssl rand -hex 24>
MONGO_ACTIVITY_PASSWORD=<openssl rand -hex 24>
MONGO_VERIFICATION_ROOT_PASSWORD=<openssl rand -hex 24>
MONGO_VERIFICATION_PASSWORD=<openssl rand -hex 24>
MINIO_ROOT_USER=root<openssl rand -hex 6>
MINIO_ROOT_PASSWORD=<openssl rand -hex 24>
STORAGE_ACCESS_KEY_ID=juthoor<openssl rand -hex 6>
STORAGE_SECRET_ACCESS_KEY=<openssl rand -hex 24>
KAFKA_ADMIN_PASSWORD=<openssl rand -hex 24>
KAFKA_ACTIVITY_PASSWORD=<openssl rand -hex 24>
KAFKA_VERIFICATION_PASSWORD=<openssl rand -hex 24>
```
Files the owner creates (placeholders only, never real values): `backend/.env.compose.example` (the block above) and, for host runs, the existing `.env.example`, `.env.gateway.example`, `.env.activity.example`, `.env.verification.example` built from the table in 5.2 (T9 changes none of those).
**Run (production posture, `NODE_ENV=production`, TLS everywhere):**
1. `cd backend && docker compose --env-file .env.compose up -d --build --wait` (the first build compiles the Kafka client, about 2 minutes).
2. `docker compose --env-file .env.compose ps` shows every long-running container `healthy` (`certs-init`, `kafka-init`, `minio-init` are one-shots and end `Exited (0)`).
3. The gateway answers HTTPS on loopback only. Fetch the dev CA and call it: `docker compose --env-file .env.compose exec -T api-gateway cat /certs/ca.pem > /tmp/juthoor-ca.pem` then `curl --cacert /tmp/juthoor-ca.pem https://127.0.0.1:3000/api/health` returns `{"status":"ok","services":{"activity":"up","verification":"up"}}`.
4. Stop and delete everything (containers, volumes incl. the certificates and all data, networks): `docker compose --env-file .env.compose down -v`.
**Using the Flutter app locally (decision: a separate `compose.dev.yml` override):** production has no participant identity until login (FR-001) exists, and the dev participant and the catalogue seed are removed from the production image (ADR-0010), so with `compose.yml` alone every participant route answers 401 and the catalogue is empty. For local demos run `docker compose --env-file .env.compose -f compose.yml -f compose.dev.yml up -d --build --wait`: it builds the gateway and activity-service from the `runtime-dev` image target, sets `NODE_ENV=development` on those two, `JUTHOOR_DEV_PARTICIPANT=true` on the gateway, seeds the activity types, and serves the gateway as plain HTTP on `127.0.0.1:3000` so the default `API_BASE_URL` works (Android emulator `http://10.0.2.2:3000`; physical device `adb reverse tcp:3000 tcp:3000`). Internal links, Kafka SCRAM/ACLs, Mongo and MinIO stay TLS. It must never be deployed. `compose.test.yml` is layered on top of it for CI: `AI_PROVIDER=mock`, all data on tmpfs, and `node scripts/compose-test-env.mjs > "$RUNNER_TEMP/compose.test.env"` generates fresh secrets per run.
**CORS for the Flutter web app (opt-in, gateway only):** browsers block calls to another origin unless the gateway allows it. With `CORS_ALLOWED_ORIGINS` unset nothing changes (no CORS headers). With it set, `Origin` is compared as an exact string; a listed origin gets `Access-Control-Allow-Origin: <that origin>` (never `*`), `Vary: Origin` and `Access-Control-Expose-Headers: Retry-After` (the only response header the app reads); no `Allow-Credentials` (no cookies). A preflight (`OPTIONS` with `Access-Control-Request-Method`) is answered by the gateway itself before the throttle, the allowlist and the proxy, so it is never forwarded and never counted: `204` with `Allow-Methods: GET, POST` (the methods of the public route allowlist), `Allow-Headers: Content-Type, Idempotency-Key, Accept-Language` (what `activity_api.dart` sends) and `Max-Age: 600`; only for a path that is on the public allowlist, otherwise `404` with no allow headers (so `/internal/**` stays unreachable and unannounced). A preflight from an unlisted origin gets `403 cors.originNotAllowed`; a simple request from an unlisted origin is handled exactly as without CORS, just without CORS headers. `compose.dev.yml` sets `http://localhost:8080,http://127.0.0.1:8080` (run Flutter with `flutter run -d chrome --web-port 8080`); `compose.yml` leaves it unset. Host runs: add `CORS_ALLOWED_ORIGINS=http://localhost:8080,http://127.0.0.1:8080` to `backend/.env.gateway`. Limit: if the upstream response itself carries a `Vary` header the proxy's copy replaces the gateway's `Vary: Origin`; all participant responses are `Cache-Control: private`/`no-store`, so no shared cache serves them.
**T9 notes (done):**
- Only the gateway publishes a port (`127.0.0.1:3000`). Kafka, both MongoDBs, MinIO and the two services have no host ports; the `internal` network has no route to the internet, the gateway is also attached to a second network (`edge`) only so its port can be published.
- Images are pinned by digest: `node:24-trixie-slim` (build stage) and distroless `nodejs24-debian13` (runtime), `mongo:8` (wrapped by `docker/mongo/Dockerfile`), `apache/kafka` (wrapped by `docker/kafka/Dockerfile`; also used for `certs-init` and `kafka-init` because it ships `openssl`; same upstream digest as the int tests), `chainguard/minio` and `chainguard/minio-client` (same digest as the int tests). Containers run non-root with a read-only root filesystem, `cap_drop: ALL` and `no-new-privileges` (`certs-init` adds only CHOWN and FOWNER).
- Dockerfiles: `build` stage (toolchain, `npm ci` with `ignore-scripts`, `npm run build:native` for activity and verification), `dist-prod` (`build:prod`, `npm prune --omit=dev`), `dist-dev`, then `runtime` (default, production) or `runtime-dev`. The runtime image is distroless (no shell, npm or apt); it already ships libssl3, zlib, libzstd and libstdc++ for the Kafka binding and sharp. `HEALTHCHECK` runs `docker/healthcheck.mjs` (verifies the service's own certificate).
- TLS (5.1): `certs-init` runs `scripts/dev-certs.sh` once per volume: an ECDSA CA (its key is thrown away) and one certificate per hostname, each in its own folder mounted by subpath into that container only; keys are `0400` and owned by the uid that reads them. Server-auth TLS (no client certificates; mongod runs `--tlsAllowConnectionsWithoutCertificates`), TLS 1.2 minimum (Mongo disables 1.0/1.1; Kafka lists TLSv1.3,TLSv1.2).
- Kafka (section 7): one SASL_SSL listener (SCRAM-SHA-512); users `admin`, `activity-service`, `verification-service` are written when the data volume is first formatted (changing a password later needs `down -v`). `StandardAuthorizer` with deny by default, ACLs created by `kafka-init`: each service may Write+Describe its own topics and the `.dlq` of every topic it consumes, Read+Describe its subscribed topics and Read its own consumer group, nothing else. DLQs have 7-day retention and only `admin` can read them. Topics are created by `kafka-init`, so services run with `BROKER_CREATE_TOPICS=false`. The controller and inter-broker listeners are PLAINTEXT but bound to `127.0.0.1` inside the broker container, and `User:ANONYMOUS` is a super user for them; nothing outside that container can reach them.
- MongoDB: `--auth` with one `readWrite` user per service on its own database (init script `docker/mongo/create-user.js`) plus a root user used only by the image's init.
- MinIO: private bucket `evidence` created by `minio-init` (root credential). `minio-users` (image `docker/minio/Dockerfile`: pinned `chainguard/minio` plus the `mc` binary of the pinned `chainguard/minio-client`, because the mc image has no shell) creates ONE scoped user for activity-service with policy `docker/minio/policy-evidence-rw.json`: Get/Put/DeleteObject on `evidence/*` and ListBucket on `evidence` (needed: without it a missing photo answers 403 instead of 404 and the adapter would throw). Verified on the running stack: put/get/delete of `evidence/photos/*` allowed; create bucket, put bucket policy, delete bucket and writing to another bucket answer 403. MinIO still lets any user call ListBuckets, which returns only the buckets the user may access (`evidence`). The root credential never reaches activity-service. Console disabled.
- Outbound access: the `internal` network has no internet route, but the gateway is also attached to `edge` (a normal bridge, needed so the published port works), so the gateway container HAS outbound internet. Accepted: it makes no outbound call (its only upstreams are the two services), holds no database, broker or storage credentials, and runs non-root with a read-only root and no capabilities. Production egress filtering is a hosting concern (ADR-0009).
- Certificates are renewed by `certs-init` when any of them expires within 7 days (`openssl x509 -checkend 604800`); the job has only CAP_CHOWN and no network. Service folders are group-0 writable (0575) so the job can replace them; no service runs as gid 0.
- Image scan: `bash scripts/scan-images.sh` (from `backend/`; `SHOW=1` prints the findings tables, `UNFIXED=0` hides findings with no fix, exit code 1 when anything HIGH/CRITICAL is found, so T11 can gate on it, probably with `UNFIXED=0`). Socket-free: `docker save` writes each image to a temp tar and a digest-pinned `aquasec/trivy` container (run as your uid, read-only, no capabilities) reads it through a read-only bind mount; the Docker socket is never mounted and the tars are deleted at the end. It needs about 2x the largest image in free space in `/tmp` and downloads the vulnerability DBs.
- Scan results and the open items are in section 5.5.
- Known gaps: (1) production compose cannot seed the activity catalogue (the seed is dev-only and no admin catalogue exists, FR-007/008 out of scope); (2) the `certs` volume holds throwaway keys by design, production certificates come from the hosting platform (ADR-0009); (3) secrets are passed as environment variables, not Compose `secrets:` / `*_FILE` (follow-up); (4) the gateway image still installs all production dependencies (including the Kafka client, with its sources removed) because `package.json` is shared; follow-up: per-service dependency sets. No workspaces now.


### 5.5 Image scan results (T9, Trivy, 2026-12-03) and open items
HIGH/CRITICAL counts from `scripts/scan-images.sh` (OS packages plus bundled binaries and jars):
| Image | Before | After | Size before to after | What changed |
|---|---|---|---|---|
| `juthoor/api-gateway` | 38 / 1 | **2 / 0** | 477 to 346 MB | runtime base `node:24-slim` (Debian 12) to digest-pinned distroless `nodejs24-debian13` |
| `juthoor/activity-service` | 36 / 1 | **2 / 0** | 865 to 370 MB | same, plus Kafka build leftovers removed |
| `juthoor/verification-service` | 36 / 1 | **2 / 0** | 865 to 370 MB | same |
| `juthoor/kafka` (pinned apache/kafka 4.4.0 + `apk upgrade`, patched lz4-java 1.11.4 and snappy-java 1.1.10.9) | 20 / 1 | **0 / 0** | 731 MB | `docker/kafka/Dockerfile` |
| `juthoor/mongo` (pinned `mongo:8`, already the newest, minus gosu, mongo-tools and `/opt/js-yaml`) | 36 / 1 | **0 / 0** | n/a | `docker/mongo/Dockerfile` |
| `chainguard/minio`, `juthoor/minio-tools` | 0 / 0 | 0 / 0 | 236 MB | |
Candidates tried: `node:24-trixie-slim` (Debian 13) has MORE findings (70 / 0) than bookworm; `cgr.dev/chainguard/node` only offers Node 26 on the free tier (no `24` tag), so it was not used; `mongo:8.0` (8.0.38) has 35 / 1, the same bundled tools. The build stage is `node:24-trixie-slim` (pinned), the runtime is distroless, so the runtime has no shell, package manager or npm (the `HEALTHCHECK` is exec form `/nodejs/bin/node docker/healthcheck.mjs`; compose one-shots call `/nodejs/bin/node`).
**Left over (the only open findings), the three Node images, 2 HIGH each, both in `libssl3t64` 3.5.9-1~deb13u1:**
- CVE-2026-107494 (OpenSSL: denial of service via unbounded QUIC frame) and CVE-2026-124709 (OpenSSL: denial of service via memory leak in QUIC). Debian marks both `fix_deferred`: no fixed package exists yet, so nothing we build can include one. Both concern OpenSSL's QUIC implementation, which Node's HTTPS/TLS and librdkafka (TCP) do not use here; these images accept no QUIC traffic. Re-run `scripts/scan-images.sh` after the next distroless rebuild; a rebuild picks up the fix as soon as Debian ships it.
Two caveats: the Kafka and Mongo images are now local derived builds. `npm run test:int` keeps using the upstream Kafka and MinIO digests on purpose (it tests the client against the unmodified broker). The jar replacements download from Maven Central at build time, verified with pinned SHA-256 values that equal the SHA-1 Maven Central publishes. The scan gate for T11 is "no HIGH/CRITICAL except the listed `fix_deferred` entries" (`UNFIXED=0` hides them).

## 6. Testing
- **Unit (325):** move with their code; Jest `roots`/`collectCoverageFrom` → `apps/**`, `libs/**`; 80 % branch
  threshold unchanged (NFR-024). Specs touching cross-domain calls (`verification.service.spec.ts`,
  `activities.service.spec.ts`, `events.service.spec.ts`) are adapted to the new ports with equivalent
  assertions; new specs for outbox relay, consumers, gateway signing/resolver (allowed + denied, NFR-025), routing whitelist.
- **E2E (40):** `test/helpers/e2e.ts` `boot()` starts gateway + both services in one Jest process on random
  ports, wired by the in-memory bus; tests call the gateway URL — assertions unchanged.
- **Docker integration (new, `backend/test/integration/*.int-spec.ts`):** `docker compose -f compose.yml -f
  compose.test.yml up --wait` → submit via gateway → mock AI → poll until `accepted`; replay same
  Idempotency-Key → one record; stop verification-service → submit still 201, start → decided (NFR-020);
  restart verification mid-job → exactly one `ActivityAccepted` on the topic; `/internal` not reachable via gateway.
- **TLS (NFR-005):** unit — TLS config loader (missing/invalid files, `minVersion` TLSv1.2), production boot
  rejects plaintext Mongo URI / broker protocol / `http` storage endpoint / missing cert vars. Integration (all
  with TLS on, the full flow above must pass): plain HTTP to activity-service:3001 refused; TLS 1.1 handshake
  refused (`openssl s_client -tls1_1`); client with a foreign CA refused; Mongo without `tls=true` refused; Kafka
  has no PLAINTEXT listener; MinIO over `http` refused.
- **Rate limits (§3.1):** unit/e2e — participant over limit → 429 + `Retry-After`, under limit → passes;
  250 distinct participants from one IP not throttled; anonymous per-IP limit; `RATE_LIMIT_ENABLED=false`.
- **CI (Q-E8, Q-F6):** dedicated `ci:` PR adds `npm run test:e2e`, `npm audit --audit-level=high --omit=dev`
  (package-check condition 6) and a `docker-integration` job (compose up incl. `certs-init`, run
  `npm run test:int`, upload logs — never the certs volume — `compose down -v`). Hotspot `.github/**`.

## 7. Security (NFR-033)
Only the gateway is published; services/broker/DBs/storage on an internal network. Gateway-signed identity
(services reject unsigned/expired → 401). `/internal/**` requires `INTERNAL_SERVICE_KEY` (HMAC, per caller) and
is never routed. Broker SASL/SCRAM user per service with topic ACLs (produce own, consume subscribed); per-DB
Mongo users with `readWrite` on their DB only; MinIO user for activity-service only (verification gets bytes
via internal API). No coordinates anywhere on the wire or in events (FR-020 GPS deferred; `rules-2` accepts
manual location only); emirate only in the internal subject response (NFR-004, NFR-007). Logs: eventId,
activityId, codes only. AI stays mock in production (ADR-0012 boot check moves to verification-service).
TLS ≥ 1.2 on every internal link (NFR-005, decided Q-F4): §5.1.
T5/T9 broker notes: the adapter refuses to publish as any producer other than `BROKER_SELF_PRODUCER`, but that is app-level only.
T9 must add per-service SCRAM users and ACLs: produce on own topics **and on `<consumed topic>.dlq`**, consume only subscribed topics
with the service's group; in production topics are created by the platform (`BROKER_CREATE_TOPICS` defaults to false there). DLQ topics
hold raw messages (ids and codes only): set a retention period and restrict read ACLs to operators.
**T9 status (section 5.4):** per-service SCRAM users and ACLs (produce own topics and `<consumed>.dlq`, consume subscribed topics with own group, DLQ read only for `admin`, 7-day DLQ retention) and a MinIO user scoped to `evidence/*` Get/Put/Delete (+ ListBucket on `evidence`) are implemented in `compose.yml`; image scan results and leftovers are in section 5.5.

## 8. Future services (contracts only; not built)
| Service | Consumes | Publishes / note |
|---|---|---|
| Identity & User | — | `user.registered.v1`, `user.deleted.v1` (NFR-031 → every service anonymises); gateway verifies its tokens (FR-001) |
| Rewards | `activity.accepted.v1` (unique `activityId`, FR-032, FR-046) | `rewards.issued.v1` (FR-054 audit) |
| Environmental Impact | `activity.accepted.v1` | `impact.recorded.v1` (estimates, NFR-029) |
| Campaign & Challenge | `activity.accepted.v1` (credited once, FR-046) | `challenge.progressed.v1` |
| Community & Leaderboard | `rewards.issued.v1`, `impact.recorded.v1` | — (NFR-020: non-critical) |
| Notification | `activity.decided.v1`, `verification.deferred.v1` (FR-028 notify) | — |
| Payment | Future service only (owner, 2026-11-25, Q-F5); not in approved requirements (NFR-033 "where applicable"; Q-A3) — no contract | — |

## 9. Frontend
No Flutter code change: same paths/shapes; the gateway listens on 3000, so the default `API_BASE_URL`
(`activity_api.dart:36-43`) keeps working. New 429/503 codes fall back to the generic error message; a
localised text for them is optional later (en + ar, NFR-016).

## 10. Tasks and PR slices (all on branches from `feature`; < ~400 changed lines except pure renames)
| ID | Tag | Task | After | Parallel |
|---|---|---|---|---|
| T1 | [backend] | Move-only: `src/common`→`libs/common`, `src/modules/integration`→`libs/integration`; fix imports, Jest/tsconfig/ESLint/build paths; transitional `src/main.ts` still runs everything | owner approval (done) | — |
| T2 | [backend] | Move-only: activity → `apps/activity-service/src`, verification + audit → `apps/verification-service/src`; boundary lint rule (temporary allow-list for the T4 coupling) | T1 | with T13 |
| T13 | [backend] | **TLS (new):** `libs/common/tls` — load CA/cert/key from `TLS_*`, `minVersion: 'TLSv1.2'`, HTTPS server options + client agent factory, production plaintext boot rule + specs (no package) | T1 | with T2, T3 |
| T3 | [backend] | `libs/contracts` + `libs/messaging`: envelope, topics, `EventBus` port, in-memory adapter (ex `EventsService`), outbox relay + specs | T1 | with T2, T13, T6, T7 |
| T4a | [backend] | activity-service: embedded outbox on submit/decide, consumers for decided/deferred, internal subject/photo controller + service-key guard — **Status: done (local commit, PR pending; notes below)** | T2, T3 | with T4b |
| T4b | [backend] | verification-service: ports `SubjectSource`/`PhotoSource` (HTTP adapters **over HTTPS with the CA agent**), job outbox, drop `findWaiting`, narrow `buildAgentInput` type — **Status: done (local commit, PR pending; notes below)** | T2, T3, T13 | with T4a |
| T5 | [backend] | Kafka adapter on `@confluentinc/kafka-javascript` (package check ✔), topic bootstrap, DLQ; **`sasl_ssl` + `ssl.ca.location`** config — **Status: done (local, uncommitted; build-from-source note in §12)** | T3, T13 | with T4a/b |
| T6 | [backend] | api-gateway app: routing whitelist, streaming proxy (fixed target allowlist; **HTTPS upstream with CA**), identity signing + `GatewayParticipantResolver`, throttler (§3.1 config), request id, health (package check ✔ ×2) — **Status: done (Q-F8 values are engineering defaults)** | T1, T13 | with T3, T7 |
| T7 | [backend] | S3/MinIO `PhotoStorage` adapter selected by `STORAGE_PROVIDER`; `forcePathStyle`, **https endpoint + CA** (package check ✔). Note: a future sweep should remove orphaned `photos/*` keys left when a rollback delete fails | T1, T13 | with T3, T6 |
| T8 | [backend] | Per-service `main.ts`/root modules/config (**HTTPS listeners + TLS config validation**); remove transitional `src/main.ts`, `app.module.ts`; e2e harness via gateway (plaintext loopback) — **Status: done (local, uncommitted; notes below, env table §5.2, local run §5.3)** | T4a, T4b, T5, T6 | — |
| T9 | [backend] | Dockerfiles (confluent install script runs, condition 2), `compose.yml`, `compose.test.yml`, `.dockerignore`; **`scripts/dev-certs.sh`, `certs-init` service, `certs` volume, TLS flags for Kafka/Mongo/MinIO, `.gitignore certs/`** — **Status: done (local, uncommitted; run recipe §5.4, notes below)** | T7, T8 | — |
| T10 | [qa] | Docker integration suite + `test:int` script, **incl. TLS negative tests (§6)** and rate-limit tests | T9 | — |
| T11 | [ci] | e2e step (Q-E8) + docker-integration job (**fresh certs per run, `down -v`**) + `npm audit --audit-level=high --omit=dev` | T10 | — |
| T12 | [docs] | traceability prefixes, plan/ADR status, architecture.md + CLAUDE.md layout (`chore:` hotspot PR); ADR-0004/0006 status notes already recorded 2026-11-25 | T8 | with T9–T11 |

**T4a notes (done):** outbox entries are embedded `outbox[]` on the activity (`libs/messaging/mongo-outbox.ts`; partial
index `outbox.publishedAt` `$type: null`); the relay leases entries it takes (`OUTBOX_LOCK_MS`) so several instances do not
publish the same entry. `/internal/v1/**` is excluded from the `/api` prefix (`libs/common/http/global-prefix.ts`), is
`@Public()` only to skip the participant guard, and needs `x-juthoor-service-key` (`INTERNAL_SERVICE_KEY`, >= 32 chars).
`ActivityDecided` is still written with every decision because the e2e suite consumes it (plan section 2 defers it).
`markPending` never lets "retrying" overwrite "failedPermanently" (order-insensitive). `decide` re-reads the status
(bounded) when it loses to a concurrent `markPending`, and resolves the activity type before writing, so an accepted
activity always gets its `ActivityAccepted`. The in-memory bus rejects `publish` when a subscriber fails, so the relay
keeps the entry and retries; after `OUTBOX_MAX_ATTEMPTS` the entry is parked (`failedAt`, logged by eventId) and published
entries are purged after `OUTBOX_RETENTION_MS`. **Upgrade path:** `ActivitiesService.backfillSubmittedEvents` runs at every
boot and gives each waiting activity that has no outbox entry (created before the outbox) an `ActivitySubmitted` entry; a
verification job that already exists makes the republished event a no-op, so activity-service never reads the job
collection. New env: `INTERNAL_SERVICE_KEY`, `OUTBOX_POLL_MS` (500), `OUTBOX_BATCH_SIZE` (50), `OUTBOX_LOCK_MS` (10000),
`OUTBOX_MAX_ATTEMPTS` (10), `OUTBOX_RETENTION_MS` (24 h).

**T4b notes (done):** `SubjectSource`/`PhotoSource` have one `HttpActivitySource` adapter (node `http`/`https`, so the T13
CA agent applies; ids validated as 24-hex before they enter a URL; bounded bodies; stable `internal.*` codes) and an
`InMemoryActivitySource` for tests. The job's embedded outbox gets `VerificationDecided` in the same conditional update as
`result` (`recordDecision`: only while the claim is held and `result` is null) and `VerificationDeferred` in the same update
as `retryAt`/`exhaust`. A disabled worker still enqueues on `ActivitySubmitted` (unique job per activity); only enabled
workers attempt and sweep, and nothing is claimed before the process listens (no attempt or Deferred is spent on a startup
race). The internal client treats only a 404 carrying `activity.notFound` / `photo.notFound` as "does not exist"; any other
404 or error retries. `findWaiting` and `getForVerification` are gone; the temporary lint allow-list is deleted and
verification-service importing activity-service now fails lint. **Transitional single process:** without
`ACTIVITY_SERVICE_URL` the adapter calls this process's own HTTP server on `127.0.0.1` (port read per call, so the random
e2e port works); with it set (T8) it calls that https URL with the CA agent. Without `INTERNAL_SERVICE_KEY` one random key
per process is shared by both services. **(Superseded by T8: the single process, the own-loopback source and the random per-process key are gone; `INTERNAL_SERVICE_KEY` and `ACTIVITY_SERVICE_URL` are required in every environment, see the T8 notes.)** `RULES_VERSION` moved to `libs/contracts` so the audit keeps the applied version.

**T8 notes (done):** three entry points `apps/{api-gateway,activity-service,verification-service}/src/main.ts`, each built by a
`create<Service>App(env, overrides)` bootstrap (config checks first, then `NestFactory.create`) and a root module that imports only what
the service owns. Config problems are collected and reported together (`ServiceConfigError`, names only, never values). Every service
serves HTTPS when all of `TLS_CA_FILE/TLS_CERT_FILE/TLS_KEY_FILE` are set and **refuses plaintext when `NODE_ENV=production` or
`TLS_REQUIRED=true`** (`resolveServerTls`, T13); a partial TLS set always fails (so the gateway needs all three, not the CA alone). Production
also demands https `ACTIVITY_SERVICE_URL`/`VERIFICATION_SERVICE_URL`, `tls=true` (or `mongodb+srv`) in `MONGODB_URI`, and `ssl`/`sasl_ssl` for the
broker. `src/` is gone: the dev participant moved to `apps/api-gateway/src/dev`, the seed to `apps/activity-service/src/dev`; both are
loaded only under `NODE_ENV=development` (+ flag for the participant), and `npm run build:prod` deletes every `apps/*/src/dev` (ADR-0010).
- **Bus rule.** A running service accepts only `BROKER_PROVIDER=kafka` (no default: unset fails with a message naming the variable) and
  `BROKER_SELF_PRODUCER` must equal the service (`libs/messaging/standalone-broker.ts`). `memory` stays in `parseBrokerConfig` for unit
  tests and as `InMemoryEventBus`, but the only way to use it is the code argument `createXApp(env, { eventBus })`, used by
  `test/helpers/e2e.ts`; `main.ts` never passes it, no environment variable enables it, and `MessagingModule.forRoot` throws when an injected bus
  meets `NODE_ENV=production`. Each service defaults `BROKER_GROUP_ID` and `BROKER_SELF_PRODUCER` to its own name (any environment).
- **No transitional fallbacks.** `INTERNAL_SERVICE_KEY` (activity, verification), `GATEWAY_SIGNING_KEY` (gateway, activity) and
  `ACTIVITY_SERVICE_URL` (gateway, verification) are required in every environment; the ephemeral key and the own-loopback source are gone.
  Activity-service always binds the gateway-signature resolver (no dev participant there); verification-service has no participant routes
  and only `GET /health`. The gateway also needs `VERIFICATION_SERVICE_URL` (health only; `GET /api/health` now reports activity and verification).
- **Dev defaults** (`libs/common/config/service-env.ts`, only when `NODE_ENV=development`, only for unset variables): localhost service URLs,
  the per-service database (`juthoor_activity`, `juthoor_verification` on `127.0.0.1:27017`) and the broker `127.0.0.1:9092` plaintext.
  `PORT` (3000/3001/3002) and the broker identity default in every environment. **No secret, no `BROKER_PROVIDER`, no dev-participant flag
  ever has a default**; dev keys are random values the developer generates once (`openssl rand -hex 32`) and puts in each service env file.
- **e2e harness** (`test/helpers/e2e.ts`, `bootStack`): three Nest apps in the Jest process on random loopback ports, each with its own
  throwaway database (`juthoor_e2e_<hex>_a<n>` / `_v<n>`, dropped on close), one shared in-memory bus, rate limiting off by default; all
  scenarios go through the gateway (internal-API and signature checks call activity-service directly, as before).
- **Review hardening.** `NODE_ENV` must be exactly `development`, `test` or `production` in every service (unset or any other value fails the boot); the gateway refuses `RATE_LIMIT_ENABLED=false` in production; the validated env object reaches the modules through `ServiceEnvModule`/`SERVICE_ENV` (only the controller's upload-limit decorators still read `process.env`, at module load); each `main.ts` runs through `runService`, which prints one line and exits 1 on any start failure.
- Scripts: `start:gateway|activity|verification` run `dist/` (`--env-file-if-exists=.env` then `.env.<gateway|activity|verification>`),
  `dev:*` build first, `seed:dev` runs the built seed, `build` builds all three, `build:prod` strips the dev folders.

**Reuse map (content unchanged, path only):** `src/common/**`→`libs/common/**`; `src/modules/integration/**`→
`libs/integration/**`; `src/modules/activity/**`→`apps/activity-service/src/activity/**`;
`src/modules/verification/**` (agent, decide-outcome, retry-policy, job store, worker) and `src/modules/audit/**`
→`apps/verification-service/src/{verification,audit}/**`; `src/dev/**`→`apps/activity-service/src/dev/**`
(seed) and `apps/api-gateway/src/dev/**` (dev participant). Changed in place: `events.service.ts` (→ adapter),
`verification.service.ts` deps, `verification.module.ts` imports, `activities.service.ts` publish points,
`agent-input.ts` imports.

## 11. Owner decisions (2026-11-25) and open questions
Owner, verbatim: *"1. Approve Kafka, single node. 2. Approve NestJS API Gateway. 3. Approve S3-compatible MinIO
storage. 4. Approve Verification Service ownership of the audit log. 5. Enable internal TLS in accordance with
NFR-005. 6. Approve the proposed packages, subject to security and compatibility checks. 7. Verify the proposed
rate limits against the approved requirements before finalizing them. 8. Keep Payment Service as a future service
only. 9. Accept ADR-0013 and supersede ADR-0004. Proceed with the migration ... Keep sign-in outside the current
implementation scope. ... Keep the migration limited to Add an Activity and retain the existing PR approval gates."*
- OD-1 Kafka 4 KRaft single node — decided (Q-F1). OD-2 NestJS gateway — decided (Q-F2). OD-3 MinIO via
  `@aws-sdk/client-s3`, ADR-0006 superseded in part — decided (Q-F3). OD-4 audit in verification-service — decided.
  OD-5 internal TLS — decided (Q-F4), §5.1. OD-6 ADR-0013 accepted, ADR-0004 superseded, Q-A9 decided.
  OD-7 packages — approved subject to checks; checks passed (§12). Payment — future only (Q-F5).
- **Still open:** Q-F8 (owner confirms the engineering defaults in §3.1), Q-F9 (Redis throttler store before
  gateway scale-out), Q-F6 (CI runner budget), Q-F7 (`.env.example` per service).
  **Q-F9 also covers the services' signed-identity replay guard (T6):** it is in memory per service instance, so a shared
  replay store is needed before running more than one instance of any service that verifies gateway signatures
  (otherwise a captured request can be replayed once per instance within the 60 s window). Capacity: `GATEWAY_REPLAY_CAPACITY`.

## 12. Package checks (gate: before the first task adding each package)
security-reviewer, 2026-11-25: throwaway npm install with NestJS 12.6, `--ignore-scripts`, `npm audit` 0 vulnerabilities.
| Package | Version | License | Advisories | Compatibility | First task | Result |
|---|---|---|---|---|---|---|
| `@confluentinc/kafka-javascript` | 1.11.0 | MIT | 0 | Node ≥ 18, typed, KafkaJS-like API, TLS via librdkafka, prebuilt Node 24 win32-x64, linux x64/arm64 (glibc/musl), darwin; ~16 MB | T5 | **Approve with conditions** (chosen Kafka client) |
| `kafkajs` | 2.2.4 | — | — | no release since 2023, 419 open issues | — | Reject; `@nestjs/microservices` Kafka transport not used (needs kafkajs) |
| `@aws-sdk/client-s3` | 3.1177.0 | Apache-2.0 | 0 | MinIO with `forcePathStyle: true` + https endpoint | T7 | **Approve** |
| `http-proxy-middleware` | 4.2.2 | MIT | 0 | ESM-only; Express 5 via `app.use` | T6 | **Approve with conditions** |
| `@nestjs/throttler` | 6.8.0 | MIT | 0 | peer NestJS ^12; in-memory store per instance | T6 | **Approve with conditions** |
| `@nest-lab/throttler-storage-redis` | 1.2.0 | — | — | peer ≤ NestJS 11 | — | Reject for now; shared store → Q-F9 (not approved) |
| Dev CA / TLS | — | — | — | `node:crypto` / openssl image, no package | T13, T9 | n/a |
Conditions: (1) exact versions pinned in `package-lock.json`; (2) Confluent install script must run (or
`npm rebuild @confluentinc/kafka-javascript` after `npm ci --ignore-scripts`) — CI and Dockerfiles; (3) Kafka client
only behind the `libs/messaging` port (NFR-023), not the NestJS transport; (4) proxy: fixed target allowlist (no
request-derived targets, SSRF), `changeOrigin`, forwarded-header hygiene; (5) shared (Redis) throttler store before
more than one gateway instance (Q-F9); (6) `npm audit --audit-level=high --omit=dev` in CI (T11).
**T5 build decision (supersedes the install note in §4 and condition 2):** the prebuilt-binary download needs `tar` (node-pre-gyp), which
carries HIGH advisories (`tar <= 8.0.1`; `overrides: tar 8.1.0` fixes the audit but the prebuilt then failed to load), and the package's own
source mode downloads OpenSSL. So `backend/.npmrc` sets `ignore-scripts=true` (no dependency install script runs; nothing is downloaded or
unpacked) and `npm run build:native` (`scripts/build-native.mjs`) compiles the bundled librdkafka with `CKJS_LINKING=dynamic` against the
system OpenSSL/zlib/zstd (~40 s). It needs gcc/g++, make, python3 and openssl/zlib/zstd dev headers; SASL SCRAM/PLAIN and TLS need no
cyrus-sasl (GSSAPI is off). Run it after every `npm ci`; Dockerfiles (T9) need the toolchain in the build stage and `libssl3`, `zlib1g`,
`libzstd1` in the runtime stage. `package.json` also overrides `cross-spawn`, `glob`, `minimatch` (dev-only advisories) and `tar`.
The `cross-spawn`/`glob`/`minimatch`/`tar` overrides are outside the ranges the parents declare: re-check them (and drop them when parents catch up) on every dependency upgrade.
Gate: **passed** for the four approved packages. Any other new package (e.g. a Redis client) needs its own check.

## 13. Risks
Big-bang moves conflicting with teammates' branches (mitigate: move-only PRs first, announce freeze
window); Kafka memory/CI time; ESM + relative imports across `apps/`/`libs/` (lint-guarded); losing
exactly-once guarantees during T4 (mitigated by order-insensitive conditional updates + integration test);
NFR-002 30 s budget now includes relay + broker latency (poll interval ≤ 1 s); TLS handshakes on internal links
(mitigated by keep-alive agents and long-lived Kafka/Mongo connections); native Kafka client binary on dev machines.
