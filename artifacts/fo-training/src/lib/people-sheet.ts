import type { Language, Role, Stage, User } from "@workspace/api-client-react";
import { LANG, ROLE } from "@/lib/fmt";
import { matchHeaders, sheetSafe } from "@/lib/sheet-file";

/**
 * The People spreadsheet: the Download list export and the Add many import share these columns,
 * so an admin can download, edit in Excel, and bring the file back.
 */

export const PEOPLE_HEADER = ["Name", "Email", "City", "Mobile", "IC", "Role", "Language", "Stage", "FO ID"];

export const PEOPLE_FILE_FIELDS = {
  name: ["name", "full name", "fo name", "person"],
  email: ["email", "email address", "e-mail", "mail", "email id"],
  city: ["city", "location", "town"],
  mobile: ["mobile", "phone", "mobile number", "phone number", "contact", "mobile no", "contact number"],
  ic: ["ic", "in charge", "in-charge", "incharge", "ic name", "ic email", "supervisor", "trainer", "reports to", "manager"],
  language: ["language", "lang"],
  stage: ["stage"],
  role: ["role"],
};

/** Cells a spreadsheet app would run as a formula (e.g. a name starting with "="). */
const FORMULA_LIKE = (c: string) => /^[=@]/.test(c) || /^[+-][^0-9\s]/.test(c);

/** Prefixes an apostrophe so spreadsheet apps show the text instead of running it as a formula. */
export const formulaSafe = sheetSafe;

/** Undoes formulaSafe when a downloaded file comes back in. */
export const unFormulaSafe = (c: string) => (c.startsWith("'") && FORMULA_LIKE(c.slice(1)) ? c.slice(1) : c);

/** One People row as written by Download list. */
export function peopleExportRow(u: User, byId: Map<number, User>): string[] {
  const ic = u.role === "fo" && u.icId ? byId.get(u.icId) : undefined;
  return [
    u.name, u.email ?? "", u.city, u.mobile ?? "", ic ? (ic.email || ic.name) : "",
    ROLE[u.role] ?? u.role, LANG[u.language] ?? u.language,
    u.role === "fo" && u.stage ? (u.stage === "production" ? "Production" : "OJT") : "",
    u.foCode ?? "",
  ].map(formulaSafe);
}

/** Matches an IC written as an email or a name to one supervisor/trainer. Ambiguous names don't match. */
export function findIc(text: string, ics: User[]) {
  const t = text.trim().toLowerCase();
  if (!t) return undefined;
  const byEmail = ics.find((u) => u.email?.toLowerCase() === t);
  if (byEmail) return byEmail;
  const byName = ics.filter((u) => u.name.trim().toLowerCase() === t);
  return byName.length === 1 ? byName[0] : undefined;
}

function pickKey(text: string, map: Record<string, string>) {
  const t = text.trim().toLowerCase();
  return Object.entries(map).find(([k, v]) => k === t || v.toLowerCase() === t)?.[0];
}

export type PeopleDefaults = { city: string; role: Role; language: Language; stage: Stage };
/** Fields a row in the file actually filled in, so updating an existing person never wipes what's saved. */
export type GivenFields = Partial<Record<"name" | "city" | "mobile" | "language" | "stage" | "icId", true>>;
/** icText: the IC as written in the file, kept until it matches a supervisor/trainer. */
export type ImportedPerson = { name: string; email: string; mobile: string; city: string; role: Role; language: Language; stage: Stage; icId: string; icText?: string; given: GivenFields };

/**
 * Reads rows from a People spreadsheet (header row + people) into people to add or update.
 * Returns null when the Name and Email columns can't be found. Rows with no name, email or mobile are dropped.
 */
export function parsePeopleSheet(sheet: string[][], d: PeopleDefaults, ics: User[]) {
  const found = matchHeaders(sheet, PEOPLE_FILE_FIELDS, ["name", "email"]);
  if (!found) return null;
  const { cols, body } = found;
  const at = (r: string[], k: keyof typeof PEOPLE_FILE_FIELDS) => (cols[k] >= 0 ? unFormulaSafe((r[cols[k]] ?? "").trim()) : "");
  const people = body
    .map((r): ImportedPerson => {
      const role = (pickKey(at(r, "role"), ROLE) as Role | undefined) ?? d.role;
      // Kept for every row: a row may become an update of an existing FO even when the default role isn't FO.
      const icText = at(r, "ic");
      const ic = icText ? findIc(icText, ics) : undefined;
      const stage = at(r, "stage").toLowerCase();
      const language = pickKey(at(r, "language"), LANG) as Language | undefined;
      const given: GivenFields = {};
      if (at(r, "name")) given.name = true;
      if (at(r, "city")) given.city = true;
      if (at(r, "mobile")) given.mobile = true;
      if (language) given.language = true;
      if (stage.startsWith("prod") || stage === "ojt") given.stage = true;
      if (icText) given.icId = true;
      return {
        given,
        name: at(r, "name"), email: at(r, "email"), city: at(r, "city") || d.city, mobile: at(r, "mobile"), role,
        language: language ?? d.language,
        stage: stage.startsWith("prod") ? "production" : stage === "ojt" ? "ojt" : d.stage,
        icId: ic ? String(ic.id) : "", icText: icText || undefined,
      };
    })
    .filter((p) => p.name.trim() || p.email.trim() || p.mobile.trim());
  return { cols, people };
}
