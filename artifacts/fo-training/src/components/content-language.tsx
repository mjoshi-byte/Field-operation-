import { useState } from "react";
import { Languages } from "lucide-react";
import { useSession } from "@/lib/session";
import { languageLabel, preferredContentLanguage, type LangCode } from "@/lib/language";
import { cn } from "@/lib/utils";

/**
 * Which version of a piece of content to show. Opens in the person's language when that version
 * exists, else English. `available` lists the extra (non-English) versions; `initial` overrides the
 * starting choice (e.g. a quiz opens in the language its update was read in).
 */
export function useContentLanguage(available: string[], initial?: string) {
  const { user } = useSession();
  const preferred = initial ?? preferredContentLanguage(user?.language);
  const [picked, setPicked] = useState<string | null>(null);
  const wanted = picked ?? preferred;
  const lang = wanted !== "en" && available.includes(wanted) ? wanted : "en";
  return [lang as LangCode, setPicked] as const;
}

/**
 * Toggle between English and the available versions. Hidden when there is only English.
 * Marked "notranslate" so the screen translator doesn't rewrite the language names.
 */
export function ContentLanguageToggle({
  available, value, onChange, className, testId = "toggle-content-language",
}: { available: string[]; value: string; onChange: (code: string) => void; className?: string; testId?: string }) {
  if (!available.length) return null;
  const codes = ["en", ...available];
  return (
    <div className={cn("notranslate flex flex-wrap items-center gap-1.5", className)} translate="no" role="radiogroup" aria-label="Content language" data-testid={testId}>
      <Languages className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      {codes.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          onClick={() => onChange(c)}
          className={cn("min-h-9 rounded-full border-2 border-foreground px-3 text-sm font-bold", value === c ? "bg-foreground text-background" : "bg-card hover:bg-foreground/5")}
          data-testid={`${testId}-${c}`}
        >
          {languageLabel(c)}
        </button>
      ))}
    </div>
  );
}

/**
 * Wraps content written by staff in a specific language. Non-English versions are already in the
 * reader's language, so the screen translator must leave them alone.
 */
export function langProps(lang: string) {
  return { lang, translate: lang === "en" ? ("yes" as const) : ("no" as const) };
}
