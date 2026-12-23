import { strFromU8, unzipSync } from "fflate";

/** Reading CSV / Excel (.xlsx) files in the browser, and making CSV templates to download. */

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 40 * 1024 * 1024;

export class SheetError extends Error {}

export type Sheet = { name: string; rows: string[][] };

/** Trims every cell and drops blank rows, as readSheetFile does for every file. */
export function tidyRows(rows: string[][]): string[][] {
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
}

/** Reads every sheet of a .csv or .xlsx file (in tab order) into rows of trimmed cell text. Blank rows are dropped. A CSV is one sheet named after the file. */
export async function readSheetFiles(file: File): Promise<Sheet[]> {
  const name = file.name.toLowerCase();
  if (file.size > MAX_FILE_BYTES) throw new SheetError("That file is bigger than 5 MB. Split it into smaller files.");
  let sheets: Sheet[];
  if (name.endsWith(".csv") || name.endsWith(".txt")) sheets = [{ name: file.name.replace(/\.[^.]+$/, ""), rows: parseCsv(await file.text()) }];
  else if (name.endsWith(".xlsx")) sheets = parseXlsx(new Uint8Array(await file.arrayBuffer()));
  else if (name.endsWith(".xls")) throw new SheetError("Old Excel files (.xls) can't be read. In Excel, use Save As → Excel Workbook (.xlsx) or CSV.");
  else throw new SheetError("Choose a .csv or .xlsx file.");
  return sheets.map((sh) => ({ name: sh.name, rows: tidyRows(sh.rows) }));
}

/** Reads the first sheet of a .csv or .xlsx file into rows of trimmed cell text. Blank rows are dropped. */
export async function readSheetFile(file: File): Promise<string[][]> {
  return (await readSheetFiles(file))[0].rows;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas/newlines inside quotes. Also accepts ; or tab when that's clearly the separator. */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = count("\t") > count(",") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const XML = (s: string) => new DOMParser().parseFromString(s, "application/xml");
const byTag = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagNameNS("*", tag));

/** Column letters of a cell reference ("C12" → 2). */
function colIndex(ref: string) {
  const letters = ref.replace(/[0-9]/g, "").toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseXlsx(bytes: Uint8Array): Sheet[] {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        const keep = f.name === "xl/workbook.xml" || f.name === "xl/_rels/workbook.xml.rels" || f.name === "xl/sharedStrings.xml" || f.name.startsWith("xl/worksheets/sheet");
        if (keep) total += f.originalSize;
        if (total > MAX_UNZIPPED_BYTES) throw new SheetError("That spreadsheet is too large to read here.");
        return keep;
      },
    });
  } catch (er) {
    if (er instanceof SheetError) throw er;
    throw new SheetError("That file couldn't be opened as an Excel workbook. Try saving it again as .xlsx or CSV.");
  }

  const shared = files["xl/sharedStrings.xml"]
    ? byTag(XML(strFromU8(files["xl/sharedStrings.xml"])), "si").map((si) => byTag(si, "t").map((t) => t.textContent ?? "").join(""))
    : [];

  // Sheets in the workbook's tab order, with their names.
  const list: { name: string; path: string }[] = [];
  if (files["xl/workbook.xml"] && files["xl/_rels/workbook.xml.rels"]) {
    const rels = byTag(XML(strFromU8(files["xl/_rels/workbook.xml.rels"])), "Relationship");
    for (const el of byTag(XML(strFromU8(files["xl/workbook.xml"])), "sheet")) {
      const rid = el.getAttribute("r:id") ?? el.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
      const target = rels.find((r) => r.getAttribute("Id") === rid)?.getAttribute("Target");
      if (!target) continue;
      const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      if (files[path]) list.push({ name: el.getAttribute("name") ?? "", path });
    }
  }
  if (!list.length && files["xl/worksheets/sheet1.xml"]) list.push({ name: "Sheet1", path: "xl/worksheets/sheet1.xml" });
  if (!list.length) throw new SheetError("No sheet was found in that workbook.");
  return list.map(({ name, path }) => ({ name, rows: readSheetXml(strFromU8(files[path]), shared) }));
}

function readSheetXml(xml: string, shared: string[]): string[][] {
  const rows: string[][] = [];
  for (const r of byTag(XML(xml), "row")) {
    const out: string[] = [];
    byTag(r, "c").forEach((c, i) => {
      const ref = c.getAttribute("r");
      const idx = ref ? colIndex(ref) : i;
      const type = c.getAttribute("t");
      const v = byTag(c, "v")[0]?.textContent ?? "";
      let text: string;
      if (type === "s") text = v ? (shared[Number(v)] ?? "") : "";
      else if (type === "inlineStr") text = byTag(c, "t").map((t) => t.textContent ?? "").join("");
      else if (type === "b") text = v === "1" ? "TRUE" : "FALSE";
      else text = v;
      while (out.length < idx) out.push("");
      out[idx] = text;
    });
    rows.push(out);
  }
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Finds the header row (within the first 5 rows) and maps each wanted field to its column.
 * `fields` maps a field key to the header names it can appear under.
 */
export function matchHeaders<K extends string>(rows: string[][], fields: Record<K, string[]>, required: NoInfer<K>[]) {
  for (let h = 0; h < Math.min(5, rows.length); h++) {
    const header = rows[h].map(norm);
    const cols = {} as Record<K, number>;
    for (const key of Object.keys(fields) as K[]) {
      const names = fields[key].map(norm);
      const at = header.findIndex((c) => c && names.includes(c));
      cols[key] = at;
    }
    if (required.every((k) => cols[k] >= 0)) return { cols, body: rows.slice(h + 1), headerRow: h + 1 };
  }
  return null;
}

/** Stops spreadsheet apps from running a cell as a formula (e.g. a name starting with "="). */
export const sheetSafe = (c: string) => (/^[=@]/.test(c) || /^[+-][^0-9\s]/.test(c) ? `'${c}` : c);

/** Downloads rows as a CSV file Excel opens correctly (UTF-8 with BOM, so Hindi etc. show properly). */
export function downloadCsv(filename: string, rows: string[][]) {
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The text downloadCsv writes: UTF-8 BOM, quoted where needed, CRLF line endings. */
export function toCsv(rows: string[][]): string {
  const esc = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n");
}
