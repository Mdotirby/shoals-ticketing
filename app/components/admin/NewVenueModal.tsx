"use client";

/** Adding a room a show can play in, from the event or the offer. */

import { useState } from "react";
import { Button, Field, Modal } from "@/app/components/admin/ui";
import { splitAddress } from "@/lib/venues/newVenue";

export type CreatedVenue = {
  id: string;
  name: string;
  full_address: string | null;
  contact_name: string | null;
  phone: string | null;
};

export type NewVenueStart = {
  name?: string;
  address?: string;
  phone?: string;
  ticketingFee?: number;
  facilityFee?: number;
  /** As a rate: 0.095. */
  taxRate?: number;
  taxMethod?: "multiplier" | "divisor";
};

const asText = (n: number | undefined) => (n === undefined || n === null || Number.isNaN(n) ? "" : String(n));

export default function NewVenueModal({
  start = {},
  onClose,
  onCreated,
}: {
  start?: NewVenueStart;
  onClose: () => void;
  onCreated: (venue: CreatedVenue) => void;
}) {
  const addr = splitAddress(start.address);
  const [f, setF] = useState({
    name: start.name ?? "",
    street: addr.street,
    city: addr.city,
    state: addr.state,
    zip: addr.zip,
    phone: start.phone ?? "",
    capacity: "",
    ticketingFee: asText(start.ticketingFee),
    facilityFee: asText(start.facilityFee),
    taxPercent: start.taxRate !== undefined ? asText(Math.round(start.taxRate * 10000) / 100) : "",
    taxMethod: start.taxMethod ?? "multiplier",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    setSaving(true); setError("");
    try {
      const res = await fetch("/api/event-venues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(f),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || "Couldn't add the venue.");
      onCreated(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the venue.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title="New venue"
      sub="A room a show can play in. Its fees and tax are what buyers pay at checkout."
      onClose={() => !saving && onClose()}
      width={620}
      footer={
        <>
          <span className="filter-spacer" />
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={saving || !f.name.trim()}>{saving ? "Adding…" : "Add venue"}</Button>
        </>
      }
    >
      <div className="ofb-send">
        <Field label="Name"><input autoFocus value={f.name} onChange={set("name")} placeholder="Flobama Music Hall" /></Field>
        <Field label="Street"><input value={f.street} onChange={set("street")} placeholder="311 N Court Street" /></Field>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr) minmax(0,1fr)", gap: 10 }}>
          <Field label="City"><input value={f.city} onChange={set("city")} /></Field>
          <Field label="State"><input value={f.state} onChange={set("state")} maxLength={2} placeholder="AL" /></Field>
          <Field label="ZIP"><input value={f.zip} onChange={set("zip")} inputMode="numeric" /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 10 }}>
          <Field label="Phone"><input type="tel" value={f.phone} onChange={set("phone")} /></Field>
          <Field label="Capacity"><input value={f.capacity} onChange={set("capacity")} inputMode="numeric" placeholder="Optional" /></Field>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0,1fr))", gap: 10 }}>
          <Field label="Service fee per ticket ($)"><input value={f.ticketingFee} onChange={set("ticketingFee")} inputMode="decimal" placeholder="0.00" /></Field>
          <Field label="Facility fee per ticket ($)"><input value={f.facilityFee} onChange={set("facilityFee")} inputMode="decimal" placeholder="0.00" /></Field>
          <Field label="Sales tax (%)"><input value={f.taxPercent} onChange={set("taxPercent")} inputMode="decimal" placeholder="9.5" /></Field>
          <Field label="Tax">
            <select value={f.taxMethod} onChange={set("taxMethod")}>
              <option value="multiplier">Added on top of the ticket</option>
              <option value="divisor">Included in the ticket price</option>
            </select>
          </Field>
        </div>
        {error && <div className="ofb-banner ofb-banner--bad">{error}</div>}
      </div>
    </Modal>
  );
}
