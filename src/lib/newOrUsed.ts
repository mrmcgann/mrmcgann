// New, a demonstrator or used (migration 168; register section 122). Parts and gear have always said new or used. A vehicle,
// boat or aircraft says it too now, as its seller lists it: used unless they say otherwise. New is something that has never
// been registered or used. A demonstrator is a business's own, driven by its staff and by people trying it out, and never
// sold to anyone: only a business lists one. The New Car Showroom (/new-cars) shows cars listed as either.
// Pure: the website's form and search, both APIs, both apps (shared.json) and the database (`lot_condition_rules()`) go by
// the same lists and words (tests/unit/newcars.test.mjs).

import { PARTS_CATEGORIES } from "./categories.ts";

export type Condition = "new" | "demo" | "used";
export const CONDITIONS: [Condition, string][] = [["new", "New"], ["demo", "Demonstrator"], ["used", "Used"]];
/** Never asked: what's in these was used before it was wrecked, or was built or collected long ago. */
export const NO_CONDITION: string[] = ["wrecked-cars", "specialist-cars"];
/** The most a new vehicle has on it: it's driven off the ship, onto a truck and round the yard, and no further. */
export const NEW_KM_MAX = 5000;

const isPart = (category: string) => (PARTS_CATEGORIES as string[]).includes(category);
/** Whether a listing in this category says if it's new. */
export const saysCondition = (category: string): boolean => !!category && !NO_CONDITION.includes(category);
/** What it can be: parts and gear are new or used; a demonstrator is a business's vehicle. */
export const conditionsFor = (category: string, business: boolean): [Condition, string][] =>
  !saysCondition(category) ? [] : CONDITIONS.filter(([k]) => k !== "demo" || (business && !isPart(category)));
/** What the form starts with: nothing chosen for parts and gear (half of them are new), used for everything else. */
export const conditionFrom = (category: string): "" | Condition => (saysCondition(category) && !isPart(category) ? "used" : "");
/** "New", "Demonstrator", "Used", or nothing for one that doesn't say. */
export const conditionWord = (c: string | null | undefined): string | null => CONDITIONS.find(([k]) => k === c)?.[1] ?? null;
/** What a card says: a part's either way, a vehicle's only when it's new or a demonstrator (most are used). */
export const conditionTag = (category: string | null | undefined, c: string | null | undefined): string | null =>
  c === "used" && !isPart(category || "") ? null : conditionWord(c);

/** What's wrong with it (a sentence each; the database raises the same as condition:<words>). */
export const CONDITION_ERRORS = {
  none: "Say whether it's new or used.",
  demo: "A demonstrator is a business's own, used for test drives. Say it's new or used.",
  registered: "Something that's been registered isn't new. Say it's used, or a demonstrator if it's your business's own.",
  far: "With more than 5,000 km on it, it isn't new. Say it's used, or a demonstrator if it's your business's own.",
};
export function conditionProblem(f: { category: string; condition?: string | null; registration?: string | null; odometer?: string | number | null }, business: boolean): string | null {
  const c = f.condition || "";
  if (!saysCondition(f.category)) return null;
  if (isPart(f.category)) return c === "new" || c === "used" ? null : CONDITION_ERRORS.none;
  if (c && !conditionWord(c)) return CONDITION_ERRORS.none;
  if (c === "demo" && !business) return CONDITION_ERRORS.demo;
  if (c !== "new") return null;
  if (f.registration === "registered") return CONDITION_ERRORS.registered;
  return Math.round(Number(String(f.odometer ?? "").replace(/[^0-9.]/g, ""))) > NEW_KM_MAX ? CONDITION_ERRORS.far : null;
}

/** The form's words (Start a listing's Details step, every platform). */
export const CONDITION_WORDS = {
  label: "New or used",
  /** under the choices, by what's chosen */
  hints: {
    new: "New means it's never been registered and never used.",
    demo: "A demonstrator is your business's own: driven by your staff and by people trying it out, and never sold to anyone.",
    used: "",
  } as Record<Condition, string>,
};
