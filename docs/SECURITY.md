# Security and performance audit (self-review, 2026-11-25)

## Security controls in place
| Control | Implementation | Verified by |
|---|---|---|
| Secrets server-side only | Angel keys read from a mode-600 file; never sent to the browser, never logged; diagnostics output checked for secret values | `admin_test` "Credential exposure check" (PASS), `test_no_secrets_in_static_files` |
| Token hygiene | JWT, feed and refresh tokens stay in server memory; error messages pass through a scrubber that removes token-like strings | `test_scrub_removes_tokens` |
| Passwords | scrypt (N=2^14, r=8, p=1, 16-byte salt) | `test_register_login_logout` |
| Sessions | random 256-bit token in an HttpOnly, SameSite=Strict cookie (Secure behind HTTPS); only its SHA-256 is stored; 14-day expiry; logout deletes it; password reset revokes all sessions | tests |
| CSRF | non-GET API calls require `X-Requested-With: mws` (a browser can't add it cross-site without CORS, and CORS is not enabled) | `test_validation_and_csrf` |
| Login brute force | 10 failures per IP per 10 minutes, then HTTP 429 | code review |
| Account enumeration | forgot-password returns the same answer whether or not the email exists | code review |
| User data isolation | every user-owned query filters on `user_id`; tests cover read, update and delete across users | `test_user_isolation_docs_alerts_paper` |
| Feed entitlement | the platform feed is limited to admins; WebSocket fan-out checks the stream id per client; alerts and paper fills only consume ticks from a stream the user is entitled to | `test_non_admin_blocked...`, `test_price_alert_fires_once_on_cross` |
| WebSocket auth | session cookie plus same-origin check, otherwise closed with code 4401 | code review |
| Broker credentials | Fernet-encrypted with a server key (mode 600); validated by a real login before storing | code review |
| Live trading | off by default; preview → one-time 60 s token → typed exact phrase; duplicate client-id rejection; audit log; "accepted by broker", never "executed" | `test_live_trading_disabled_by_default` |
| Paper trading | tick-size, lot-size and quantity validation; duplicate client-id → 409; market orders rejected when the market is closed | `test_paper_validation` |
| Webhooks (SSRF) | https only, and the host must resolve to a public IP | code review (`notify.safe_url`) |
| Content Security Policy | `script-src 'self'`, no inline scripts, no third-party script hosts; `X-Frame-Options: DENY`; `nosniff` | response headers |
| XSS | all user text is escaped (`esc()`) before going into HTML | code review |
| Script sandbox | MWS Script runs as an interpreted AST with no eval or `Function`, in a Web Worker with a time limit and an operation budget; no DOM or network access | tests/js/script.test.mjs |
| Audit log | logins, failed logins, orders, alerts, admin actions, broker connect/disconnect | Admin → Audit log |

## Residual risks / to do before public launch
- Add an external penetration test and dependency scanning (pip-audit) in CI.
- Rate limiting is per process (in-memory); behind several workers, move it to Redis.
- Email verification is recorded but not enforced for login. Enforce it once SMTP is configured.
- `data/app_secret.key` sits on the same disk as the DB. In production use a KMS or a secret manager.
- The local test admin in `data/LOCAL_ADMIN.txt` must be removed or its password changed before any exposure.

## Performance
- Rendering: canvas with devicePixelRatio scaling. Only visible bars are drawn. Redraws are coalesced into one
  `requestAnimationFrame`. The crosshair is drawn on a separate overlay canvas, so moving the mouse doesn't
  repaint the chart.
- Ticks: server batching every 200 ms; the browser updates only changed watchlist cells and the last candle.
- History: SQLite candle cache with coverage ranges, so repeat loads make no API calls. Lazy loading of older
  bars on scroll-left.
- Measured locally: see the "Performance tests" rows in docs/ACCEPTANCE.md.
