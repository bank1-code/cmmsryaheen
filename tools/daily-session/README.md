# Daily user-session boundary

- User sessions end at 03:00 Asia/Riyadh (00:00 UTC), independently of server host timezone and without a database cron or user-session table.
- New JWTs contain an issued-at claim and expire by the next boundary. Old JWTs without that claim require one new login after deployment. The shared SDK protects tRPC and authenticated HTTP/file routes alike.
- The single `DailySessionBoundary` React component must be mounted below the tRPC and QueryClient providers. It rechecks at the boundary and on focus/visibility/connectivity return; temporary dependency/network failures retain established authentication recovery behavior. Server-confirmed expiration clears cached data and returns to login.
- Actual login telemetry is best effort, enabled only by `SYSTEM_USAGE_TRACKING_ENABLED=true`; it is recorded after successful local/OAuth sign-in, never by session polls. The OAuth sign-in recorder runs in its detached promise callback; its errors cannot block the main redirect.

Validation: `node tools/daily-session/run.mjs` passed 42 isolated tests (24 cutoff/JWT, 12 client timer/recovery, 3 production login/cookie-flow cases, 3 existing authentication recovery cases). They mock environment and database modules, use a fake clock and real JWT signatures, and make no live requests. `node server/tests/auth-session-stability.node.mjs` passed the existing session-stability regression.
