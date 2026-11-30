import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth/can";
import { writeAudit } from "@/lib/auth/audit";
import { createAdminClient } from "@/lib/supabase-server";
import { newVenueRow } from "@/lib/venues/newVenue";

// POST /api/event-venues — add a room a show can play in. Its fees and tax are
// what buyers pay at checkout, so only roles that set ticket prices can add one.
export async function POST(request: Request) {
  const guard = await requireCapability("ticket_scaling", { write: true });
  if (!guard.ok) return guard.response;

  const parsed = newVenueRow(await request.json().catch(() => ({})));
  if (!parsed.row) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const admin = createAdminClient();
  // One record per room, or a show and its offer drift apart picking twins.
  const { data: same } = await admin
    .from("event_venues")
    .select("id, name")
    .ilike("name", parsed.row.name.replace(/([\\%_])/g, "\\$1"))
    .limit(1);
  if (same?.length) {
    return NextResponse.json({ error: `${same[0].name} is already a venue. Pick it from the list.`, existing: same[0] }, { status: 409 });
  }

  const { data, error } = await admin.from("event_venues").insert(parsed.row).select("*").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await writeAudit(guard.actor, {
    action: "event_venue.created",
    targetType: "event_venue",
    targetId: data.id,
    detail: { name: data.name, ticketing_fee: data.ticketing_fee, facility_fee: data.facility_fee, tax_rate: data.tax_rate },
  });
  return NextResponse.json(data, { status: 201 });
}
