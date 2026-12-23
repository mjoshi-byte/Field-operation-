import { Languages } from "lucide-react";
import { LANGUAGES, getLanguage, setLanguage, type LangCode } from "@/lib/language";
import { cn } from "@/lib/utils";

/** Language switch. Wrapped in "notranslate" so the language names always show in their own script. */
export function LanguageSelect({ light, className }: { light?: boolean; className?: string }) {
  return (
    <label
      className={cn(
        "notranslate relative inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 pl-2.5 pr-1 text-sm font-bold",
        light ? "border-sidebar-foreground/40 text-sidebar-foreground" : "border-foreground bg-card",
        className,
      )}
      translate="no"
    >
      <Languages className="h-4 w-4 shrink-0" aria-hidden />
      <span className="sr-only">Language</span>
      <select
        value={getLanguage()}
        onChange={(e) => setLanguage(e.target.value as LangCode)}
        className="h-10 cursor-pointer appearance-none bg-transparent pr-2 outline-none"
        data-testid="select-language"
      >
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} className="text-foreground">{l.label}</option>
        ))}
      </select>
    </label>
  );
}
