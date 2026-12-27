#!/usr/bin/env node
// Command-line interface:
//   node dist/src/cli.js search Listeria --agency CFIA --limit 5
//   node dist/src/cli.js get 83051
//   node dist/src/cli.js recent --days 14 --agency "Transport Canada"
//   node dist/src/cli.js check "Fromage au Village" "Baby Toys Xylophone"
//   node dist/src/cli.js stats
import { RecallEngine } from "./engine.js";
import { dispatch } from "./tools.js";

const [cmd, ...rest] = process.argv.slice(2);
const positional = rest.filter((a, i) => !a.startsWith("--") && !(i > 0 && rest[i - 1].startsWith("--")));
const flag = (name: string) => { const i = rest.indexOf("--" + name); return i >= 0 ? rest[i + 1] : undefined; };
const engine = new RecallEngine();
let tool = "";
let args: any = {};

if (cmd === "search") {
  tool = "search_recalls";
  args = {
    query: positional.join(" ") || undefined,
    agency: flag("agency") ?? flag("department"),
    category: flag("category"),
    recall_class: flag("class") ?? flag("recall-class"),
    date_from: flag("from") ?? flag("date-from"),
    date_to: flag("to") ?? flag("date-to"),
    include_archived: rest.includes("--active-only") ? false : undefined,
    limit: flag("limit") ? Number(flag("limit")) : undefined,
    offset: flag("offset") ? Number(flag("offset")) : undefined,
  };
} else if (cmd === "get" || cmd === "lookup") {
  tool = "get_recall";
  args = { id: positional[0] };
} else if (cmd === "recent") {
  tool = "recent_recalls";
  args = {
    days: flag("days") ? Number(flag("days")) : undefined,
    agency: flag("agency") ?? flag("department"),
    category: flag("category"),
    include_archived: rest.includes("--active-only") ? false : undefined,
    limit: flag("limit") ? Number(flag("limit")) : undefined,
  };
} else if (cmd === "check") {
  tool = "check_product_recall";
  args = {
    products: positional,
    include_archived: rest.includes("--active-only") ? false : undefined,
    limit: flag("limit") ? Number(flag("limit")) : undefined,
  };
} else if (cmd === "stats") {
  tool = "recall_stats";
  args = {};
} else {
  console.error("usage: cli.js search|get|recent|check|stats ...");
  process.exit(2);
}

const r = dispatch(engine, tool, args);
console.log(JSON.stringify(r.ok ? r.data : r.error, null, 2));
process.exit(r.ok ? 0 : 1);
