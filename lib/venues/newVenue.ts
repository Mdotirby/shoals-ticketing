/**
 * A new room a show can play in (event_venues). Its fees and tax decide what a
 * buyer pays at checkout, so they're asked for, never guessed.
 */

export type NewVenueInput = {
  name?: unknown;
  street?: unknown;
  city?: unknown;
  state?: unknown;
  zip?: unknown;
  phone?: unknown;
  capacity?: unknown;
  ticketingFee?: unknown;
  facilityFee?: unknown;
  /** A percentage, as typed: 9.5 for 9.5%. */
  taxPercent?: unknown;
  taxMethod?: unknown;
};

const text = (v: unknown) => String(v ?? "").trim();
const money = (v: unknown) => {
  const t = text(v);
  if (!t) return 0;
  const n = Number(t.replace(/[$,]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
};

/** The event_venues row, or why it can't be saved. */
export function newVenueRow(input: NewVenueInput) {
  const name = text(input.name);
  if (!name) return { error: "Give the venue a name." };

  const ticketing_fee = money(input.ticketingFee);
  const facility_fee = money(input.facilityFee);
  if (Number.isNaN(ticketing_fee) || Number.isNaN(facility_fee)) return { error: "Fees are dollar amounts, 0 or more." };

  const taxPercent = money(input.taxPercent);
  if (Number.isNaN(taxPercent) || taxPercent > 25) return { error: "Tax is a percentage between 0 and 25." };

  const tax_method = input.taxMethod === "divisor" ? "divisor" : "multiplier";
  const capacity = text(input.capacity) ? Math.floor(Number(text(input.capacity))) : null;
  if (capacity !== null && (!Number.isFinite(capacity) || capacity < 0)) return { error: "Capacity is a whole number." };

  const street = text(input.street) || null;
  const city = text(input.city) || null;
  const state = text(input.state).toUpperCase() || null;
  const zip = text(input.zip) || null;
  const full_address = [street, city, [state, zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;

  return {
    row: {
      name,
      address_street: street,
      address_city: city,
      address_state: state,
      address_zip: zip,
      full_address,
      phone: text(input.phone) || null,
      capacity,
      ticketing_fee,
      facility_fee,
      tax_rate: Math.round(taxPercent * 10) / 1000,
      tax_method,
    },
  };
}

/** "311 N Court Street, Florence, AL 35630" into its parts, best effort, to start the form. */
export function splitAddress(full: string | null | undefined) {
  const parts = String(full ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const last = parts.length >= 3 ? parts[parts.length - 1] : "";
  const m = last.match(/^([A-Za-z]{2})\s*(\d{5}(?:-\d{4})?)?$/);
  if (parts.length >= 3 && m) {
    return { street: parts.slice(0, -2).join(", "), city: parts[parts.length - 2], state: m[1].toUpperCase(), zip: m[2] ?? "" };
  }
  return { street: parts.join(", "), city: "", state: "", zip: "" };
}
