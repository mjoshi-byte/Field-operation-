import { useId, useMemo } from "react";
import { useListUsers } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { inputCls } from "@/components/bits";

/** Cities already used by people, so staff pick the same spelling each time. */
export function useCities() {
  const users = useListUsers();
  return useMemo(
    () => [...new Set((users.data ?? []).map((u) => u.city.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [users.data],
  );
}

/** Text box with suggestions from existing cities; a new city can still be typed. */
export function CityInput({ value, onChange, className, testId, placeholder = "e.g. Mumbai" }: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  testId?: string;
  placeholder?: string;
}) {
  const cities = useCities();
  const id = useId();
  return (
    <>
      <input className={cn(inputCls, className)} list={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
      <datalist id={id}>{cities.map((c) => <option key={c} value={c} />)}</datalist>
    </>
  );
}
