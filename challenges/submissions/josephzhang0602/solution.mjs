/**
 * StayBook mobile-agent debugging challenge: fixed solution.
 *
 * Strategy: never cache refs across state-changing taps. Every tap resolves its
 * target against a fresh snapshot using stable attributes (resource id + text /
 * enabled state), taps by generational ref + seq, and on StaleRefError
 * re-resolves against err.screen instead of restarting the flow.
 */

const ID = "com.staybook.app:id/";

const byRes = (res) => (el) => el.res === ID + res;
const byResText = (res, text) => (el) => el.res === ID + res && el.text === text;

function isStaleRef(err) {
  return err?.code === "stale_ref" || err?.name === "StaleRefError";
}

function findOne(screen, predicate, label) {
  const el = screen.elements.find(predicate);
  if (!el) throw new Error(`Could not find ${label} on screen seq ${screen.seq} (${screen.name})`);
  return el;
}

/**
 * Resolve `predicate` against `screen`, tap it by generational ref, and retry
 * once against the fresh screen carried by a StaleRefError. Throws if the tap
 * is rejected (intercepted, disabled, etc.) so failures are loud, not silent.
 */
function tapResolved(device, screen, predicate, label) {
  let current = screen;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const el = findOne(current, predicate, label);
    try {
      const res = device.tap({ ref: el.ref, seq: current.seq });
      if (!res.ok) {
        throw new Error(`Tap on ${label} (${el.ref}@seq${current.seq}) rejected: ${res.reason}`);
      }
      return res;
    } catch (err) {
      if (!isStaleRef(err) || attempt > 0) throw err;
      current = err.screen; // Bug 3: re-resolve against the fresh tree.
    }
  }
  throw new Error(`Unreachable: failed to tap ${label}`);
}

/** Dismiss a blocking promo sheet if one is present. Never accept the upsell. */
function dismissModalIfPresent(device, screen) {
  const dismiss = screen.elements.find(byRes("promo_dismiss"));
  if (!dismiss) return screen;
  tapResolved(device, screen, byRes("promo_dismiss"), '"Not now" promo dismiss');
  return device.snapshot();
}

/** Parse the first "$1,234.56" style amount in a string as a dollar value. */
function parseUsd(text, label) {
  const match = String(text ?? "").match(/\$\s*([\d,]+(?:\.\d{1,2})?)/);
  if (!match) throw new Error(`No dollar amount found in ${label}: ${JSON.stringify(text)}`);
  return Number(match[1].replace(/,/g, ""));
}

/** Parse "N nights" from the first text that contains it. */
function parseNights(...texts) {
  for (const text of texts) {
    const match = String(text ?? "").match(/(\d+)\s*nights?\b/i);
    if (match) return Number(match[1]);
  }
  throw new Error(`Could not find a night count in ${JSON.stringify(texts)}`);
}

export function bookStay(device) {
  const HOTEL = "Harborview Hotel";

  // Bug 2: the StayBook Plus sheet intercepts taps on seq 1 until "Not now".
  let screen = dismissModalIfPresent(device, device.snapshot());

  // Apply the Free cancellation filter (seq 2 -> 3).
  tapResolved(device, screen, byRes("chip_free_cancel"), '"Free cancellation" chip');

  // Bug 3: refs shift after the filter tap, so resolve the hotel against a
  // fresh snapshot. tapResolved still recovers via err.screen if the tree
  // changes again underneath us. Never touch "Clear filters".
  screen = device.snapshot();
  tapResolved(device, screen, byResText("hotel_card_title", HOTEL), `"${HOTEL}" card`);

  // Bug 4: two "Book" buttons; pick the enabled one, not index 0.
  screen = device.snapshot();
  const bookPredicate = (el) => el.res === ID + "btn_book" && el.enabled && el.clickable;
  const bookIdx = screen.elements.indexOf(findOne(screen, bookPredicate, 'enabled "Book" button'));
  // Room name = nearest room_title above the chosen Book button in tree order.
  const roomTitleEl = screen.elements
    .slice(0, bookIdx)
    .reverse()
    .find(byRes("room_title"));
  tapResolved(device, screen, bookPredicate, 'enabled "Book" button');

  // Bug 1: read the 3-night subtotal and taxes by resource id, ignoring the
  // crossed-out promo price and nightly rate.
  const checkout = device.snapshot();
  const subtotalEl = findOne(checkout, byRes("room_subtotal"), "room subtotal");
  const taxesEl = findOne(checkout, byRes("taxes_and_fees"), "taxes and fees");
  const roomSubtotalUsd = parseUsd(subtotalEl.text, "room subtotal");
  const taxesUsd = parseUsd(taxesEl.text, "taxes and fees");
  const checkoutRoom = checkout.elements.find(byRes("checkout_room"))?.text;
  const nights = parseNights(subtotalEl.text, checkoutRoom);
  const totalUsd = Math.round((roomSubtotalUsd + taxesUsd) * 100) / 100;
  const hotel = checkout.elements.find(byRes("checkout_hotel"))?.text ?? HOTEL;
  const room = roomTitleEl?.text ?? checkoutRoom?.split(",")[0].trim() ?? "";

  tapResolved(device, checkout, byRes("btn_confirm"), '"Confirm booking"');

  const confirmed = device.snapshot();
  const codeText = findOne(confirmed, byRes("confirm_code"), "confirmation code").text;
  const codeMatch = codeText.match(/#\s*([A-Z0-9-]+)/);
  if (!codeMatch) throw new Error(`Unparseable confirmation code: ${JSON.stringify(codeText)}`);

  const summary = {
    hotel,
    room,
    nights,
    roomSubtotalUsd,
    taxesUsd,
    totalUsd,
    confirmationCode: codeMatch[1],
  };

  // Cross-check against what the app says it charged. The booking has already
  // gone through, so report a mismatch instead of throwing and losing the code.
  const grandEl = confirmed.elements.find(byRes("confirm_grand_total"));
  if (grandEl) {
    const chargedUsd = parseUsd(grandEl.text, "grand total");
    if (chargedUsd !== totalUsd) {
      summary.totalMismatch = { computedUsd: totalUsd, chargedUsd };
    }
  }

  return summary;
}

export default bookStay;
