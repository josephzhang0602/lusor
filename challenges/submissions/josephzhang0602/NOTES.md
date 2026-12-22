# StayBook mobile-agent debug: notes

Verify: `node challenges/mobile-agent-debug/check.mjs challenges/submissions/<handle>/solution.mjs`

The common root cause behind bugs 2 to 4 is that the starter resolves targets once, by display text, and then trusts those refs. The fix is a single `tapResolved(device, screen, predicate)` helper. It resolves each target from stable attributes (resource id, plus text or `enabled`) on the current screen, taps by `{ ref, seq }`, retries once against `err.screen` on `StaleRefError`, and throws on any rejected tap (`ok: false`) so a failure can't pass silently.

## 1. Wrong stay total
- **Cause:** `parseFirstDollarAmount` returned the first `$` in tree order, which is the crossed-out promo price `$645`. Taxes were hardcoded to `0`.
- **Fix:** Read `room_subtotal` and `taxes_and_fees` by resource id, parse each amount (commas tolerated), and set `total = subtotal + taxes`. The agent also parses `nights` from the subtotal text, and checks the computed total against `confirm_grand_total` on the confirmation screen.

## 2. Promo modal intercepts taps
- **Cause:** On seq 1, `modalOpen` is true, so every tap except the modal's own buttons comes back `intercepted`. The starter never checked the tap result.
- **Fix:** If `promo_dismiss` ("Not now") is on the screen, tap it before anything else, then take a new snapshot. The agent never taps `promo_accept` ("Join Plus").

## 3. StaleRefError after the filter chip
- **Cause:** Tapping the chip advances seq 2 → 3 and Harborview moves from `e6` to `e5`. The starter reused the cached `e6@seq2`.
- **Fix:** `tapResolved` catches `err.code === "stale_ref"` and re-resolves the hotel by `res=hotel_card_title` and `text` against `err.screen`, then taps the fresh ref with the fresh seq. The solution passes the old screen on purpose to exercise this recovery path. It never taps "Clear filters" or re-taps the chip, so the flow doesn't restart. In the shifted fixture an inserted banner moves the hotel's ref again, and resolving by attribute handles that.

## 4. Two "Book" buttons
- **Cause:** The starter took the first `text === "Book"`, which is index 0, the disabled sold-out Standard Queen.
- **Fix:** Select `btn_book` with `enabled && clickable`. The room name comes from the nearest `room_title` above that button in tree order, so the result reflects the room actually booked rather than a hardcoded string.
