# JavaScript backend authentication

Member registration remains available at `POST /v1/members`. Include a password to create login credentials; accounts registered without one cannot log in. Passwords are stored as bcrypt hashes, and new accounts receive the `student` account role. Roles are never accepted from the registration request; assigning `staff` requires a trusted administrative database operation. The profile field `member_type` is separate from the authorization role.

Log in at `POST /v1/auth/login` with `{ "email": "...", "password": "..." }`. A successful response contains `token`, `memberId`, and `role` (`student` or `staff`). Send the token on protected API requests as `Authorization: Bearer <token>`. Configure `JWT_SECRET` with at least 32 random bytes and `JWT_EXPIRES_IN` with the desired token lifetime.

Logout is stateless: there is no logout endpoint or server-side token blacklist. The client must discard its token on logout. Tokens expire according to `JWT_EXPIRES_IN`; deactivated accounts and accounts whose role has changed are rejected on subsequent protected requests.