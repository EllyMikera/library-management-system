# JavaScript backend authentication

Member registration remains available at `POST /v1/members`. Include a password to create login credentials; accounts registered without one cannot log in. Passwords are stored as bcrypt hashes, and new accounts receive the `member` role. Roles are never accepted from the registration request.

Log in at `POST /v1/auth/login` with `{ "email": "...", "password": "..." }`. A successful response contains `token`, `memberId`, and `role`. Send the token on protected API requests as `Authorization: Bearer <token>`. Configure `JWT_SECRET` with a strong secret and `JWT_EXPIRES_IN` with the desired token lifetime.