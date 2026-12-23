import { describe, expect, it } from "vitest";
import type { User } from "@workspace/api-client-react";
import { PEOPLE_HEADER, parsePeopleSheet, peopleExportRow, type PeopleDefaults } from "@/lib/people-sheet";
import { parseCsv, tidyRows, toCsv } from "@/lib/sheet-file";

/** Download list → CSV text → Add many import must give back every field unchanged. */

const person = (p: Partial<User> & Pick<User, "id" | "name" | "role">): User =>
  ({ email: null, city: "Pune", mobile: null, language: "en", stage: null, icId: null, ...p }) as User;

const supervisor = person({ id: 1, name: "Sunita Rao", role: "supervisor", email: "sunita.rao@example.com", city: "Pune", language: "mr" });
const trainer = person({ id: 2, name: "विजय पाटील", role: "trainer", email: "", city: "Nashik", language: "mr" });
const people: User[] = [
  supervisor,
  trainer,
  person({ id: 3, name: "रवि कुमार", role: "fo", email: "ravi.kumar@example.com", city: "Pune", mobile: "9876543210", language: "hi", stage: "ojt", icId: 1 }),
  person({ id: 4, name: "स्नेहा देशपांडे", role: "fo", email: "sneha@example.com", city: "मुंबई", mobile: "+91 98200 11223", language: "mr", stage: "production", icId: 2 }),
  person({ id: 5, name: 'Patel, Asha "Ashu"', role: "fo", email: "asha.patel@example.com", city: "Surat, Gujarat", language: "kn", stage: "production" }),
  person({ id: 6, name: "=HYPERLINK(\"x\")", role: "fo", email: "formula@example.com", city: "-Pune", mobile: "+91 99999 00000", language: "te", stage: "ojt", icId: 1 }),
  person({ id: 7, name: "@admin", role: "admin", email: "admin@example.com", city: "Bengaluru", language: "en" }),
  person({ id: 8, name: "Line\nBreak", role: "trainer", email: "lb@example.com", city: "Hyderabad", language: "te" }),
];

// Defaults deliberately differ from every exported value, so a column silently falling back would fail.
const defaults: PeopleDefaults = { city: "DEFAULT-CITY", role: "trainer", language: "kn", stage: "ojt" };

function roundTrip(list: User[]) {
  const byId = new Map(people.map((u) => [u.id, u]));
  const csv = toCsv([PEOPLE_HEADER, ...list.map((u) => peopleExportRow(u, byId))]);
  const parsed = parsePeopleSheet(tidyRows(parseCsv(csv)), defaults, [supervisor, trainer]);
  if (!parsed) throw new Error("headers not found");
  return parsed;
}

describe("People download re-imports unchanged", () => {
  it("finds every column", () => {
    const { cols } = roundTrip(people);
    for (const [k, v] of Object.entries(cols)) expect(v, k).toBeGreaterThanOrEqual(0);
  });

  it("brings back every field for every person", () => {
    const { people: back } = roundTrip(people);
    expect(back).toHaveLength(people.length);
    back.forEach((got, i) => {
      const u = people[i];
      expect(got.name).toBe(u.name);
      expect(got.email).toBe(u.email ?? "");
      expect(got.city).toBe(u.city);
      expect(got.mobile).toBe(u.mobile ?? "");
      expect(got.role).toBe(u.role);
      expect(got.language).toBe(u.language);
      if (u.role === "fo") {
        expect(got.stage).toBe(u.stage);
        expect(got.icId).toBe(u.icId ? String(u.icId) : "");
        const ic = u.icId ? people.find((p) => p.id === u.icId) : undefined;
        expect(got.icText).toBe(ic ? ic.email || ic.name : undefined);
      }
    });
  });

  it("matches the IC by email, or by name when the IC has no email", () => {
    const { people: back } = roundTrip(people);
    expect(back[2].icText).toBe("sunita.rao@example.com");
    expect(back[2].icId).toBe("1");
    expect(back[3].icText).toBe("विजय पाटील");
    expect(back[3].icId).toBe("2");
  });

  it("keeps names with commas and quotes, and Hindi/Marathi text, intact in the CSV", () => {
    const { people: back } = roundTrip(people);
    expect(back[4].name).toBe('Patel, Asha "Ashu"');
    expect(back[4].city).toBe("Surat, Gujarat");
    expect(back[0].language).toBe("mr");
    expect(back[2].name).toBe("रवि कुमार");
    expect(back[3].city).toBe("मुंबई");
  });

  it("removes the formula-safety apostrophe on the way back in", () => {
    const byId = new Map(people.map((u) => [u.id, u]));
    expect(peopleExportRow(people[5], byId)[0]).toBe("'=HYPERLINK(\"x\")");
    const { people: back } = roundTrip(people);
    expect(back[5].name).toBe('=HYPERLINK("x")');
    expect(back[5].city).toBe("-Pune");
    expect(back[5].mobile).toBe("+91 99999 00000");
    expect(back[6].name).toBe("@admin");
  });

  it("keeps a real leading apostrophe that wasn't added by the download", () => {
    const { people: back } = roundTrip([person({ id: 9, name: "'Tis Ravi", role: "fo", email: "t@example.com", stage: "ojt" })]);
    expect(back[0].name).toBe("'Tis Ravi");
  });
});
