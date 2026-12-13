import cheatsheet from "../../src/modules/cheatsheet.json" with { type: "json" };

// The names that exist on the cheat sheet. The dashboard at /usage is public and anyone can post
// events, so the fields it lists by name (parameter, category, copied field) are only accepted
// when they name something that is really on the page: no free text reaches the dashboard that way.
interface CheatsheetCategory {
  title: string;
  content: Array<{ parameter: string; table: string[][] }>;
}

const categories = cheatsheet as unknown as CheatsheetCategory[];

export const KNOWN_CATEGORIES: ReadonlySet<string> = new Set(categories.map((category) => category.title));

export const KNOWN_PARAMETERS: ReadonlySet<string> = new Set(
  categories.flatMap((category) => category.content.map((entry) => entry.parameter))
);

// Row labels as the page tracks them: without the trailing colon ("column_name:" → "column_name").
export const KNOWN_ROW_LABELS: ReadonlySet<string> = new Set(
  categories.flatMap((category) =>
    category.content.flatMap((entry) => entry.table.map((row) => row[0].replace(/:\s*$/, "")))
  )
);

// The pages the site has (src/views/app.tsx). Page paths are listed on the dashboard by name.
export const KNOWN_PATHS: ReadonlySet<string> = new Set(["/", "/decode", "/usage"]);
