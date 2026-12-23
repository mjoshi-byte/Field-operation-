/**
 * Screen language. English is the app's own text; other languages are machine-translated
 * in the browser by Google's page translator, driven by its "googtrans" cookie.
 */
export const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी" },
  { code: "kn", label: "ಕನ್ನಡ" },
  { code: "te", label: "తెలుగు" },
  { code: "mr", label: "मराठी" },
] as const;

export type LangCode = (typeof LANGUAGES)[number]["code"];
const KEY = "app-language";

export function getLanguage(): LangCode {
  const saved = localStorage.getItem(KEY);
  return LANGUAGES.some((l) => l.code === saved) ? (saved as LangCode) : "en";
}

function writeCookie(value: string | null) {
  const host = window.location.hostname;
  const domains = ["", host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
  for (const d of domains) {
    const dom = d ? `; domain=${d}` : "";
    document.cookie = value
      ? `googtrans=${value}; path=/${dom}`
      : `googtrans=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT${dom}`;
  }
}

export function setLanguage(code: LangCode) {
  localStorage.setItem(KEY, code);
  writeCookie(null);
  if (code !== "en") writeCookie(`/en/${code}`);
  window.location.reload();
}

declare global {
  interface Window {
    google?: { translate?: { TranslateElement: new (opts: Record<string, unknown>, id: string) => unknown } };
    googleTranslateInit?: () => void;
  }
}

/** Google's translator wraps text in extra tags, which can confuse React when it updates the page. Make those updates tolerant. */
function patchDomForTranslation() {
  const origRemove = Node.prototype.removeChild;
  Node.prototype.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) return child;
    return origRemove.call(this, child) as T;
  };
  const origInsert = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) return origInsert.call(this, node, null) as T;
    return origInsert.call(this, node, ref) as T;
  };
}

/** Call once at startup. Loads the translator only when a non-English language is chosen. */
export function startTranslation() {
  const lang = getLanguage();
  document.documentElement.lang = lang;
  // Always: the browser's own "Translate this page" (e.g. Chrome) wraps text the same way, even in English mode.
  patchDomForTranslation();
  if (lang === "en") {
    writeCookie(null);
    return;
  }
  writeCookie(`/en/${lang}`);
  const holder = document.createElement("div");
  holder.id = "google_translate_element";
  holder.style.display = "none";
  document.body.appendChild(holder);
  window.googleTranslateInit = () => {
    if (!window.google?.translate) return;
    new window.google.translate.TranslateElement(
      { pageLanguage: "en", includedLanguages: LANGUAGES.map((l) => l.code).join(","), autoDisplay: false },
      "google_translate_element",
    );
  };
  const s = document.createElement("script");
  s.src = "https://translate.google.com/translate_a/element.js?cb=googleTranslateInit";
  s.async = true;
  document.body.appendChild(s);
}

/** The language content should open in: the app's screen language if picked, else the person's saved language. */
export function preferredContentLanguage(personLanguage?: string | null): LangCode {
  const screen = getLanguage();
  if (screen !== "en") return screen;
  return LANGUAGES.some((l) => l.code === personLanguage) ? (personLanguage as LangCode) : "en";
}

export const languageLabel = (code: string) => LANGUAGES.find((l) => l.code === code)?.label ?? code;
/** Languages content can have extra versions in (English is always the main version). */
export const VERSION_LANGUAGES = LANGUAGES.filter((l) => l.code !== "en");
