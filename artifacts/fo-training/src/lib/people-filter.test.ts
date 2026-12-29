import { expect, it } from "vitest";
import type { User } from "@workspace/api-client-react";
import { filterPeople } from "./people-filter";

it("combines Field Officer stage with search and city and ignores stage for other roles", () => {
  const people = [
    { name: "Alex", role: "fo", city: "Pune", stage: "ojt" },
    { name: "Alex", role: "fo", city: "Pune", stage: "production" },
    { name: "Alex", role: "fo", city: "Mumbai", stage: "ojt" },
    { name: "Chris", role: "fo", city: "Pune", stage: "ojt" },
    { name: "Alex", role: "trainer", city: "Pune" },
  ] as User[];
  expect(filterPeople(people, " aleX ", "fo", "all", "Pune")).toEqual(people.slice(0, 2));
  expect(filterPeople(people, "alex", "fo", "ojt", "Pune")).toEqual([people[0]]);
  expect(filterPeople(people, "alex", "fo", "production", "Pune")).toEqual([people[1]]);
  expect(filterPeople(people, "alex", "trainer", "ojt", "Pune")).toEqual([people[4]]);
});
