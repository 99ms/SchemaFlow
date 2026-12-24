# Security policy

Report vulnerabilities privately through the repository host’s private reporting feature when configured, or contact the operator of the affected installation directly. Include the affected version, minimal reproduction, expected impact, and suitable test data. Remove credentials, session values, and private database definitions from reports.

## Application boundaries

- Passwords use Argon2id. Browser sessions use random opaque tokens, stored as digests on the server. Cookies are HTTP-only, SameSite Lax, and Secure by default. Sessions expire after seven days. Password changes revoke existing sessions.
- Mutations require a configured Origin and a session-bound CSRF token. Registration and login require the configured Origin and a custom header. CORS uses an explicit origin list.
- Owned projects are selected by project ID and authenticated owner. Snapshot reads also require the matching project.
- Authentication is rate-limited per client address in a single application process. A public deployment should enforce a shared limit at its ingress as well if it runs multiple replicas.
- SQL import is bounded and parsed as text. Generated SQL is text for manual review. Application database access uses SQLAlchemy against the configured application datastore.
- JSON and SQL are parsed server-side and displayed as text. Default and CHECK expressions must pass a bounded SQLGlot AST allowlist before generation.

## Installation

Keep SchemaFlow behind HTTPS for shared access. Set `COOKIE_SECURE=true` and set `ALLOWED_ORIGINS` to the public HTTPS origin. Use a unique PostgreSQL password and restrict access to the application database. Protect project backups as sensitive data. Review generated SQL and rehearse against representative data before execution.
