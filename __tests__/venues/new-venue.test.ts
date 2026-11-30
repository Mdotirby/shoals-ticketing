import { newVenueRow, splitAddress } from "@/lib/venues/newVenue";

describe("newVenueRow", () => {
  it("builds the row the way Flobama was added", () => {
    expect(newVenueRow({
      name: " Flobama Music Hall ", street: "311 N Court Street", city: "Florence", state: "al", zip: "35630",
      ticketingFee: "3", facilityFee: "", taxPercent: "9.5", taxMethod: "multiplier",
    }).row).toMatchObject({
      name: "Flobama Music Hall",
      full_address: "311 N Court Street, Florence, AL 35630",
      ticketing_fee: 3,
      facility_fee: 0,
      tax_rate: 0.095,
      tax_method: "multiplier",
      capacity: null,
    });
  });

  it("refuses a missing name, a negative fee and a tax that's really a rate", () => {
    expect(newVenueRow({}).error).toBeTruthy();
    expect(newVenueRow({ name: "X", ticketingFee: "-1" }).error).toBeTruthy();
    expect(newVenueRow({ name: "X", taxPercent: "95" }).error).toBeTruthy();
  });
});

describe("splitAddress", () => {
  it("splits a full address, and keeps what it can't split as the street", () => {
    expect(splitAddress("311 N Court Street, Florence, AL 35630")).toEqual({ street: "311 N Court Street", city: "Florence", state: "AL", zip: "35630" });
    expect(splitAddress("Somewhere downtown")).toEqual({ street: "Somewhere downtown", city: "", state: "", zip: "" });
  });
});
