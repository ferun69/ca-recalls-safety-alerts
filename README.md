# Canada Recalls & Safety Alerts Lookup

Search official **Government of Canada recalls and safety alerts** from Health Canada, the Canadian Food Inspection Agency (CFIA), Transport Canada, and related programs. Look up a recall by ID, list recently updated alerts, batch-check product names or brands, and get dataset statistics.

Built from the official daily open data:
- JSON: [HCRSAMOpenData.json](https://recalls-rappels.canada.ca/sites/default/files/opendata-donneesouvertes/HCRSAMOpenData.json)
- CSV fallback: [HCRSAMOpenData.csv](https://recalls-rappels.canada.ca/sites/default/files/opendata-donneesouvertes/HCRSAMOpenData.csv)
- Public site: [recalls-rappels.canada.ca](https://recalls-rappels.canada.ca/)

One core engine, three packages:
- **Apify Actor** (Pay-Per-Event ready): modes `search`, `get`, `recent`, `check`, `stats`, plus batch runs.
- **MCP server** for AI agents (Claude, Cursor, etc.), deployable on MCPize: tools `search_recalls`, `get_recall`, `recent_recalls`, `check_product_recall`, `recall_stats`, over **stdio** or **Streamable HTTP** (`/mcp`, plus `/health`).
- **CLI** for local checks.

The official feed currently covers about **34,600** recalls (Transport Canada, medical devices, CFIA food, consumer products, drugs, and more). The Docker build downloads a fresh copy of the official JSON and rebuilds a local SQLite + FTS5 index.

## What makes the results useful
- **Official IDs and URLs.** Every hit includes the NID and the `recalls-rappels.canada.ca` page.
- **Agency aliases.** `CFIA`, `Transport Canada` / `TC`, `Medical devices`, `Consumer product safety`, `Drugs`, `Health Canada`, and `Cannabis` all resolve to the organizations in the open data.
- **Fast keyword search.** SQLite FTS5 indexes title, product, issue, category, agency, and “what you should do”.
- **Monitoring.** `recent_recalls` returns alerts updated in the last N days, newest first.
- **Batch product checks.** `check_product_recall` scores 1–50 names, brands, or model identifiers in one call.

## MCP tools

| Tool | Key inputs | Returns |
|---|---|---|
| `search_recalls` | `query`, `agency`/`department`, `category`, `recall_class`, `date_from`, `date_to`, `include_archived`, `limit`, `offset` | ranked matches with title, agency, category, class, date, archived flag, official URL |
| `get_recall` | `id` (NID) | full details: title, issue, what to do, product, dates, agency, category, archived status, official URL |
| `recent_recalls` | `days` (default 30, max 365), `agency`, `category`, `limit` | recalls updated in the window, newest first |
| `check_product_recall` | `products` (1–50 strings), `include_archived`, `limit` | per-item matches with confidence scores and official URLs |
| `recall_stats` | _(none)_ | counts by agency, category, class, active vs archived, last 30 days, dataset last-updated date |

### `search_recalls` example

Input:
```json
{ "query": "Listeria", "agency": "CFIA", "limit": 5 }
```

Output (abridged):
```json
{
  "query": "Listeria",
  "total": 12,
  "results": [
    {
      "id": "83051",
      "title": "Le Fromage au Village brand, FreshFun Fantastic brand, and Fromagerie Taïga brand cheese products recalled due to Listeria monocytogenes",
      "agency": "Canadian Food Inspection Agency",
      "category": "Dairy",
      "recall_class": "Class 1",
      "last_updated": "2026-12-24",
      "archived": false,
      "official_url": "https://recalls-rappels.canada.ca/en/alert-recall/fromage-au-village-brand-freshfun-fantastic-brand-and-fromagerie-taiga-brand-cheese-0"
    }
  ]
}
```

### `get_recall` example

Input: `{ "id": "83051" }`

Returns the full record, including `issue`, `what_you_should_do`, `product`, `organization`, and `official_url`.

### `recent_recalls` example

Input: `{ "days": 14, "agency": "Transport Canada", "limit": 10 }`

### `check_product_recall` example

Input:
```json
{ "products": ["Fromage au Village", "Baby Toys Xylophone", "unknown gadget"] }
```

Each item includes `matched`, `confidence` (0–1), and the top matching recall summaries.

### `recall_stats` example

Returns `total`, `active`, `archived`, `recent_30_days`, `dataset_last_updated`, `by_agency`, `by_category`, and `by_recall_class`.

## Input examples (Apify)

| Mode | Input |
|---|---|
| search | `{"mode": "search", "query": "Listeria", "agency": "CFIA", "limit": 10}` |
| search by recall number | `{"mode": "search", "query": "83051"}` |
| search with dates | `{"mode": "search", "query": "cheese", "dateFrom": "2026-12-01", "dateTo": "2026-12-24", "recallClass": "Class 1"}` |
| get | `{"mode": "get", "id": "83051"}` |
| recent | `{"mode": "recent", "days": 30, "agency": "Transport Canada"}` |
| check | `{"mode": "check", "products": ["Fromage au Village", "Baby Toys Xylophone"]}` |
| stats | `{"mode": "stats"}` |
| batch | `{"batch": [{"mode": "get", "id": "83051"}, {"mode": "stats"}]}` |

Each operation produces one dataset item: `ok`, `mode`, compact columns (`id`, `title`, `agency`, `official_url`, ...) and the full structured `result`. Failed operations return `ok: false` and a structured `error` (`NOT_FOUND`, `UNKNOWN_AGENCY`, `INVALID_INPUT`, ...).

## MCP config

Stdio (Claude Desktop / Cursor):
```json
{
  "mcpServers": {
    "canada-recalls": {
      "command": "node",
      "args": ["dist/src/mcp-server.js"],
      "cwd": "/path/to/ca-recalls-safety-alerts"
    }
  }
}
```

Streamable HTTP:
```bash
PORT=8080 node dist/src/mcp-server.js --http
# GET  /health  -> dataset stats + version
# POST /mcp     -> MCP Streamable HTTP
```

## Pay-Per-Event pricing (suggested)
Charge once per **successful** operation (failed operations are not charged):

| Event | Suggested price |
|---|---|
| `recall-search` | $0.004 |
| `recall-lookup` | $0.003 |
| `recent-recalls` | $0.004 |
| `batch-product-check` | $0.008 |
| `recall-stats` | $0.002 |

Charging uses `Actor.charge()`. When run locally, or before PPE pricing is enabled in Apify Console, charging is skipped safely and results are still returned.

## Run locally

```bash
npm ci
npm run build:data        # downloads official JSON if needed, builds data/recalls.sqlite
npm run build             # compiles TypeScript to dist/
npm test                  # engine, CLI, MCP (stdio + HTTP) and Actor tests

node dist/src/cli.js search Listeria --agency CFIA --limit 5
node dist/src/cli.js get 83051
node dist/src/cli.js recent --days 14 --agency "Transport Canada"
node dist/src/cli.js check "Fromage au Village" "Baby Toys Xylophone"
node dist/src/cli.js stats

# Apify Actor locally: put input JSON in storage/key_value_stores/default/INPUT.json
node dist/src/main.js

# MCP server
node dist/src/mcp-server.js                   # stdio
PORT=8080 node dist/src/mcp-server.js --http  # Streamable HTTP at /mcp
```

## Updating the data
```bash
scripts/refresh-data.sh   # force re-download of the official JSON/CSV and rebuild SQLite
```
`data/*.sqlite` and the downloaded raw JSON/CSV are gitignored and dockerignored so the repository stays small and container builds always pull fresh official data.

## Data & disclaimer
Source: Government of Canada, *Recalls and safety alerts* open data (`HCRSAMOpenData.json` / `.csv`). Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada).

Informational only. Always confirm a recall on the official page at [recalls-rappels.canada.ca](https://recalls-rappels.canada.ca/) and follow the instructions from the responsible department (Health Canada, CFIA, or Transport Canada). This tool does not replace official recall notices.
