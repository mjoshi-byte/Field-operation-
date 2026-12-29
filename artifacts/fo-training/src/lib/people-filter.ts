import type { User, Role, Stage } from "@workspace/api-client-react";

export function filterPeople(users: User[], q: string, role: Role | "all", stage: Stage | "all", city: string) {
  const needle = q.trim().toLowerCase();
  return users
    .filter((u) => role === "all" || u.role === role)
    .filter((u) => role !== "fo" || stage === "all" || u.stage === stage)
    .filter((u) => city === "all" || u.city.trim() === city)
    .filter((u) => !needle || u.name.toLowerCase().includes(needle) || (u.foCode ?? "").toLowerCase().includes(needle) || (u.email ?? "").toLowerCase().includes(needle) || u.city.toLowerCase().includes(needle));
}
