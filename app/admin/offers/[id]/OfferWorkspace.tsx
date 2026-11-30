"use client";

import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTabParam } from "@/lib/admin/useTabParam";
import { getCookie } from "@/lib/cookies";
import type { ArtistOffer, ShowLineupItem, TicketScalingRow, ExpenseItem, VariableExpenseItem } from "@/lib/types/offer";
import type { Venue } from "@/lib/types/venue";
import type { Contract } from "@/lib/types/contract";
import { exportContractPDF } from "@/lib/pdf/contract-pdf";
import { formatPhoneNumber } from "@/lib/formatPhone";
import DealLabPanel from "@/app/components/deal-lab/DealLabPanel";
import { rateLabel } from "@/lib/fees/rates";
import { Button, Card, Eyebrow, Field, Modal, PageHeader, StatusBadge, fmtUSD } from "@/app/components/admin/ui";
import { OPERATORS } from "@/lib/operators";
import { agentRecipients } from "@/lib/email/recipients";
import { defaultAgentMessage, offerSubject, offersAddress } from "@/lib/offers/agentEmail";
import { guaranteeInExpenses as guaranteeIsExpense, walkoutAt, type WalkoutBasis } from "@/lib/offers/walkout";
import { offTopNames, withDoorDefaults } from "@/lib/offers/door";
import { artistFacPerTicket, withArtistFac } from "@/lib/offers/facilityShare";
import { syncTalentLine, TALENT_LINE } from "@/lib/offers/defaults";
import OfferRail from "../_parts/OfferRail";
import NewVenueModal from "@/app/components/admin/NewVenueModal";
import { offerTotals } from "@/lib/offers/totals";
import { cardSurchargeExact, CARD_EXPENSE_NAME } from "@/lib/offers/cardExpense";

/**
 * Deal lab — the mockup's four levers (offers.dc.html): move one, read the
 * venue's net at the bottom. The arithmetic is lib/offers/walkout.ts, the same
 * function the rail and the settlement use, so a scenario here and a walkout
 * there can't disagree.
 *
 * Nothing here writes to the offer until "Copy to the offer" is pressed.
 */
function DealLevers({
  basis,
  faceTier,
  onCopy,
}: {
  basis: WalkoutBasis;
  faceTier: { netPrice: number; sellable: number } | null;
  onCopy: (patch: { guarantee?: number; backendPct?: number; facePrice?: number }) => void;
}) {
  const [guarantee, setGuarantee] = useState(basis.guarantee);
  const [backendPct, setBackendPct] = useState(basis.backendPct);
  const [face, setFace] = useState(faceTier?.netPrice ?? 0);
  const [costs, setCosts] = useState(basis.totalFixed + basis.totalVariable);
  const [share, setShare] = useState(1);

  const asWritten = walkoutAt(share, basis);
  // A face-price move changes net receipts by the tier's own quantity.
  const faceDelta = faceTier ? (face - faceTier.netPrice) * faceTier.sellable : 0;
  const lab = walkoutAt(share, {
    ...basis,
    netPotential: basis.netPotential + faceDelta,
    guarantee,
    backendPct,
    totalFixed: Math.max(0, costs - basis.totalVariable),
  });
  const delta = lab.venue - asWritten.venue;
  const money = (n: number) => fmtUSD(n, { cents: false });

  const levers: Array<{ label: string; value: string; note: string; input: React.ReactNode }> = [
    {
      label: "Guarantee",
      value: money(guarantee),
      note: "What the artist is promised before any split",
      input: <input type="range" min={0} max={Math.max(5000, Math.round(basis.guarantee * 3))} step={100} value={guarantee} onChange={(e) => setGuarantee(Number(e.target.value))} />,
    },
    {
      label: "Artist split after costs",
      value: `${backendPct}%`,
      note: "Backend percentage on net after expenses",
      input: <input type="range" min={0} max={100} step={1} value={backendPct} onChange={(e) => setBackendPct(Number(e.target.value))} />,
    },
    {
      label: "Face price — first tier",
      value: faceTier ? fmtUSD(face) : "—",
      note: faceTier ? `${faceTier.sellable.toLocaleString()} seats at this price` : "no tiers on the offer yet",
      input: <input type="range" min={0} max={Math.max(50, Math.round((faceTier?.netPrice ?? 0) * 3))} step={1} value={face} disabled={!faceTier} onChange={(e) => setFace(Number(e.target.value))} />,
    },
    {
      label: "Show costs",
      value: money(costs),
      note: "Fixed plus variable at sellout",
      input: <input type="range" min={0} max={Math.max(10000, Math.round((basis.totalFixed + basis.totalVariable) * 3))} step={100} value={costs} onChange={(e) => setCosts(Number(e.target.value))} />,
    },
  ];

  return (
    <Card>
      <div className="ofb-card-head">
        <Eyebrow>Deal lab — move one lever</Eyebrow>
        <span className="filter-spacer" />
        <label className="ofl-share">
          against
          <input type="range" min={0.3} max={1} step={0.01} value={share} onChange={(e) => setShare(Number(e.target.value))} />
          {Math.round(share * 100)}% sell-through
        </label>
      </div>

      <div className="ofl">
        {levers.map((l) => (
          <div key={l.label} className="ofl-row">
            <div className="ofl-head">
              <span className="ofl-label">{l.label}</span>
              <span className="ofl-value">{l.value}</span>
            </div>
            {l.input}
            <div className="ofl-note">{l.note}</div>
          </div>
        ))}
      </div>

      <div className="ofl-out">
        <div className="ofl-out-head">
          <span>Venue net at these settings</span>
          <b className={delta > 0.5 ? "ofb-tone-good" : delta < -0.5 ? "ofb-tone-bad" : ""}>{money(lab.venue)}</b>
        </div>
        <div className="ofl-out-sub">
          Versus {money(asWritten.venue)} on the offer as written — {delta >= 0 ? "+" : "−"}{money(Math.abs(delta))}.
          The artist walks with {money(lab.artist)} in this scenario. The lab never writes to the offer; copy a setting across when you like it.
        </div>
        <div className="ofl-out-actions">
          <Button size="sm" onClick={() => onCopy({ guarantee, backendPct, facePrice: faceTier ? face : undefined })}>
            Copy to the offer
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** Convert 24hr time (e.g. "19:00") to 12hr format (e.g. "7:00 PM") */
function formatTime12hr(time: string): string {
  if (!time) return time;
  const match = time.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return time;
  let hours = parseInt(match[1]);
  const minutes = match[2];
  const ampm = hours >= 12 ? "PM" : "AM";
  if (hours === 0) hours = 12;
  else if (hours > 12) hours -= 12;
  return `${hours}:${minutes} ${ampm}`;
}

const OFFER_TABS = ["details", "pnl", "deal_lab"] as const;

export type OfferHref = (offerId: string, signed: boolean) => string;
const pageHref: OfferHref = (offerId, signed) => (signed ? `/admin/offers/${offerId}/edit` : `/admin/offers/${offerId}`);

/**
 * The offer builder — rendered by /admin/offers/[id] and, embedded, by the
 * event hub's Deal section for the show the offer is linked to. Embedded,
 * the hub's header stands in for this one's, the builder's own tabs live in
 * component state (the hub owns ?tab=), and links to other versions of the
 * offer go through `hrefFor` so they stay inside the hub.
 */
export default function OfferWorkspace({ id, embedded = false, hrefFor = pageHref }: { id: string; embedded?: boolean; hrefFor?: OfferHref }) {
  const router = useRouter();
  type EventVenueOption = { id: string; name: string; full_address: string | null; contact_name: string | null; phone: string | null };
  const [offer, setOffer] = useState<ArtistOffer | null>(null);
  const [venue, setVenue] = useState<Venue | null>(null);
  const [eventVenues, setEventVenues] = useState<EventVenueOption[]>([]);
  const [addingVenue, setAddingVenue] = useState(false);
  type SavedAgent = { id: string; agency: string; agent_name: string; agent_phone: string | null; agent_email: string | null };
  /** Agents from earlier offers — the picker the old new-offer form had. */
  const [agents, setAgents] = useState<SavedAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  // Send to agent — the compose box, and where it stands.
  const [sendOpen, setSendOpen] = useState(false);
  const [sendDraft, setSendDraft] = useState({ fromDomain: "", subject: "", message: "" });
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sendNote, setSendNote] = useState("");

  /**
   * Which show this offer is for.
   *
   * artist_offers.event_id has existed all along and every one of the 40
   * offers on file has it null — the create-a-show flow passes it as a query
   * param and nothing else ever set it. It is the only link between the two:
   * events carry no offer column, and settlements reach the offer directly.
   * So with it unset, the Command Center's deal line reads "No signed offer
   * linked" on every night, and break-even has nothing to measure against.
   */
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkQuery, setLinkQuery] = useState("");
  const [linkEvents, setLinkEvents] = useState<{ id: string; title: string; date: string; status: string }[]>([]);
  const [linkedEvent, setLinkedEvent] = useState<{ id: string; title: string; date: string } | null>(null);
  const [linking, setLinking] = useState(false);
  /** The show a confirmed offer just created, so the banner can link to it. */
  const [createdEventId, setCreatedEventId] = useState<string | null>(null);

  // Contract state
  const [contract, setContract] = useState<Contract | null>(null);
  const [contractLoading, setContractLoading] = useState(false);
  const [signedByArtist, setSignedByArtist] = useState("");
  const [signedByBuyer, setSignedByBuyer] = useState("");

  // Tab state
  // Keys verbatim from before (merge plan § 10.1); now held in `?tab=` so
  // the sidebar's tab rows and a pasted link open the same tab.
  // On its own page the builder's tab is the URL; in the hub, ?tab= is the
  // hub's, so the builder keeps its own in state.
  const [routeTab, setRouteTab] = useTabParam(OFFER_TABS);
  const [localTab, setLocalTab] = useState<(typeof OFFER_TABS)[number]>("details");
  const activeTab = embedded ? localTab : routeTab;
  const setActiveTab = embedded ? setLocalTab : setRouteTab;

  // Ancillary revenue state (P&L tab)
  const [ancillaryItems, setAncillaryItems] = useState([
    { name: "Concessions", income: 0, expenses: 0 },
    { name: "Bars", income: 0, expenses: 0 },
    { name: "Catering/F&B", income: 0, expenses: 0 },
    { name: "Merch", income: 0, expenses: 0 },
    { name: "Venue Merch", income: 0, expenses: 0 },
  ]);

  // Editable fields
  const [form, setForm] = useState<Record<string, unknown>>({});

  // Fetch contract for this offer
  const fetchContract = async () => {
    try {
      const res = await fetch(`/api/contracts?venue_id=${getCookie("venue-id") || ""}`);
      if (res.ok) {
        const all: Contract[] = await res.json();
        const found = all.find((c) => c.offer_id === id);
        if (found) {
          setContract(found);
          setSignedByArtist(found.signed_by_artist || "");
          setSignedByBuyer(found.signed_by_buyer || "");
        }
      }
    } catch { /* ignore */ }
  };

  useEffect(() => {
    const venueId = getCookie("venue-id");

    fetch(`/api/offers/${id}`).then((r) => r.json())
      .then(async (offerData) => {
        if (offerData.error) { setError(offerData.error); return; }
        setOffer(offerData);
        // A draft's Talent line follows its deal: most FLAT offers on file
        // have the guarantee nowhere in their expenses, because it had to be
        // typed in by hand. Sent and signed offers keep what they said.
        setForm(
          offerData.status === "draft"
            ? { ...offerData, fixed_expenses: syncTalentLine(offerData.fixed_expenses, String(offerData.deal_type || ""), Number(offerData.guarantee) || 0) }
            : offerData,
        );

        // Resolve the linked show, if there is one, so the header can name it
        // rather than just holding an id.
        if (offerData.event_id) {
          try {
            const ev = await fetch(`/api/events/${offerData.event_id}`).then((r) => r.json());
            if (ev && ev.id) setLinkedEvent({ id: ev.id, title: ev.title, date: ev.date });
          } catch { /* the row below falls back to "linked, could not load" */ }
        }

        // Resolve venue: use venue-id cookie, offer's venue_id, or first available venue (for owner)
        try {
          const venues: Venue[] = await fetch("/api/venues").then((r) => r.json());
          if (Array.isArray(venues) && venues.length > 0) {
            const resolveVenueId = venueId || offerData.venue_id;
            const found = resolveVenueId
              ? venues.find((v) => v.id === resolveVenueId) || venues[0]
              : venues[0]; // owner without cookie — use first venue
            setVenue(found);
          }
        } catch { /* ignore */ }
      })
      .catch(() => setError("Failed to load offer"))
      .finally(() => setLoading(false));

    // Also load contract
    fetchContract();

    fetch(`/api/agents${venueId ? `?venue_id=${venueId}` : ""}`)
      .then((r) => r.json())
      .then((data) => { if (Array.isArray(data)) setAgents(data); })
      .catch(() => {});

    // Fetch event venues for dropdown
    import("@/lib/supabase-browser").then(({ getSupabaseBrowser }) => {
      getSupabaseBrowser()
        .from("event_venues")
        .select("id, name, full_address, contact_name, phone")
        .order("name")
        .then(({ data }: { data: EventVenueOption[] | null }) => {
          if (data) setEventVenues(data);
        });
    });
  }, [id]);

  const updateField = (key: string, value: unknown) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      // The guarantee is the Talent expense on FLAT / PLUS / BONUS — kept in
      // step here so nobody has to type it twice.
      if (key === "guarantee" || key === "deal_type") {
        next.fixed_expenses = syncTalentLine(
          next.fixed_expenses as ExpenseItem[], String(next.deal_type || ""), Number(next.guarantee) || 0,
        );
      }
      // Door deals usually come "after support and catering" — flag those
      // when the deal first becomes DOOR, so the common ask is no clicks.
      if (key === "deal_type" && String(value).toUpperCase() === "DOOR") {
        next.fixed_expenses = withDoorDefaults(next.fixed_expenses as ExpenseItem[]);
      }
      return next;
    });
  };

  const selectAgent = (agentId: string) => {
    const a = agents.find((x) => x.id === agentId);
    if (!a) return;
    setForm((prev) => ({
      ...prev,
      agency: a.agency,
      agent_name: a.agent_name,
      agent_phone: a.agent_phone || "",
      agent_email: a.agent_email || "",
    }));
  };

  // ── Live-computed financials (recalculate whenever tiers/expenses/tax change) ──
  // Live-computed financials — lib/offers/totals, shared with the event hub.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const live = useMemo(() => offerTotals(form), [
    form.ticket_scaling, form.fixed_expenses, form.variable_expenses, form.tax_rate, form.tax_method,
    // artistBackend / artistTotal / potWalkout read these — without them the
    // artist figures sat stale after a guarantee or backend edit.
    form.guarantee, form.backend_percentage, form.deal_type,
  ]);

  // ── Scaling rows, as the six-column table reads them ──────────────────────
  // Same arithmetic the 13-column sheet did; the working columns now open per
  // tier instead of all being on screen at once.
  const [openTier, setOpenTier] = useState<number | null>(null);

  const scalingRaw = Array.isArray(form.ticket_scaling)
    ? (form.ticket_scaling as Array<Record<string, number | string>>)
    : [];

  const setTier = (i: number, patch: Record<string, string | number>) => {
    const s = [...scalingRaw];
    s[i] = { ...s[i], ...patch };
    updateField("ticket_scaling", s);
  };
  /** Seats, comps and kills all feed sellable — keep it in step. */
  const setSeats = (i: number, key: "seats" | "comps" | "kills", v: number) => {
    const s = [...scalingRaw];
    const row = { ...s[i], [key]: v };
    row.sellable_cap = Number(row.seats || 0) - Number(row.comps || 0) - Number(row.kills || 0);
    s[i] = row;
    updateField("ticket_scaling", s);
  };
  const globalFees = {
    fac: Number(scalingRaw[0]?.facility_fee ?? 0),
    tkt: Number(scalingRaw[0]?.ticketing_fee ?? 0),
  };
  const applyFeesToAll = (fac: number, tkt: number) => {
    updateField(
      "ticket_scaling",
      scalingRaw.map((r) => ({ ...r, facility_fee: fac, ticketing_fee: tkt, price: Number(r.net_price || 0) + fac + tkt })),
    );
  };

  const scalingRows = scalingRaw.map((r, i) => {
    const rawTax = Number(form.tax_rate) || 0;
    const trd = (rawTax > 0 && rawTax < 1 ? rawTax * 100 : rawTax) / 100;
    const tm = (form.tax_method as string) || "multiplier";
    const netPrice = Number(r.net_price || 0);
    const facFee = Number(r.facility_fee || 0);
    const tktFee = Number(r.ticketing_fee || 0);
    const price = Number(r.price || netPrice + facFee + tktFee);
    const taxEach = tm === "divisor"
      ? Math.round((netPrice * trd) / (1 + trd) * 100) / 100
      : Math.round(netPrice * trd * 100) / 100;
    const preCC = tm === "divisor" ? price : price + taxEach;
    const ccEach = cardSurchargeExact(preCC);
    const allIn = preCC + ccEach;
    const sellable = Number(r.sellable_cap || 0);
    // A tier is consistent when what the buyer pays before tax and card is
    // exactly face plus the two fees. This form guarantees that — "Net price
    // (face)" is the only editable price and it rewrites `price` — but rows
    // that arrived before it did can carry a gap, and adjusted gross reads
    // that gap as FACE. Sunny Sweeney's $24 tier had $4 of ticketing fee that
    // was never entered, so the split basis read $12,480 against a real face
    // value of $10,400. Surface it; never bank it silently.
    const gap = Math.round((price - netPrice - facFee - tktFee) * 100) / 100;
    return {
      i,
      raw: r,
      gap,
      name: String(r.name || ""),
      seats: Number(r.seats || 0),
      comps: Number(r.comps || 0),
      kills: Number(r.kills || 0),
      netPrice, facFee, tktFee, price, taxEach, ccEach, allIn, sellable,
      feesEach: facFee + tktFee + taxEach + ccEach,
      gross: sellable * allIn,
      net: sellable * netPrice,
    };
  });
  // Column sums, so the total line adds up the rows above it exactly.
  const scalingTotals = {
    seats: scalingRows.reduce((t, r) => t + r.seats, 0),
    sellable: scalingRows.reduce((t, r) => t + r.sellable, 0),
    gross: scalingRows.reduce((t, r) => t + r.gross, 0),
    net: scalingRows.reduce((t, r) => t + r.net, 0),
    // Money adjusted gross is about to treat as face without being told to.
    gap: scalingRows.reduce((t, r) => t + r.gap * r.sellable, 0),
  };

  // ── Lineup rows ──────────────────────────────────────────────────────
  const lineupRows = Array.isArray(form.show_lineup) ? (form.show_lineup as ShowLineupItem[]) : [];
  const setLineup = (i: number, patch: Partial<ShowLineupItem>) => {
    const next = [...lineupRows];
    next[i] = { ...next[i], ...patch };
    updateField("show_lineup", next);
  };

  // Merge live-computed derived totals into form state before saving so the
  // database always has the up-to-date totals/splitpoint/net_potential/etc.
  const buildSavePayload = (overrides: Record<string, unknown> = {}) => ({
    ...form,
    gross_potential: live.grossPotential,
    adj_gross: live.adjGross,
    net_potential: live.netPotential,
    tax_amount: live.taxAmount,
    total_fixed: live.totalFixed,
    total_variable: live.totalVariable,
    total_expenses: live.totalExpenses,
    splitpoint: live.splitpoint,
    // Re-sync variable expense amounts so stored amounts match live display.
    // The card line is stored too, with its computed amount and rate 0, so
    // anything reading the row list straight off the record -- the Excel
    // export, the offer PDF -- sees the same expenses the builder totalled.
    // It is rebuilt from `ownVarExp` each save rather than appended, so a
    // legacy 3%-of-gross card row is replaced instead of duplicated.
    variable_expenses: live.variableExpensesOut,
    ...overrides,
  });

  const handleSave = async () => {
    setSaving(true); setError(""); setSuccess(""); setCreatedEventId(null);
    try {
      const res = await fetch(`/api/offers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSavePayload()),
      });
      if (!res.ok) throw new Error("Save failed");
      const updated = await res.json();
      setOffer(updated);
      setForm(updated);
      setSuccess("Offer saved.");
      // Remember the agent for the picker next time (upserts on agency + name).
      const agency = String(form.agency || "").trim();
      const agentName = String(form.agent_name || "").trim();
      if (agency && agentName && !agents.some((a) => a.agency === agency && a.agent_name === agentName)) {
        fetch("/api/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agency, agent_name: agentName,
            agent_phone: form.agent_phone || null, agent_email: form.agent_email || null,
            venue_id: getCookie("venue-id") || updated.venue_id || null,
          }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((a) => { if (a?.id) setAgents((prev) => [...prev, a]); })
          .catch(() => {});
      }
    } catch { setError("Failed to save."); }
    finally { setSaving(false); }
  };

  /** Shows to pick from. Searched server-side; capped by the API. */
  const searchEvents = async (q: string) => {
    setLinkQuery(q);
    try {
      const all = await fetch("/api/events?all=1").then((r) => r.json());
      if (!Array.isArray(all)) return;
      const needle = q.trim().toLowerCase();
      setLinkEvents(
        all
          .filter((e: { title?: string }) => !needle || String(e.title || "").toLowerCase().includes(needle))
          .slice(0, 40)
          .map((e: { id: string; title: string; date: string; status: string }) => ({
            id: e.id, title: e.title, date: e.date, status: e.status,
          })),
      );
    } catch { /* the picker shows nothing rather than a half list */ }
  };

  /**
   * Attach or detach the show.
   *
   * Written straight through rather than waiting for Save: the link is not a
   * term of the deal, and leaving it as an unsaved edit on a countersigned
   * offer -- whose terms the save route refuses -- would make it impossible
   * to link one at all.
   */
  const setLinkedShow = async (ev: { id: string; title: string; date: string } | null) => {
    setLinking(true);
    setError(""); setSuccess("");
    try {
      const res = await fetch(`/api/offers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, event_id: ev?.id ?? null }),
      });
      if (!res.ok) throw new Error();
      const updated = await res.json();
      setOffer(updated);
      setForm(updated);
      setLinkedEvent(ev);
      setLinkOpen(false);
      setSuccess(ev ? `Linked to ${ev.title}.` : "Unlinked from the show.");
    } catch {
      setError("Could not change the linked show.");
    } finally {
      setLinking(false);
    }
  };

  const handleStatusChange = async (status: string) => {
    setSaving(true); setError(""); setSuccess(""); setCreatedEventId(null);
    try {
      const res = await fetch(`/api/offers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSavePayload({ status })),
      });
      if (!res.ok) throw new Error("Failed");
      const updated = await res.json();
      setOffer(updated);
      setForm(updated);

      if (status === "accepted") {
        // Create the show from the offer — as a DRAFT.
        //
        // This used to POST status: "published", so countersigning an offer
        // put a live, buyable show on the storefront with no artwork and
        // nobody's say-so. Confirming an offer is a booking decision; it
        // belongs on the calendar and in the Shows list straight away, which
        // booking_status: "confirmed" does. Being on sale is a separate,
        // deliberate act — the Publish button in the event workspace.
        setSuccess("Offer confirmed! Creating the show as a draft…");

        // Build date with show time (local string, not ISO — matches how events are stored)
        const offerDate = updated.event_date ? String(updated.event_date).slice(0, 10) : "";
        const showTime = updated.show_time || "19:00"; // default 7 PM
        const eventDate = offerDate
          ? `${offerDate}T${showTime.length === 5 ? showTime : "19:00"}:00`
          : new Date().toISOString();

        // Build ticket tiers from offer scaling
        const scaling = Array.isArray(updated.ticket_scaling) ? updated.ticket_scaling : [];
        const tiers = scaling
          .filter((r: { sellable_cap: number; price: number }) => r.sellable_cap > 0)
          .map((r: { name: string; price: number; net_price?: number; sellable_cap: number }) => ({
            tier_name: r.name || "General Admission",
            price: r.net_price ?? r.price ?? 0,
            capacity: r.sellable_cap || 500,
          }));

        // Display price = lowest tier price, or 0 if no tiers
        const displayPrice = tiers.length > 0
          ? Math.min(...tiers.map((t: { price: number }) => t.price))
          : 0;

        const eventRes = await fetch("/api/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: updated.artist_name,
            venue: updated.venue || venue?.name || "TBD",
            date: eventDate,
            price: displayPrice,
            venue_id: updated.venue_id || getCookie("venue-id") || null,
            event_venue_id: updated.event_venue_id || null,
            status: "draft",
            booking_status: "confirmed",
            description: `${updated.artist_name} - ${updated.billing || "Live Performance"}`,
            tiers: tiers.length > 0 ? tiers : undefined,
          }),
        });
        if (eventRes.ok) {
          const created = await eventRes.json().catch(() => null);
          setCreatedEventId(created?.id ?? null);
          // Point the offer at the show it just made. Without this the two
          // records never know about each other: the workspace reads "no offer
          // linked" and the break-even row on the edit rail stays empty,
          // because both look the offer up by event_id.
          if (created?.id) {
            await fetch(`/api/offers/${id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ event_id: created.id }),
            }).catch(() => {});
          }
          setSuccess(
            "Offer confirmed. The show is on the calendar as a draft with its tiers — add artwork, then publish it from the event workspace when you want it on sale.",
          );
        } else {
          setSuccess("Offer confirmed, but the show wasn't created. Create it from Create a show.");
        }
      } else if (status === "declined") {
        setSuccess("Offer declined.");
      }
    } catch { setError("Failed to update status."); }
    finally { setSaving(false); }
  };

  // ── Excel Export ── builds a full ArtistOffer-shaped object from the
  // loaded record + any live/unsaved form edits (same assembly pattern as
  // buildPdfSettlement() in the settlements admin page), so the export
  // always matches what's on screen, not just what's last been saved.
  /** The offer as the workbook reads it: saved record, with the form's live terms and totals on top. */
  const buildXlsxOffer = (): ArtistOffer => ({
        ...(offer as ArtistOffer),
        venue: form.venue as string,
        venue_address: form.venue_address as string,
        venue_contact: form.venue_contact as string,
        venue_phone: form.venue_phone as string,
        agency: form.agency as string,
        agent_name: form.agent_name as string,
        agent_phone: form.agent_phone as string,
        agent_email: form.agent_email as string,
        artist_name: form.artist_name as string,
        event_date: form.event_date as string,
        num_shows: form.num_shows as number,
        show_length: form.show_length as string,
        show_time: form.show_time as string,
        billing: form.billing as string,
        show_lineup: (form.show_lineup as { time: string; artist: string; set_length: string }[]) || [],
        guarantee: form.guarantee as number,
        deal_type: form.deal_type as ArtistOffer["deal_type"],
        backend_percentage: form.backend_percentage as string,
        other_terms: form.other_terms as string,
        radius_distance: form.radius_distance as string,
        radius_days_prior: form.radius_days_prior as number,
        radius_days_after: form.radius_days_after as number,
        production_by: form.production_by as string,
        deposit_amount: form.deposit_amount as number,
        deposit_pct: form.deposit_pct as number,
        deposit_due: form.deposit_due as string,
        balance_due: form.balance_due as string,
        merch_split: form.merch_split as string,
        merch_seller: form.merch_seller as string,
        comps: form.comps as number,
        artist_comps: form.artist_comps as number,
        marketing_comps: form.marketing_comps as number,
        ticket_scaling: form.ticket_scaling as TicketScalingRow[],
        fixed_expenses: form.fixed_expenses as ExpenseItem[],
        variable_expenses: live.variableExpensesOut as VariableExpenseItem[],
        total_fixed: live.totalFixed,
        total_variable: live.totalVariable,
        total_expenses: live.totalExpenses,
        gross_potential: live.grossPotential,
        adj_gross: live.adjGross,
        tax_rate: form.tax_rate as number,
        tax_method: (form.tax_method as "divisor" | "multiplier") || "multiplier",
        net_potential: live.netPotential,
        splitpoint: live.splitpoint,
        artist_backend: form.artist_backend as number,
        offer_valid_days: form.offer_valid_days as number,
  } as ArtistOffer);

  const exportPDF = async (copy: "venue" | "agent" = "venue") => {
    if (!offer) return;
    setExporting(true);
    try {
      const res = await fetch(`/api/offers/${offer.id}/export-xlsx${copy === "agent" ? "?copy=agent" : ""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offer: buildXlsxOffer() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const disposition = res.headers.get("Content-Disposition") || "";
      const filenameMatch = /filename="([^"]+)"/.exec(disposition);
      const filename = filenameMatch?.[1] || "Offer.xlsx";

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) { console.error("Excel export failed:", err); }
    finally { setExporting(false); }
  };

  const openSend = () => {
    // The domain this admin is signed in on, unless they picked another last time.
    let remembered = "";
    try { remembered = localStorage.getItem("offer-send-from") || ""; } catch { /* private window */ }
    const signedIn = OPERATORS[getCookie("operatorSlug") || ""]?.domain || OPERATORS.venuecore.domain;
    const snapshot = { ...(offer as ArtistOffer), ...form } as ArtistOffer;
    setSendDraft({
      fromDomain: Object.values(OPERATORS).some((o) => o.domain === remembered) ? remembered : signedIn,
      subject: offerSubject(snapshot),
      message: defaultAgentMessage(snapshot),
    });
    setSendError("");
    setSendNote("");
    setSendOpen(true);
  };

  /** Save first, so what the agent gets is what's on file; then send. */
  const handleSend = async (test = false) => {
    if (!offer) return;
    setSending(true); setSendError(""); setSendNote(""); setSuccess(""); setError("");
    try {
      const saved = await fetch(`/api/offers/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildSavePayload()),
      });
      if (!saved.ok) {
        const b = await saved.json().catch(() => ({}));
        throw new Error(b.error || "Couldn't save the offer before sending.");
      }
      const updated = await saved.json();
      setOffer(updated);
      setForm(updated);

      const res = await fetch(`/api/offers/${id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offer: { ...buildXlsxOffer(), ...updated },
          subject: sendDraft.subject,
          message: sendDraft.message,
          fromDomain: sendDraft.fromDomain,
          test,
        }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Send failed (${res.status})`);
      try { localStorage.setItem("offer-send-from", sendDraft.fromDomain); } catch { /* fine */ }
      if (test) {
        setSendNote(`Test sent to ${out.to}. The agent didn't get anything, and the offer is still a draft.`);
        return;
      }
      if (out.status) {
        setOffer((o) => (o ? { ...o, status: out.status } : o));
        setForm((f) => ({ ...f, status: out.status }));
      }
      setSendOpen(false);
      setSuccess(`Offer sent to ${out.to}${out.cc?.length ? ` (cc ${out.cc.join(", ")})` : ""} from ${out.from}.`);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Send failed.");
    } finally {
      setSending(false);
    }
  };

  const sendRecipients = agentRecipients(form.agent_email as string, form.agent_assistant_email as string);

  if (loading) return <div className="ofb-state">Loading offer…</div>;
  if (!offer) return <div className="ofb-state">Offer not found.</div>;

  const tabLabel: Record<(typeof OFFER_TABS)[number], string> = { details: "Details", pnl: "P&L", deal_lab: "Deal lab" };
  const dateLabel = form.event_date
    ? new Date(String(form.event_date).slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })
    : "MA — no date";
  const updatedAt = (offer as { updated_at?: string }).updated_at;
  const walkoutBasis = {
    netPotential: live.netPotential,
    totalFixed: live.totalFixed,
    totalVariable: live.totalVariable,
    sellable: scalingTotals.sellable,
    guarantee: Number(form.guarantee) || 0,
    backendPct: Number(form.backend_percentage) || 0,
    dealType: String(form.deal_type || "FLAT"),
    cardAtSellout: live.cardExpense.amount,
    doorDeductions: live.doorDeductions,
    artistFacAtSellout: live.artistFac,
  };

  return (
    <div className="ofb">
      {embedded ? (
        <div className="ofb-embedded-bar">
          <span className="ofb-embedded-title">{String(form.artist_name || "Offer")}{form.agency ? ` · ${String(form.agency)}` : ""}</span>
          <span className="filter-spacer" />
          <Button onClick={() => exportPDF("venue")} disabled={exporting}>{exporting ? "Generating…" : "Export Excel"}</Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>{saving ? "Saving…" : "Save offer"}</Button>
        </div>
      ) : (
      <PageHeader
        eyebrow="Offer"
        title={String(form.artist_name || "Offer")}
        sub={[dateLabel, String(form.venue || ""), form.agency ? String(form.agency) : ""].filter(Boolean).join(" · ")}
        actions={
          <>
            <Button variant="ghost" onClick={() => router.push("/admin/offers")}>← Offers</Button>
            <Button onClick={() => exportPDF("venue")} disabled={exporting}>{exporting ? "Generating…" : "Export Excel"}</Button>
            <Button variant="primary" onClick={handleSave} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
          </>
        }
      />
      )}

      {error && <div className="ofb-banner ofb-banner--bad">{error}</div>}
      {success && (
        <div className="ofb-banner ofb-banner--good">
          {success}
          {createdEventId && (
            <>
              {" "}
              <Link href={`/admin/events/${createdEventId}`} className="ofb-banner-link">
                Open the show →
              </Link>
            </>
          )}
        </div>
      )}

      {/* Status + Confirm/Deny */}
      <div className="ofb-status">
        <StatusBadge variant={offer.status === "accepted" ? "good" : offer.status === "declined" ? "bad" : "draft"}>
          {offer.status}
        </StatusBadge>
        {offer.status !== "accepted" && offer.status !== "declined" && (
          <>
            <Button size="sm" onClick={() => handleStatusChange("accepted")} disabled={saving}>✓ Confirm offer</Button>
            <Button size="sm" variant="danger" onClick={() => handleStatusChange("declined")} disabled={saving}>✕ Deny offer</Button>
          </>
        )}
        {/* A countersigned offer is a contract: its terms are read-only here
            (the save route refuses changes) and change only by revision. */}
        {offer.status === "accepted" && (
          <Link href={hrefFor(offer.id, true)} className="ofb-status-link">
            <strong>Countersigned</strong>
            <span>terms are locked — view signed terms &amp; create a revision →</span>
          </Link>
        )}
        {typeof offer.revision_of === "string" && offer.status !== "accepted" && (
          <Link href={hrefFor(String(offer.revision_of), true)} className="ofb-status-link">
            <strong>Revision v{String(offer.version ?? "")}</strong>
            <span>the signed version stays in force until this one is countersigned →</span>
          </Link>
        )}
      </div>

      {/* Inside the event hub the show is the page, so its link card is the hub's. */}
      {!embedded && (
      <>
      {/* Which show this offer is for. Nothing could set this before, so every
          offer on file was unlinked and the dashboard's deal line was blank. */}
      <div className={`ofb-link${linkedEvent ? " ofb-link--on" : ""}`}>
        <span className="ofb-link-eyebrow">Show</span>
        {linkedEvent ? (
          <>
            <Link href={`/admin/events/${linkedEvent.id}`} className="ofb-link-name">
              {linkedEvent.title}
              <span>{linkedEvent.date ? new Date(String(linkedEvent.date).slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : ""}</span>
            </Link>
            <span className="filter-spacer" />
            <Button size="sm" variant="ghost" disabled={linking} onClick={() => { setLinkOpen((v) => !v); if (!linkEvents.length) searchEvents(""); }}>Change</Button>
            <Button size="sm" variant="ghost" disabled={linking} onClick={() => setLinkedShow(null)}>Unlink</Button>
          </>
        ) : (
          <>
            <span className="ofb-link-none">
              Not linked to a show — the settlement, the break-even and the dashboard&rsquo;s deal line all read this link.
            </span>
            <span className="filter-spacer" />
            <Button size="sm" disabled={linking} onClick={() => { setLinkOpen((v) => !v); if (!linkEvents.length) searchEvents(""); }}>
              {linking ? "Linking…" : "Link a show"}
            </Button>
          </>
        )}
      </div>

      {linkOpen && (
        <div className="ofb-link-picker">
          <input
            autoFocus
            className="ofb-link-search"
            placeholder="Search shows by name…"
            value={linkQuery}
            onChange={(e) => searchEvents(e.target.value)}
          />
          <div className="ofb-link-list">
            {linkEvents.length === 0 && <div className="ofb-link-empty">No shows match that.</div>}
            {linkEvents.map((e) => (
              <button key={e.id} type="button" className="ofb-link-row" disabled={linking} onClick={() => setLinkedShow(e)}>
                <span className="ofb-link-row-title">{e.title}</span>
                <span className="ofb-link-row-date">
                  {e.date ? new Date(String(e.date).slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "no date"}
                </span>
                <span className={`ofb-link-row-status${e.status === "published" ? " is-live" : ""}`}>{e.status}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      </>
      )}

      {/* Tabs — keys verbatim (details / pnl / deal_lab), held in ?tab= */}
      <div className="merged-tabs ofb-tabs" role="tablist">
        {OFFER_TABS.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={`merged-tab${activeTab === tab ? " is-on" : ""}`}
            onClick={() => setActiveTab(tab)}
          >
            {tabLabel[tab]}
          </button>
        ))}
        <span className="ofb-tabs-note">
          {offer.version ? `v${String(offer.version)}` : ""}
          {offer.version && updatedAt ? " · " : ""}
          {updatedAt ? `updated ${new Date(updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
        </span>
      </div>

      <div className="ofb-grid">
      <div className="ofb-main">
      {activeTab === "details" && (
      <>
      {/* ── Deal structure — the mockup's nine fields, three across ── */}
      <Card
        title="Deal structure"
        actions={<span className="ofb-kind">{String(form.deal_type || "FLAT")} · {form.event_date ? "dated" : "MA — no date"}</span>}
      >
        <div className="ofb-fields">
          <label className="ofb-field">
            <span className="ofb-field-label">Artist</span>
            <input value={String(form.artist_name || "")} onChange={(e) => updateField("artist_name", e.target.value)} />
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Agency / agent</span>
            {agents.length > 0 && (
              <select value="" onChange={(e) => selectAgent(e.target.value)} aria-label="Saved agent">
                <option value="">Saved agent…</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>{a.agent_name} ({a.agency})</option>
                ))}
              </select>
            )}
            <span className="ofb-field-pair">
              <input value={String(form.agency || "")} placeholder="Agency" onChange={(e) => updateField("agency", e.target.value)} />
              <input value={String(form.agent_name || "")} placeholder="Agent" onChange={(e) => updateField("agent_name", e.target.value)} />
            </span>
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Date</span>
            <input
              type="date"
              value={form.event_date ? String(form.event_date).slice(0, 10) : ""}
              onChange={(e) => updateField("event_date", e.target.value || null)}
            />
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Venue / room</span>
            <input value={String(form.venue || "")} onChange={(e) => updateField("venue", e.target.value)} />
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Deal type</span>
            <select value={String(form.deal_type || "FLAT")} onChange={(e) => updateField("deal_type", e.target.value)}>
              <option>VS</option><option>FLAT</option><option>PLUS</option><option>BONUS</option><option value="DOOR">DOOR</option>
            </select>
            <span className="ofb-field-hint">How the artist is paid</span>
          </label>
          {/* A different question from Deal type: whose risk the show is, and
              therefore who keeps the ticket money. The two are independent —
              a VS deal can sit on an own-risk show or a co-promote. */}
          <label className="ofb-field">
            <span className="ofb-field-label">Risk &amp; revenue</span>
            <select
              value={String(form.revenue_structure || "own_risk")}
              onChange={(e) => updateField("revenue_structure", e.target.value)}
            >
              <option value="own_risk">We take the risk — we keep the box office</option>
              <option value="co_promote">Co-promote — revenue shared</option>
              <option value="rental">Private rental — client pays a flat rate</option>
            </select>
            <span className="ofb-field-hint">Whose money the show is</span>
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Guarantee</span>
            <input type="number" step="0.01" value={String(form.guarantee || "")} onChange={(e) => updateField("guarantee", parseFloat(e.target.value) || 0)} />
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Backend split</span>
            <input
              value={String(form.backend_percentage || "")}
              placeholder="% after costs"
              onChange={(e) => updateField("backend_percentage", e.target.value)}
            />
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Fac fee to artist</span>
            <input
              type="number"
              step="0.25"
              min="0"
              placeholder="$ per ticket"
              value={artistFacPerTicket(form.ticket_scaling as TicketScalingRow[]) || ""}
              onChange={(e) => updateField("ticket_scaling", withArtistFac(form.ticket_scaling as TicketScalingRow[], parseFloat(e.target.value) || 0))}
            />
            <span className="ofb-field-hint">Paid per ticket sold, on top of the deal</span>
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Billing</span>
            <select value={String(form.billing || "100% Headline")} onChange={(e) => updateField("billing", e.target.value)}>
              <option>100% Headline</option><option>Co-Headline</option><option>Support</option>
            </select>
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Merch rate</span>
            <input value={String(form.merch_split || "")} placeholder="e.g. 80/20 · venue sells" onChange={(e) => updateField("merch_split", e.target.value)} />
          </label>
          {/* The show itself -- these print on the offer sheet and PDF, and
              had no field on the form since the rebuild. */}
          <label className="ofb-field">
            <span className="ofb-field-label">Show time</span>
            <input type="time" value={String(form.show_time || "")} onChange={(e) => updateField("show_time", e.target.value || null)} />
          </label>
          <label className="ofb-field">
            <span className="ofb-field-label">Set length (min)</span>
            <input inputMode="numeric" value={String(form.show_length || "")} placeholder="e.g. 90" onChange={(e) => updateField("show_length", e.target.value)} />
          </label>
          <div className="ofb-field ofb-field--wide ofb-lineup">
            <span className="ofb-field-label">Lineup</span>
            {lineupRows.map((l, i) => (
              <div key={i} className="ofb-lineup-row">
                <input type="time" aria-label="Set time" value={l.time || ""} onChange={(e) => setLineup(i, { time: e.target.value })} />
                <input aria-label="Act" placeholder="Act" value={l.artist || ""} onChange={(e) => setLineup(i, { artist: e.target.value })} />
                <input aria-label="Set length (min)" inputMode="numeric" placeholder="min" value={l.set_length || ""} onChange={(e) => setLineup(i, { set_length: e.target.value })} />
                <button type="button" className="ofs-remove" aria-label="Remove this set" onClick={() => updateField("show_lineup", lineupRows.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <button
              type="button"
              className="ofb-lineup-add"
              onClick={() => updateField("show_lineup", [
                ...lineupRows,
                lineupRows.length === 0
                  ? { time: String(form.show_time || ""), artist: String(form.artist_name || ""), set_length: String(form.show_length || "") }
                  : { time: "", artist: "", set_length: "" },
              ])}
            >
              + Add a set
            </button>
            <span className="ofb-field-hint">The first three print on the offer sheet, in order</span>
          </div>

          {/* Only the structure's own terms, so the form does not ask about a
              rental fee on a show that is not one. */}
          {form.revenue_structure === "co_promote" && (
            <>
              <label className="ofb-field">
                <span className="ofb-field-label">Split measured on</span>
                <select
                  value={String(form.copro_basis || "net_after_expenses")}
                  onChange={(e) => updateField("copro_basis", e.target.value)}
                >
                  <option value="gross">Gross — before any expenses</option>
                  <option value="net_after_expenses">Net after expenses</option>
                </select>
                <span className="ofb-field-hint">These produce very different numbers</span>
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Our share</span>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={100}
                  placeholder="%"
                  value={form.copro_venue_pct == null ? "" : String(form.copro_venue_pct)}
                  onChange={(e) => updateField("copro_venue_pct", e.target.value === "" ? null : parseFloat(e.target.value))}
                />
                <span className="ofb-field-hint">
                  {form.copro_venue_pct == null || form.copro_venue_pct === ""
                    ? "The partner takes the rest"
                    : `Partner takes ${Math.max(0, 100 - Number(form.copro_venue_pct)).toFixed(1).replace(/\.0$/, "")}%`}
                </span>
              </label>
            </>
          )}

          {form.revenue_structure === "rental" && (
            <label className="ofb-field">
              <span className="ofb-field-label">Rental fee</span>
              <input
                type="number"
                step="0.01"
                min={0}
                placeholder="Flat rate the client pays"
                value={form.rental_fee == null ? "" : String(form.rental_fee)}
                onChange={(e) => updateField("rental_fee", e.target.value === "" ? null : parseFloat(e.target.value))}
              />
              <span className="ofb-field-hint">We sell the tickets; the ticket money is theirs</span>
            </label>
          )}
        </div>

        {/* Everything else the offer carries — the export and the contract read
            these, so they stay on the page, out of the way. */}
        <details className="ofb-terms">
          <summary>
            <span className="ui-eyebrow">More terms</span>
            <span className="ofb-terms-sub">venue contact · agent contact · radius · deposit · comps · tax · other terms</span>
          </summary>
          <div className="ofb-terms-body">
            <div className="ofb-fields">
              {eventVenues.length > 0 && (
                <label className="ofb-field">
                  <span className="ofb-field-label">Copy a previous venue</span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const v = eventVenues.find((x) => x.id === e.target.value);
                      if (v) {
                        updateField("event_venue_id", v.id);
                        updateField("venue", v.name);
                        updateField("venue_address", v.full_address || "");
                        updateField("venue_contact", v.contact_name || "");
                        updateField("venue_phone", v.phone || "");
                      }
                    }}
                  >
                    <option value="" disabled>— choose —</option>
                    {eventVenues.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {!form.event_venue_id && (
                <div className="ofb-field" style={{ justifyContent: "flex-end" }}>
                  <Button onClick={() => setAddingVenue(true)}>+ Save as a new venue</Button>
                </div>
              )}
              <label className="ofb-field ofb-field--wide">
                <span className="ofb-field-label">Venue address</span>
                <input value={String(form.venue_address || "")} onChange={(e) => updateField("venue_address", e.target.value)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Venue contact</span>
                <input value={String(form.venue_contact || "")} onChange={(e) => updateField("venue_contact", e.target.value)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Venue phone</span>
                <input type="tel" value={String(form.venue_phone || "")} onChange={(e) => updateField("venue_phone", formatPhoneNumber(e.target.value))} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Agent phone</span>
                <input type="tel" value={String(form.agent_phone || "")} onChange={(e) => updateField("agent_phone", formatPhoneNumber(e.target.value))} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Agent email</span>
                <input type="email" value={String(form.agent_email || "")} onChange={(e) => updateField("agent_email", e.target.value)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Radius (mi)</span>
                <input value={String(form.radius_distance || "")} onChange={(e) => updateField("radius_distance", e.target.value)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Days prior</span>
                <input type="number" value={String(form.radius_days_prior || "")} onChange={(e) => updateField("radius_days_prior", parseInt(e.target.value) || null)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Days after</span>
                <input type="number" value={String(form.radius_days_after || "")} onChange={(e) => updateField("radius_days_after", parseInt(e.target.value) || null)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Deposit $</span>
                <input type="number" step="0.01" value={String(form.deposit_amount || "")} onChange={(e) => updateField("deposit_amount", parseFloat(e.target.value) || 0)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Balance due</span>
                <input value={String(form.balance_due || "")} onChange={(e) => updateField("balance_due", e.target.value)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Total comps</span>
                <input type="number" value={String(form.comps || "")} onChange={(e) => updateField("comps", parseInt(e.target.value) || 0)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Artist comps</span>
                <input type="number" value={String(form.artist_comps || "")} onChange={(e) => updateField("artist_comps", parseInt(e.target.value) || 0)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Marketing comps</span>
                <input type="number" value={String(form.marketing_comps || "")} onChange={(e) => updateField("marketing_comps", parseInt(e.target.value) || 0)} />
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Tax method</span>
                <select value={String(form.tax_method || "multiplier")} onChange={(e) => updateField("tax_method", e.target.value)}>
                  <option value="multiplier">Multiplier — on top of face</option>
                  <option value="divisor">Divisor — baked into face</option>
                </select>
              </label>
              <label className="ofb-field">
                <span className="ofb-field-label">Tax rate (%)</span>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={(() => { const r = Number(form.tax_rate || 0); return r > 0 && r < 1 ? r * 100 : r; })()}
                  onChange={(e) => updateField("tax_rate", parseFloat(e.target.value) / 100 || 0)}
                />
              </label>
              {/* The notes ARE the other terms: what's typed here prints as
                  "Other terms" on the offer sheet, the PDF and the email.
                  Offers whose terms were typed into notes before this field
                  existed show those until they're edited. */}
              <label className="ofb-field ofb-field--wide">
                <span className="ofb-field-label">Other terms</span>
                <textarea
                  rows={3}
                  value={String(form.other_terms || form.notes || "")}
                  placeholder="Hotels, catering, hospitality — printed on the offer"
                  onChange={(e) => updateField("other_terms", e.target.value)}
                />
                <span className="ofb-field-hint">Prints as Other terms on the offer sheet, PDF and email</span>
              </label>
            </div>
          </div>
        </details>
      </Card>

      {/* ── Scaling & gross potential — the mockup's six columns; the working
             figures (seats, comps, kills, net price) open per tier ── */}
      <Card
        title="Scaling & gross potential"
        sub={`${scalingTotals.sellable.toLocaleString()} sellable of ${scalingTotals.seats.toLocaleString()} in the room`}
      >
        <div className="ofs">
          <div className="ofs-row ofs-row--head">
            <div>Tier</div>
            <div className="ofs-num">Qty</div>
            <div className="ofs-num">Price</div>
            <div className="ofs-num">Fees</div>
            <div className="ofs-num">Gross</div>
            <div className="ofs-num">Net to show</div>
            <div />
          </div>

          {scalingRows.map((r) => (
            <div key={r.i} className="ofs-tier">
              <div className="ofs-row">
                <div className="ofs-name">{r.name || "Untitled tier"}</div>
                <div className="ofs-num">{r.sellable.toLocaleString()}</div>
                <div className="ofs-num">{fmtUSD(r.allIn)}</div>
                <div className="ofs-num ofs-dim">{fmtUSD(r.feesEach)} ea</div>
                <div className="ofs-num">{fmtUSD(r.gross, { cents: false })}</div>
                <div className="ofs-num ofs-strong">{fmtUSD(r.net, { cents: false })}</div>
                <button
                  type="button"
                  className="ofs-toggle"
                  aria-expanded={openTier === r.i}
                  onClick={() => setOpenTier(openTier === r.i ? null : r.i)}
                >
                  {openTier === r.i ? "▾" : "▸"}
                </button>
              </div>
              {Math.abs(r.gap) > 0.005 && (
                <div className="ofs-gap">
                  <div>
                    <strong>{fmtUSD(Math.abs(r.gap))} a ticket is unaccounted for.</strong>{" "}
                    Face {fmtUSD(r.netPrice)} plus fees {fmtUSD(r.facFee + r.tktFee)} does not make the{" "}
                    {fmtUSD(r.price)} sub-total. Adjusted gross counts the difference as face, so the
                    artist&rsquo;s split basis is {fmtUSD(Math.abs(r.gap) * r.sellable, { cents: false })}{" "}
                    {r.gap > 0 ? "higher" : "lower"} than face value on this tier.
                  </div>
                  {r.gap > 0 && (
                    <button
                      type="button"
                      className="ofs-gap-fix"
                      onClick={() => setTier(r.i, { ticketing_fee: Math.round((r.tktFee + r.gap) * 100) / 100 })}
                    >
                      Record it as ticketing fee
                    </button>
                  )}
                </div>
              )}
              {openTier === r.i && (
                <div className="ofs-edit">
                  <label className="ofb-field">
                    <span className="ofb-field-label">Tier name</span>
                    <input value={r.name} onChange={(e) => setTier(r.i, { name: e.target.value })} />
                  </label>
                  <label className="ofb-field">
                    <span className="ofb-field-label"># Seats</span>
                    <input type="number" value={r.seats || ""} onChange={(e) => setSeats(r.i, "seats", parseInt(e.target.value) || 0)} />
                  </label>
                  <label className="ofb-field">
                    <span className="ofb-field-label">Comps</span>
                    <input type="number" value={r.comps || ""} onChange={(e) => setSeats(r.i, "comps", parseInt(e.target.value) || 0)} />
                  </label>
                  <label className="ofb-field">
                    <span className="ofb-field-label">Kills</span>
                    <input type="number" value={r.kills || ""} onChange={(e) => setSeats(r.i, "kills", parseInt(e.target.value) || 0)} />
                  </label>
                  <label className="ofb-field">
                    <span className="ofb-field-label">Net price (face)</span>
                    <input
                      type="number"
                      step="0.01"
                      value={r.netPrice || ""}
                      onChange={(e) => {
                        const np = parseFloat(e.target.value) || 0;
                        setTier(r.i, { net_price: np, price: np + r.facFee + r.tktFee });
                      }}
                    />
                  </label>
                  <div className="ofs-derived">
                    <span>Sub {fmtUSD(r.price)}</span>
                    <span>Tax {fmtUSD(r.taxEach)}</span>
                    <span>Card {fmtUSD(r.ccEach)}</span>
                    <span>All-in {fmtUSD(r.allIn)}</span>
                    {scalingRows.length > 1 && (
                      <button type="button" className="ofs-remove" onClick={() => { setOpenTier(null); updateField("ticket_scaling", scalingRows.filter((x) => x.i !== r.i).map((x) => x.raw)); }}>
                        Remove tier
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}

          {Math.abs(scalingTotals.gap) > 0.005 && (
            <div className="ofs-gap ofs-gap--total">
              Adjusted gross is {fmtUSD(Math.abs(scalingTotals.gap), { cents: false })}{" "}
              {scalingTotals.gap > 0 ? "above" : "below"} face value across the tiers flagged above.
              Saving writes that figure to the artist&rsquo;s split basis.
            </div>
          )}

          <div className="ofs-row ofs-row--total">
            <div>Gross potential</div>
            <div className="ofs-num">{scalingTotals.sellable.toLocaleString()}</div>
            <div />
            <div />
            <div className="ofs-num">{fmtUSD(scalingTotals.gross, { cents: false })}</div>
            <div className="ofs-num">{fmtUSD(scalingTotals.net, { cents: false })}</div>
            <div />
          </div>
        </div>

        <div className="ofs-foot">
          <Button
            onClick={() => updateField("ticket_scaling", [...scalingRows.map((x) => x.raw), { name: "General Admission", seats: 0, comps: 0, kills: 0, sellable_cap: 0, price: globalFees.fac + globalFees.tkt, net_price: 0, facility_fee: globalFees.fac, ticketing_fee: globalFees.tkt, artist_fac: artistFacPerTicket(form.ticket_scaling as TicketScalingRow[]) }])}
          >
            + Add tier
          </Button>
          <label className="ofs-fee">
            Facility fee $
            <input type="number" step="0.01" value={globalFees.fac} onChange={(e) => applyFeesToAll(parseFloat(e.target.value) || 0, globalFees.tkt)} />
          </label>
          <label className="ofs-fee">
            Ticketing fee $
            <input type="number" step="0.01" value={globalFees.tkt} onChange={(e) => applyFeesToAll(globalFees.fac, parseFloat(e.target.value) || 0)} />
          </label>
          <span className="filter-spacer" />
          <span className="ofb-rail-sub">Fees apply to every tier · comps and kills come out of the room before sellable</span>
        </div>
      </Card>

      {/* ════════════════════════════════════════════
          CONTRACT SECTION
      ════════════════════════════════════════════ */}
      {/* Not in the mockup — the contract workflow lives here, collapsed. */}
      <details className="ofb-terms">
        <summary>
          <span className="ui-eyebrow">Contract</span>
          <span className="ofb-terms-sub">
            {contract ? `${contract.status} · v${contract.version}` : "none on file — generate or upload"}
          </span>
        </summary>
        <div className="ofb-terms-body">

      {!contract ? (
        /* ── No contract yet ── */
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 8 }}>
          <button
            className="admin-form-submit"
            style={{ padding: "10px 20px" }}
            disabled={contractLoading}
            onClick={async () => {
              if (!offer) return;
              setContractLoading(true);
              setError("");
              try {
                // Build a fallback venue from offer fields if no venue object
                const contractVenue: Venue = venue || {
                  id: offer.venue_id || "",
                  name: String(form.venue || "Venue"),
                  slug: "",
                  logo_url: null,
                  nickname: null,
                  capacity: null,
                  address_street: String(form.venue_address || "").split(",")[0]?.trim() || null,
                  address_city: String(form.venue_address || "").split(",")[1]?.trim() || null,
                  address_state: String(form.venue_address || "").split(",")[2]?.trim() || null,
                  address_zip: String(form.venue_address || "").split(",")[3]?.trim() || null,
                  buyer_name: null,
                  contract_signatory: null,
                  buyer_phone: String(form.venue_phone || "") || null,
                  buyer_email: null,
                  promoter_address: null,
                  ticketing_fee: null,
                  facility_fee: null,
                  tax_rate: null,
                  venue_rebate: null,
                  primary_color: "#ffffff",
                  secondary_color: "#111827",
                  created_at: new Date().toISOString(),
                };
                // Resolve venue_id: offer's venue_id, cookie, or fallback venue's id
                const contractVenueId = offer.venue_id || getCookie("venue-id") || contractVenue.id;
                if (!contractVenueId) {
                  throw new Error("No venue is associated with this offer. Please assign a venue first.");
                }
                // Create contract record
                const res = await fetch("/api/contracts", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    offer_id: offer.id,
                    venue_id: contractVenueId,
                    source: "generated",
                    guarantee: offer.guarantee,
                    deal_type: offer.deal_type,
                    backend_percentage: offer.backend_percentage,
                    deposit_amount: offer.deposit_amount,
                    status: "draft",
                  }),
                });
                if (!res.ok) {
                  const errData = await res.json().catch(() => ({}));
                  throw new Error(errData.error || "Failed to create contract");
                }
                const created: Contract = await res.json();
                setContract(created);

                // Generate PDF
                await exportContractPDF(created, offer, contractVenue);
                setSuccess("Contract generated & PDF downloaded.");
              } catch (err) {
                console.error("Contract generation error:", err);
                setError(err instanceof Error ? err.message : "Failed to generate contract.");
              } finally {
                setContractLoading(false);
              }
            }}
          >
            {contractLoading ? "Generating…" : "Generate Contract"}
          </button>

          <button
            className="admin-header-btn"
            style={{ padding: "10px 20px" }}
            disabled={contractLoading}
            onClick={() => {
              const input = document.createElement("input");
              input.type = "file";
              input.accept = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
              input.onchange = async () => {
                const file = input.files?.[0];
                if (!file || !offer) return;
                setContractLoading(true);
                setError("");
                try {
                  // Upload file
                  const formData = new FormData();
                  formData.append("file", file);
                  const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
                  if (!uploadRes.ok) throw new Error("Upload failed");
                  const { url } = await uploadRes.json();

                  // Create contract record
                  const res = await fetch("/api/contracts", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      offer_id: offer.id,
                      venue_id: offer.venue_id || getCookie("venue-id"),
                      source: "uploaded",
                      file_url: url,
                      file_name: file.name,
                      guarantee: offer.guarantee,
                      deal_type: offer.deal_type,
                      backend_percentage: offer.backend_percentage,
                      deposit_amount: offer.deposit_amount,
                      status: "draft",
                    }),
                  });
                  if (!res.ok) throw new Error("Failed to create contract");
                  const created: Contract = await res.json();
                  setContract(created);
                  setSuccess("Contract uploaded successfully.");
                } catch {
                  setError("Failed to upload contract.");
                } finally {
                  setContractLoading(false);
                }
              };
              input.click();
            }}
          >
            Upload Contract
          </button>
        </div>
      ) : (
        /* ── Contract exists ── */
        <div style={{ marginTop: 8 }}>
          {/* Status badge */}
          <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 16 }}>
            <span
              style={{
                background:
                  contract.status === "signed" ? "rgba(100,200,100,0.15)" :
                  contract.status === "sent" ? "rgba(100,180,255,0.12)" :
                  contract.status === "void" ? "rgba(255,100,100,0.12)" :
                  "rgba(255,200,50,0.12)",
                color:
                  contract.status === "signed" ? "var(--lg-good)" :
                  contract.status === "sent" ? "#6ab4ff" :
                  contract.status === "void" ? "var(--lg-bad)" :
                  "#e8c94a",
                padding: "4px 14px",
                borderRadius: 4,
                fontSize: 13,
                fontWeight: 700,
                textTransform: "uppercase",
              }}
            >
              {contract.status}
            </span>
            <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>
              Source: {contract.source} · v{contract.version}
            </span>
            {contract.signed_at && (
              <span style={{ color: "rgba(255,255,255,0.4)", fontSize: 12 }}>
                Signed: {new Date(contract.signed_at).toLocaleDateString()}
              </span>
            )}
          </div>

          {/* Action buttons */}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
            {/* Download / Generate PDF */}
            <button
              className="admin-header-btn"
              style={{ padding: "8px 16px" }}
              disabled={contractLoading}
              onClick={async () => {
                if (contract.source === "uploaded" && contract.file_url) {
                  window.open(contract.file_url, "_blank");
                } else if (offer) {
                  setContractLoading(true);
                  try {
                    // Use venue or build fallback from offer fields
                    const dlVenue: Venue = venue || {
                      id: offer.venue_id || "", name: String(form.venue || "Venue"), slug: "",
                      logo_url: null, nickname: null, capacity: null,
                      address_street: String(form.venue_address || "").split(",")[0]?.trim() || null,
                      address_city: String(form.venue_address || "").split(",")[1]?.trim() || null,
                      address_state: String(form.venue_address || "").split(",")[2]?.trim() || null,
                      address_zip: String(form.venue_address || "").split(",")[3]?.trim() || null,
                      buyer_name: null, contract_signatory: null, buyer_phone: String(form.venue_phone || "") || null,
                      buyer_email: null, promoter_address: null,
                      ticketing_fee: null, facility_fee: null, tax_rate: null, venue_rebate: null,
                      primary_color: "#ffffff", secondary_color: "#111827",
                      created_at: new Date().toISOString(),
                    };
                    await exportContractPDF(contract, offer, dlVenue);
                  } catch {
                    setError("Failed to generate PDF.");
                  } finally {
                    setContractLoading(false);
                  }
                }
              }}
            >
              {contract.source === "uploaded" ? "Download Contract" : "Download Contract PDF"}
            </button>

            {/* Mark as Sent */}
            {contract.status === "draft" && (
              <button
                className="admin-header-btn"
                style={{
                  padding: "8px 16px",
                  background: "rgba(100,180,255,0.1)",
                  borderColor: "rgba(100,180,255,0.3)",
                  color: "#6ab4ff",
                }}
                disabled={contractLoading}
                onClick={async () => {
                  setContractLoading(true);
                  try {
                    const res = await fetch(`/api/contracts/${contract.id}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ status: "sent" }),
                    });
                    if (!res.ok) throw new Error("Failed");
                    const updated = await res.json();
                    setContract(updated);
                    setSuccess("Contract marked as sent.");
                  } catch {
                    setError("Failed to update contract.");
                  } finally {
                    setContractLoading(false);
                  }
                }}
              >
                Mark as Sent
              </button>
            )}

            {/* Mark as Signed */}
            {(contract.status === "draft" || contract.status === "sent") && (
              <button
                className="admin-form-submit"
                style={{
                  padding: "8px 16px",
                  background: "rgba(100,200,100,0.15)",
                  borderColor: "rgba(100,200,100,0.4)",
                  color: "var(--lg-good)",
                }}
                disabled={contractLoading}
                onClick={async () => {
                  if (!signedByArtist && !signedByBuyer) {
                    setError("Enter at least one signer name before marking as signed.");
                    return;
                  }
                  setContractLoading(true);
                  try {
                    const res = await fetch(`/api/contracts/${contract.id}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        status: "signed",
                        signed_at: new Date().toISOString(),
                        signed_by_artist: signedByArtist || null,
                        signed_by_buyer: signedByBuyer || null,
                      }),
                    });
                    if (!res.ok) throw new Error("Failed");
                    const updated = await res.json();
                    setContract(updated);
                    setSuccess("Contract marked as signed.");
                  } catch {
                    setError("Failed to update contract.");
                  } finally {
                    setContractLoading(false);
                  }
                }}
              >
                ✓ Mark as Signed
              </button>
            )}

            {/* Upload countersigned copy */}
            <button
              className="admin-header-btn"
              style={{ padding: "8px 16px" }}
              disabled={contractLoading}
              onClick={() => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = ".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                input.onchange = async () => {
                  const file = input.files?.[0];
                  if (!file) return;
                  setContractLoading(true);
                  try {
                    const formData = new FormData();
                    formData.append("file", file);
                    const uploadRes = await fetch("/api/upload", { method: "POST", body: formData });
                    if (!uploadRes.ok) throw new Error("Upload failed");
                    const { url } = await uploadRes.json();

                    const res = await fetch(`/api/contracts/${contract.id}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        file_url: url,
                        file_name: file.name,
                        version: (contract.version || 1) + 1,
                      }),
                    });
                    if (!res.ok) throw new Error("Failed");
                    const updated = await res.json();
                    setContract(updated);
                    setSuccess("Countersigned copy uploaded.");
                  } catch {
                    setError("Failed to upload countersigned copy.");
                  } finally {
                    setContractLoading(false);
                  }
                };
                input.click();
              }}
            >
              Upload Countersigned Copy
            </button>
          </div>

          {/* Signed-by fields (visible when not yet signed) */}
          {contract.status !== "signed" && contract.status !== "void" && (
            <div className="admin-form-grid" style={{ maxWidth: 500 }}>
              <label className="admin-form-label">
                Signed by Artist
                <input
                  type="text"
                  className="admin-form-input"
                  value={signedByArtist}
                  onChange={(e) => setSignedByArtist(e.target.value)}
                  placeholder="Artist or agent name"
                />
              </label>
              <label className="admin-form-label">
                Signed by Buyer
                <input
                  type="text"
                  className="admin-form-input"
                  value={signedByBuyer}
                  onChange={(e) => setSignedByBuyer(e.target.value)}
                  placeholder="Buyer / promoter name"
                />
              </label>
            </div>
          )}

          {/* Show signer info if already signed */}
          {contract.status === "signed" && (
            <div style={{ fontSize: 13, color: "rgba(255,255,255,0.6)", marginTop: 8 }}>
              {contract.signed_by_artist && <div>Artist: <strong style={{ color: "#fff" }}>{contract.signed_by_artist}</strong></div>}
              {contract.signed_by_buyer && <div>Buyer: <strong style={{ color: "#fff" }}>{contract.signed_by_buyer}</strong></div>}
            </div>
          )}
        </div>
      )}
        </div>
      </details>
      </>
      )}

      {activeTab === "pnl" && (() => {
        // ── P&L Calculations ──
        const scaling = Array.isArray(form.ticket_scaling) ? form.ticket_scaling as Array<Record<string, number>> : [];
        const fixedExp = Array.isArray(form.fixed_expenses) ? form.fixed_expenses as Array<{name: string; amount: number}> : [];

        const totalFixed = fixedExp.reduce((s, e) => s + (Number(e.amount) || 0), 0);
        // Take the rail's figures rather than re-summing the stored rows.
        // This tab summed `e.amount`, which goes stale the moment a ticket
        // price changes and is only rewritten on save -- and on an offer not
        // yet re-saved it still holds the old hand-entered card line. One
        // computation, so the two tabs cannot disagree.
        const totalVariable = live.totalVariable;
        const totalExpenses = totalFixed + totalVariable;

        // One chain, from lib/offers/totals.ts — the same one the rail, the
        // save payload, the PDF and the Excel export all read. This tab used
        // to recompute gross, adjusted gross, tax and net itself, which is
        // how it came to disagree with the rail about the same offer twice.
        const grossPotential = live.grossPotential;
        const adjGross = live.adjGross;
        const taxRate = live.taxRatePct;
        const taxMethod = (form.tax_method as string) || "multiplier";
        const taxAmount = live.taxAmount;
        const netPotential = live.netPotential;

        const guarantee = Number(form.guarantee) || 0;
        const dealType = String(form.deal_type || "FLAT");

        // What the artist earns on top of the guarantee — artistPayout() via
        // lib/offers/totals, the same figure the rail and the documents use.
        // VS/BONUS: the overage above the guarantee. PLUS: the whole backend.
        const backendAmount = live.artistBackend;
        const artistTotal = live.artistTotal;

        // For FLAT / PLUS / BONUS deals, the guarantee is the "Talent" line in
        // fixed_expenses (kept in step by syncTalentLine). It's already in
        // totalExpenses — do NOT subtract it again in breakeven or P&L. Only VS
        // deals treat the guarantee as a separate outflow from show expenses.
        const guaranteeInExpenses = guaranteeIsExpense(dealType);

        // Breakeven
        const tierCount = scaling.length || 1;
        const avgTicketPrice = tierCount > 0
          ? scaling.reduce((s, r) => s + (Number(r.net_price) || 0), 0) / tierCount
          : 0;
        // For FLAT: no extra artist cost beyond expenses. For PLUS/BONUS: add just the backend
        // (guarantee already in expenses). For VS: add the full artist total.
        const artistCostForBreakeven = guaranteeInExpenses ? backendAmount : artistTotal;
        const breakevenOffer = avgTicketPrice > 0
          ? Math.round(((totalExpenses + artistCostForBreakeven) / avgTicketPrice) * 100) / 100
          : 0;

        // Ancillary totals
        const ancillaryTotal = ancillaryItems.reduce((s, item) => s + (item.income - item.expenses), 0);

        // Final P&L — avoid double-counting the guarantee when it's already in expenses
        const netTicketRevenue = netPotential;
        const totalAllExpenses = guaranteeInExpenses
          ? (totalExpenses + backendAmount)
          : (totalExpenses + guarantee + backendAmount);
        const finalPnl = (netTicketRevenue + ancillaryTotal) - totalAllExpenses;

        // P&L at sellout (without ancillary)
        const pnlOffer = netPotential - totalAllExpenses;

        const fmtDollar = (v: number) => {
          const abs = Math.abs(v);
          const formatted = abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          return v < 0 ? `$(${formatted})` : `$${formatted}`;
        };

        const fixedRows = Array.isArray(form.fixed_expenses) ? (form.fixed_expenses as ExpenseItem[]) : [];
        const isDoorDeal = dealType.toUpperCase() === "DOOR";
        // The user's own rate lines. The card surcharge is derived, not typed,
        // so it is excluded here and rendered as a locked row beneath them.
        const varRows = live.ownVarExp as Array<{ name: string; rate: number; amount: number }>;

        return (
        <div className="ofb-stack">

          {/* ── Show expenses — where the mockup puts them ── */}
          <Card title="Show expenses — offer estimate" sub="Fixed amounts and rates on gross; the rate lines recompute as scaling changes">
            <div className="ofe">
              {fixedRows.map((e, i) => {
                const isTalent = String(e.name || "").trim().toLowerCase() === TALENT_LINE.toLowerCase();
                if (isTalent) {
                  // Set by the deal, not typed — see syncTalentLine.
                  return (
                    <div key={`f${i}`} className="ofe-row ofe-row--locked">
                      <span className="ofe-name ofe-name--static">
                        {e.name}
                        <span className="ofe-lock" title="Follows the guarantee on FLAT, PLUS and BONUS deals; zero on VS, where the guarantee comes out of the artist's share">auto</span>
                      </span>
                      <span className="ofe-kind">Fixed</span>
                      <span className="ofe-var">
                        <span className="ofe-derived-note">
                          {guaranteeIsExpense(String(form.deal_type || "")) ? "= guarantee" : isDoorDeal ? "Door — no guarantee" : "VS — paid from the split"}
                        </span>
                        <b>{fmtUSD(Number(e.amount) || 0)}</b>
                      </span>
                    </div>
                  );
                }
                return (
                <div key={`f${i}`} className="ofe-row">
                  <input
                    className="ofe-name"
                    value={e.name}
                    placeholder="Expense"
                    onChange={(ev) => {
                      const f = [...fixedRows];
                      f[i] = { ...f[i], name: ev.target.value };
                      updateField("fixed_expenses", f);
                    }}
                  />
                  {isDoorDeal ? (
                    <button
                      type="button"
                      className={`ofe-kind ofe-kind--toggle${e.off_top ? " is-top" : ""}`}
                      aria-pressed={!!e.off_top}
                      title={e.off_top ? "Comes off the door before the split — click to make it a venue cost" : "Venue cost after the split — click to take it off the door first"}
                      onClick={() => {
                        const f = [...fixedRows];
                        f[i] = { ...f[i], off_top: !f[i].off_top };
                        updateField("fixed_expenses", f);
                      }}
                    >
                      {e.off_top ? "Off the top" : "Fixed"}
                    </button>
                  ) : (
                    <span className="ofe-kind">Fixed</span>
                  )}
                  <input
                    className="ofe-amt"
                    type="number"
                    step="0.01"
                    value={e.amount || ""}
                    onChange={(ev) => {
                      const f = [...fixedRows];
                      f[i] = { ...f[i], amount: parseFloat(ev.target.value) || 0 };
                      updateField("fixed_expenses", f);
                    }}
                  />
                </div>
                );
              })}
              {varRows.map((e, i) => {
                // A rate line is a percentage of ticket receipts, so it runs on
                // the sub-total. Gross now includes the card fee, which is not
                // ticket revenue and must not raise ASCAP.
                const liveAmount = Math.round((Number(e.rate) || 0) * live.subtotalGross * 100) / 100;
                return (
                  <div key={`v${i}`} className="ofe-row">
                    <span className="ofe-name ofe-name--static">{e.name}</span>
                    <span className="ofe-kind ofe-kind--var">Variable</span>
                    <span className="ofe-var">
                      <input
                        type="number"
                        step="0.0001"
                        value={e.rate}
                        onChange={(ev) => {
                          const v = [...varRows];
                          const rate = parseFloat(ev.target.value) || 0;
                          v[i] = { ...v[i], rate, amount: Math.round(live.subtotalGross * rate * 100) / 100 };
                          // Own rows only -- buildSavePayload re-appends the
                          // derived card line, so writing it back here too
                          // would leave two of them in the record.
                          updateField("variable_expenses", v);
                        }}
                      />
                      <b>{fmtUSD(liveAmount)}</b>
                    </span>
                  </div>
                );
              })}

              {/* Derived, not typed. See lib/offers/cardExpense.ts. */}
              <div className="ofe-row ofe-row--locked">
                <span className="ofe-name ofe-name--static">
                  {CARD_EXPENSE_NAME}
                  <span className="ofe-lock" title="Set by the card rate, not editable">locked</span>
                </span>
                {/* On a door deal the card fee is taken out before the split
                    (artistPayout's cardSurcharge), so it reads as one. */}
                {isDoorDeal ? (
                  <span className="ofe-kind is-top" title="Paid before the band's split — the door is face value, with the card fee already out">Off the top</span>
                ) : (
                  <span className="ofe-kind ofe-kind--var">Variable</span>
                )}
                <span className="ofe-var">
                  <span className="ofe-derived-note" title="Stripe charges the flat fee once per order. An offer assumes one ticket per order, which is the conservative end — a larger basket costs less, never more.">
                    {/* Three decimals, because the per-ticket figure is not a
                        round cent and fmtUSD would show $0.996 as "$1.00" --
                        which reads as though the rate had been rounded. */}
                    {live.cardExpense.tickets.toLocaleString()} orders × $
                    {live.cardExpense.perTicket.toFixed(3)}
                  </span>
                  <b>{fmtUSD(live.cardExpense.amount)}</b>
                </span>
              </div>
            </div>
            <div className="ofe-foot">
              <Button onClick={() => updateField("fixed_expenses", [...fixedRows, { name: "", amount: 0 }])}>+ New expense</Button>
              <span className="filter-spacer" />
              <span className="ofe-total">
                <span>Total show costs</span>
                <b>{fmtUSD(live.totalExpenses)}</b>
              </span>
            </div>
          </Card>

          <details className="ofb-terms">
            <summary>
              <span className="ui-eyebrow">More</span>
              <span className="ofb-terms-sub">breakeven · potential at sellout · ancillary revenue · profit &amp; loss</span>
            </summary>
            <div className="ofb-terms-body ofb-stack">

          <div className="ofb-pair">
            {/* ── Section A: Breakeven Point ── */}
            <div className="card ofb-card">
              <div className="card-head"><h3>Breakeven point</h3></div>
              <div className="card-sub">Based on the offer</div>
              <div className="offer-potential-grid">
                <div className="offer-potential-col">
                  <div className="offer-potential-row"><span>Total Expenses:</span><strong>${totalExpenses.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row"><span>Artist Pot (at Walkout):</span><strong>${artistTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row"><span>Avg Ticket Price (Net):</span><strong>${avgTicketPrice.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row">
                    <span style={{ fontWeight: 700 }}>Breakeven:</span>
                    <strong style={{ color: "#ffffff", fontSize: 16 }}>{breakevenOffer.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} tickets</strong>
                  </div>
                  <div className="offer-potential-row">
                    <span style={{ fontWeight: 700 }}>Tickets to Pay Band:</span>
                    <strong style={{ color: "#ffffff", fontSize: 16 }}>{avgTicketPrice > 0 ? (guarantee / avgTicketPrice).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "0.00"} tickets</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* ── Section B: Potential at Sellout ── */}
            <div className="card ofb-card">
              <div className="card-head"><h3>Potential at sellout</h3></div>
              <div className="card-sub">Based on the offer</div>
              <div className="offer-potential-grid">
                <div className="offer-potential-col">
                  <div className="offer-potential-row"><span>Gross Potential:</span><strong>${grossPotential.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row"><span>Adj. Gross Potential:</span><strong>${adjGross.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row"><span>Tax ({taxRate}% — {taxMethod}):</span><strong>${taxAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row"><span>Net Potential:</span><strong>${netPotential.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row"><span>Total Expenses:</span><strong>${totalExpenses.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  <div className="offer-potential-row">
                    <span style={{ fontWeight: 700 }}>P&amp;L (Offer):</span>
                    <strong style={{ color: pnlOffer >= 0 ? "var(--lg-good)" : "var(--lg-bad)" }}>{fmtDollar(pnlOffer)}</strong>
                  </div>
                </div>
                <div className="offer-potential-col">
                  <h3 className="offer-expenses-heading">Artist Potential at Sellout</h3>
                  <div className="offer-potential-row"><span>Guarantee:</span><strong>${guarantee.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  {dealType !== "FLAT" && (
                    <div className="offer-potential-row"><span>Backend ({dealType}):</span><strong>${backendAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  )}
                  <div className="offer-potential-row highlight"><span>Artist Total:</span><strong>${artistTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  {dealType !== "FLAT" && (
                    <div className="offer-potential-row"><span>Artist Lift:</span><strong style={{ color: "#ffffff" }}>${backendAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* ── Section C: Ancillary Revenue ── */}
          <div className="card ofb-card">
          <div className="card-head"><h3>Ancillary revenue</h3></div>
          <div className="ofb-table-scroll">
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                  <th style={{ textAlign: "left", padding: "8px 12px", color: "rgba(255,255,255,0.5)", fontWeight: 600 }}>Category</th>
                  <th style={{ textAlign: "right", padding: "8px 12px", color: "rgba(255,255,255,0.5)", fontWeight: 600 }}>Income</th>
                  <th style={{ textAlign: "right", padding: "8px 12px", color: "rgba(255,255,255,0.5)", fontWeight: 600 }}>Expenses</th>
                  <th style={{ textAlign: "right", padding: "8px 12px", color: "rgba(255,255,255,0.5)", fontWeight: 600 }}>Total</th>
                </tr>
              </thead>
              <tbody>
                {ancillaryItems.map((item, idx) => (
                  <tr key={idx} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <td style={{ padding: "6px 12px", color: "rgba(255,255,255,0.8)" }}>{item.name}</td>
                    <td style={{ padding: "6px 12px", textAlign: "right" }}>
                      <input
                        type="number"
                        className="admin-form-input"
                        style={{ width: 100, textAlign: "right", padding: "4px 8px", fontSize: 16 }}
                        value={item.income || ""}
                        onChange={(e) => {
                          const updated = [...ancillaryItems];
                          updated[idx] = { ...updated[idx], income: parseFloat(e.target.value) || 0 };
                          setAncillaryItems(updated);
                        }}
                        step="0.01"
                        placeholder="0.00"
                      />
                    </td>
                    <td style={{ padding: "6px 12px", textAlign: "right" }}>
                      <input
                        type="number"
                        className="admin-form-input"
                        style={{ width: 100, textAlign: "right", padding: "4px 8px", fontSize: 16 }}
                        value={item.expenses || ""}
                        onChange={(e) => {
                          const updated = [...ancillaryItems];
                          updated[idx] = { ...updated[idx], expenses: parseFloat(e.target.value) || 0 };
                          setAncillaryItems(updated);
                        }}
                        step="0.01"
                        placeholder="0.00"
                      />
                    </td>
                    <td style={{ padding: "6px 12px", textAlign: "right", fontWeight: 600, color: (item.income - item.expenses) >= 0 ? "var(--lg-good)" : "var(--lg-bad)" }}>
                      {fmtDollar(item.income - item.expenses)}
                    </td>
                  </tr>
                ))}
                <tr style={{ borderTop: "2px solid rgba(255,255,255,0.15)" }}>
                  <td style={{ padding: "8px 12px", fontWeight: 700, color: "#fff" }}>Total</td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontWeight: 700, color: "#fff" }}>
                    ${ancillaryItems.reduce((s, i) => s + i.income, 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontWeight: 700, color: "#fff" }}>
                    ${ancillaryItems.reduce((s, i) => s + i.expenses, 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td style={{ padding: "8px 12px", textAlign: "right", fontWeight: 700, color: ancillaryTotal >= 0 ? "var(--lg-good)" : "var(--lg-bad)" }}>
                    {fmtDollar(ancillaryTotal)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          </div>

          {/* ── Section D: Profit & Loss Summary ── */}
          <div className="card ofb-card">
          <div className="card-head"><h3>Profit &amp; loss</h3></div>
          <div className="card-sub">Based on actuals where entered, the offer otherwise</div>
          <div className="offer-potential-grid">
            <div className="offer-potential-col">
              <div className="offer-potential-row"><span>Net Ticket Revenue:</span><strong>${netTicketRevenue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
              <div className="offer-potential-row"><span>Ancillary Revenue:</span><strong>{fmtDollar(ancillaryTotal)}</strong></div>
              <div style={{ height: 12 }} />
              <div className="offer-potential-row">
                <span>Artist Guarantee{guaranteeInExpenses ? " (in Show Expenses)" : ""}:</span>
                <strong style={{ opacity: guaranteeInExpenses ? 0.55 : 1 }}>
                  ${guarantee.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>
              </div>
              {dealType !== "FLAT" && backendAmount > 0 && (
                <div className="offer-potential-row"><span>Backend ({dealType}):</span><strong>${backendAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
              )}
              <div className="offer-potential-row"><span>Show Expenses{guaranteeInExpenses ? " (incl. Talent)" : ""}:</span><strong>${totalExpenses.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></div>
              <div className="offer-potential-row">
                <span style={{ fontWeight: 700 }}>Total Expenses:</span>
                <strong style={{ color: "var(--lg-bad)" }}>${totalAllExpenses.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div style={{ height: 12 }} />
              <div className="offer-potential-row" style={{ padding: "12px 16px" }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>P&amp;L:</span>
                <strong style={{ color: finalPnl >= 0 ? "var(--lg-good)" : "var(--lg-bad)", fontSize: 16 }}>{fmtDollar(finalPnl)}</strong>
              </div>
            </div>
          </div>
          </div>

            </div>
          </details>
        </div>
        );
      })()}

      {activeTab === "deal_lab" && (() => {
        const scalingArr = Array.isArray(form.ticket_scaling)
          ? (form.ticket_scaling as Array<Record<string, number>>)
          : [];
        const fixedArr = Array.isArray(form.fixed_expenses)
          ? (form.fixed_expenses as Array<{ name: string; amount: number }>)
          : [];
        const varArr = Array.isArray(form.variable_expenses)
          ? (form.variable_expenses as Array<{ name: string; rate: number }>)
          : [];
        const totalCapacity = scalingArr.reduce(
          (s, r) => s + (Number(r.sellable_cap) || 0),
          0
        );
        const rawBackend = form.backend_percentage;
        const backendPct =
          rawBackend === null || rawBackend === undefined || rawBackend === ""
            ? null
            : Number(rawBackend);
        return (
          <div className="ofb-stack">
            {/* Keyed on the offer's own figures: edit the offer and the lab
                re-baselines by remounting, rather than syncing in an effect. */}
            <DealLevers
              key={`${walkoutBasis.guarantee}-${walkoutBasis.backendPct}-${walkoutBasis.totalFixed}-${scalingRows[0]?.netPrice ?? 0}`}
              basis={walkoutBasis}
              faceTier={scalingRows[0] ?? null}
              onCopy={(patch) => {
                if (patch.guarantee !== undefined) updateField("guarantee", patch.guarantee);
                if (patch.backendPct !== undefined) updateField("backend_percentage", String(patch.backendPct));
                if (patch.facePrice !== undefined && scalingRows[0]) {
                  setTier(scalingRows[0].i, {
                    net_price: patch.facePrice,
                    price: patch.facePrice + scalingRows[0].facFee + scalingRows[0].tktFee,
                  });
                }
              }}
            />

            <details className="ofb-terms">
              <summary>
                <span className="ui-eyebrow">Full deal lab</span>
                <span className="ofb-terms-sub">five structures side by side — flat, vs, plus, door split, tiered bonus</span>
              </summary>
              <div className="ofb-terms-body">
          <DealLabPanel
            inputs={{
              gross_potential_full: live.grossPotential,
              adj_gross_full: live.adjGross,
              net_potential_full: live.netPotential,
              total_capacity: totalCapacity,
              fixed_expenses: fixedArr.map((e) => ({
                name: String(e.name ?? ""),
                amount: Number(e.amount) || 0,
              })),
              variable_expense_rates: varArr.map((e) => ({
                name: String(e.name ?? ""),
                rate: Number(e.rate) || 0,
              })),
              offer_guarantee: Number(form.guarantee) || 0,
              offer_deal_type:
                (form.deal_type as "FLAT" | "VS" | "PLUS" | "BONUS" | "DOOR") ?? null,
              offer_backend_percentage: backendPct,
            }}
          />
              </div>
            </details>
          </div>
        );
      })()}

      </div>
      <OfferRail
        basis={walkoutBasis}
        doorOffTop={String(form.deal_type || "").toUpperCase() === "DOOR" ? offTopNames(form.fixed_expenses as ExpenseItem[]) : []}
        facPerTicket={artistFacPerTicket(form.ticket_scaling as TicketScalingRow[])}
        showWalkouts={activeTab !== "deal_lab"}
        venueId={venue?.id || offer.venue_id || getCookie("venue-id") || null}
        agentEmail={String(form.agent_email || "")}
        assistantEmail={String(form.agent_assistant_email || "")}
        onAssistantEmail={(email) => updateField("agent_assistant_email", email)}
        saving={saving}
        exporting={exporting}
        onSave={handleSave}
        onExport={() => exportPDF("venue")}
        onSend={openSend}
      />
      </div>
      {addingVenue && (
        <NewVenueModal
          start={{
            name: String(form.venue || ""),
            address: String(form.venue_address || ""),
            phone: String(form.venue_phone || ""),
            // The offer's own pricing, so the show sells at what was offered.
            ticketingFee: Number((form.ticket_scaling as TicketScalingRow[] | undefined)?.[0]?.ticketing_fee ?? NaN),
            facilityFee: Number((form.ticket_scaling as TicketScalingRow[] | undefined)?.[0]?.facility_fee ?? NaN),
            taxRate: form.tax_rate != null ? Number(form.tax_rate) : undefined,
            taxMethod: form.tax_method === "divisor" ? "divisor" : "multiplier",
          }}
          onClose={() => setAddingVenue(false)}
          onCreated={(v) => {
            setEventVenues((prev) => [...prev, v].sort((x, y) => x.name.localeCompare(y.name)));
            updateField("event_venue_id", v.id);
            updateField("venue", v.name);
            if (v.full_address) updateField("venue_address", v.full_address);
            setAddingVenue(false);
            setSuccess(`${v.name} added as a venue. Save the offer to keep the link.`);
          }}
        />
      )}
      {sendOpen && (
        <Modal
          title="Send offer to agent"
          sub="Sent through the platform with the offer sheet attached, locked. The agent's copy stops before your venue numbers."
          onClose={() => !sending && setSendOpen(false)}
          width={620}
          footer={
            <>
              <Button variant="ghost" onClick={() => exportPDF("agent")} disabled={exporting || sending}>
                {exporting ? "Generating…" : "Preview attachment"}
              </Button>
              <span className="filter-spacer" />
              <Button onClick={() => setSendOpen(false)} disabled={sending}>Cancel</Button>
              <Button onClick={() => handleSend(true)} disabled={sending || !sendDraft.subject}>
                Send test to me
              </Button>
              <Button variant="primary" onClick={() => handleSend()} disabled={sending || !sendRecipients.to || !sendDraft.subject}>
                {sending ? "Sending…" : `Send to ${sendRecipients.to || "agent"}`}
              </Button>
            </>
          }
        >
          <div className="ofb-send">
            <Field label="From">
              <select value={sendDraft.fromDomain} onChange={(e) => setSendDraft((d) => ({ ...d, fromDomain: e.target.value }))}>
                {Object.values(OPERATORS).map((o) => (
                  <option key={o.domain} value={o.domain}>{o.copyright} &lt;{offersAddress(o)}&gt;</option>
                ))}
              </select>
            </Field>
            <Field label="To">
              <div className="ofb-send-attach">{sendRecipients.to || "Add the agent's email on the Details tab first."}</div>
            </Field>
            <Field label="CC" hint="Offers only go to the agent and their assistant. Replies come back to you, not to offers@.">
              <div className="ofb-send-attach">{[sendRecipients.cc, "You"].filter(Boolean).join(", ")}</div>
            </Field>
            <Field label="Subject">
              <input value={sendDraft.subject} onChange={(e) => setSendDraft((d) => ({ ...d, subject: e.target.value }))} />
            </Field>
            <Field label="Message" hint="The deal terms and what the artist walks with at sellout are added below it.">
              <textarea rows={7} value={sendDraft.message} onChange={(e) => setSendDraft((d) => ({ ...d, message: e.target.value }))} />
            </Field>
            <div className="ofb-send-attach">
              Attached: {String(form.artist_name || "Offer")} offer sheet (.xlsx, locked, no venue numbers). Saving happens first, so they get what&apos;s on file.
            </div>
            {sendNote && <div className="ofb-banner ofb-banner--good">{sendNote}</div>}
            {sendError && <div className="ofb-banner ofb-banner--bad">{sendError}</div>}
          </div>
        </Modal>
      )}
    </div>
  );
}
