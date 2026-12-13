# JavaScript backend authentication

Member registration remains available at `POST /v1/members`. Include a password to create login credentials; accounts registered without one cannot log in. Passwords are stored as bcrypt hashes, and new accounts receive the `student` account role. Roles are never accepted from the registration request; assigning `staff` requires a trusted administrative database operation. The profile field `member_type` is separate from the authorization role.

Log in at `POST /v1/auth/login` with `{ "email": "...", "password": "..." }`. A successful response follows the standard envelope: `{ "success": true, "message": "Login successful", "data": { "token": "...", "member_id": 7, "role": "student" } }` (`role` is `student` or `staff`). Send the token on protected API requests as `Authorization: Bearer <token>`. Configure `JWT_SECRET` with at least 32 random bytes and `JWT_EXPIRES_IN` with the desired token lifetime.

Logout is stateless: there is no logout endpoint or server-side token blacklist. The client must discard its token on logout. Tokens expire according to `JWT_EXPIRES_IN`; deactivated accounts and accounts whose role has changed are rejected on subsequent protected requests.

## CORS and readiness

Set `CORS_ORIGINS` to a comma-separated list of exact browser origins, for example `https://library.example.ac.ke,https://staff.example.ac.ke`. Each entry includes the scheme and host, with an optional port; do not include a path or trailing slash. The repository does not establish a production frontend URL, so configure this value when the deployment origin is known. In production, an empty list allows no browser origins. In development, `http://localhost` and `http://127.0.0.1` origins remain available on local ports. Requests without an `Origin` header continue to work.

`GET /health/ready` performs a read-only check for the application's required core tables. It returns 503 when the database is unreachable or the required schema is missing. M-Pesa payment tables are excluded because payment integration is optional.

## Request rate limits and reverse proxies

Login and public student-verification limits are held in this Node.js process and keyed by Express's client IP. This repository's `npm start` deployment runs one API process, so the local counters are suitable for the university demonstration. Each process has independent counters; if the API is later run on multiple instances, the effective limit applies separately to each instance.

Express proxy trust is disabled unless `TRUSTED_PROXY_IPS` is configured. Set it to a comma-separated list of exact IPv4 or IPv6 addresses for the reverse proxy that connects directly to Node, for example `127.0.0.1` or `10.0.0.8,2001:db8::8`. Do not use `*`, hop counts, or client-controlled addresses. The proxy must overwrite or safely append `X-Forwarded-For`; direct requests from other addresses continue to use their socket IP, so spoofed forwarded headers do not change the rate-limit key.

## Second demo dataset (local development only)

From this backend directory, run:

```bash
npm run seed:demo2
```

The script independently adds DEMO2-prefixed catalogue, member, loan, reservation, and fine records. It never deletes records and is safe to rerun. It skips existing conflicting records, and resets the password only for an exact active DEMO2 member identity managed by this script. It refuses any environment other than development and any database other than `library_management`. It creates no notification rows because an external worker could consume pending records, and creates no M-Pesa payment records.

All 8 demo students and 3 demo staff accounts use the password `12345678`. Each credential is bcrypt-hashed with the same cost configuration as member registration, including when exact DEMO2 credentials are reset on rerun. These shared credentials are for local testing and presentation only; never run or use them in production.

The script also verifies that the active `member_credentials.account_role` column supports `student` and `staff`. If an older database still has retired role values, it stops before writing any rows; it does not apply migrations.

| Role | Registration number | Login email |
|---|---|---|
| student | `DEMO2-ST-001` | `amina.wambui@example.com` |
| student | `DEMO2-ST-002` | `brian.ouma@example.com` |
| student | `DEMO2-ST-003` | `caroline.kiptoo@example.com` |
| student | `DEMO2-ST-004` | `dennis.kamau@example.com` |
| student | `DEMO2-ST-005` | `esther.odhiambo@example.com` |
| student | `DEMO2-ST-006` | `felix.ruto@example.com` |
| student | `DEMO2-ST-007` | `grace.njoroge@example.com` |
| student | `DEMO2-ST-008` | `hassan.mohamed@example.com` |
| staff | `DEMO2-SF-001` | `irene.mokaya@example.com` |
| staff | `DEMO2-SF-002` | `james.cheruiyot@example.com` |
| staff | `DEMO2-SF-003` | `lucy.nyaboke@example.com` |
