/**
 * Canada Recalls & Safety Alerts Lookup - Apify Actor (Pay-Per-Event ready).
 *
 * Input (see .actor/input_schema.json):
 *   { "mode": "search", "query": "Listeria", "agency": "CFIA", "limit": 10 }
 *   { "mode": "get", "id": "83051" }
 *   { "mode": "recent", "days": 30, "agency": "Transport Canada" }
 *   { "mode": "check", "products": ["Fromage au Village", "Honda"] }
 *   { "mode": "stats" }
 *
 * PPE events: recall-search, recall-lookup, recent-recalls, batch-product-check, recall-stats.
 */
import { Actor, log } from "apify";
import { RecallEngine } from "./engine.js";
import { TOOL_NAMES, ToolName, dispatch, validateArgs } from "./tools.js";

const MODE_TO_TOOL: Record<string, ToolName> = {
  search: "search_recalls",
  search_recalls: "search_recalls",
  get: "get_recall",
  lookup: "get_recall",
  get_recall: "get_recall",
  recent: "recent_recalls",
  recent_recalls: "recent_recalls",
  check: "check_product_recall",
  check_product_recall: "check_product_recall",
  stats: "recall_stats",
  recall_stats: "recall_stats",
};

const TOOL_TO_EVENT: Record<ToolName, string> = {
  search_recalls: "recall-search",
  get_recall: "recall-lookup",
  recent_recalls: "recent-recalls",
  check_product_recall: "batch-product-check",
  recall_stats: "recall-stats",
};

function toEngineArgs(tool: ToolName, raw: Record<string, any>): Record<string, any> {
  const pick = (...keys: string[]) => { for (const k of keys) if (raw[k] !== undefined && raw[k] !== null && raw[k] !== "") return raw[k]; return undefined; };
  const out: Record<string, any> = {};
  const set = (k: string, v: any) => { if (v !== undefined) out[k] = v; };
  if (tool === "search_recalls") {
    set("query", pick("query", "keywords", "search", "q"));
    set("agency", pick("agency", "department", "organization"));
    set("department", pick("department"));
    set("category", pick("category"));
    set("recall_class", pick("recallClass", "recall_class", "class"));
    set("date_from", pick("dateFrom", "date_from"));
    set("date_to", pick("dateTo", "date_to"));
    set("include_archived", pick("includeArchived", "include_archived"));
    set("limit", pick("limit", "maxResults"));
    set("offset", pick("offset"));
  } else if (tool === "get_recall") {
    set("id", pick("id", "recallId", "recall_id", "nid"));
  } else if (tool === "recent_recalls") {
    set("days", pick("days"));
    set("agency", pick("agency", "department", "organization"));
    set("category", pick("category"));
    set("include_archived", pick("includeArchived", "include_archived"));
    set("limit", pick("limit", "maxResults"));
    set("offset", pick("offset"));
  } else if (tool === "check_product_recall") {
    const products = pick("products", "items", "queries", "productNames");
    set("products", Array.isArray(products) ? products : typeof products === "string" ? products.split(/\n|,/).map((s: string) => s.trim()).filter(Boolean) : products);
    set("include_archived", pick("includeArchived", "include_archived"));
    const checkLimit = pick("limit", "maxResults");
    // Input schema default limit is 20 for search; cap per-product matches at 10.
    if (checkLimit !== undefined) set("limit", Math.min(10, Number(checkLimit)));
  }
  return out;
}

function flattenForTable(tool: ToolName, data: any): Record<string, any> {
  if (tool === "get_recall" && data?.result) {
    const r = data.result;
    return { id: r.id, title: r.title, agency: r.agency, category: r.category, recall_class: r.recall_class, last_updated: r.last_updated, archived: r.archived, official_url: r.official_url };
  }
  if (tool === "search_recalls" || tool === "recent_recalls") {
    const first = data?.results?.[0];
    return { total: data?.total, id: first?.id ?? null, title: first?.title ?? null, agency: first?.agency ?? null, last_updated: first?.last_updated ?? null, official_url: first?.official_url ?? null };
  }
  if (tool === "check_product_recall") {
    return { item_count: data?.item_count, matched_count: data?.matched_count, unmatched_count: data?.unmatched_count };
  }
  if (tool === "recall_stats") {
    return { total: data?.total, active: data?.active, archived: data?.archived, recent_30_days: data?.recent_30_days, dataset_last_updated: data?.dataset_last_updated };
  }
  return {};
}

async function chargeSafe(eventName: string): Promise<{ charged: boolean; chargedCount: number; limitReached: boolean; note?: string }> {
  try {
    const res = await Actor.charge({ eventName });
    const chargedCount = res?.chargedCount ?? 0;
    return { charged: chargedCount > 0, chargedCount, limitReached: Boolean(res?.eventChargeLimitReached) };
  } catch (e: any) {
    log.debug("charge skipped: " + (e?.message ?? e));
    return { charged: false, chargedCount: 0, limitReached: false, note: "charging unavailable" };
  }
}

await Actor.init();
try {
  const input = ((await Actor.getInput()) ?? {}) as Record<string, any>;
  const engine = new RecallEngine();
  const ops: Record<string, any>[] = Array.isArray(input.batch) && input.batch.length ? input.batch : [input];
  const summary = { operations: ops.length, succeeded: 0, failed: 0, charged_events: 0, records: engine.meta.record_count };
  let limitReached = false;

  for (let i = 0; i < ops.length; i++) {
    const raw = { ...ops[i] };
    const mode = String(raw.mode ?? input.mode ?? "search").trim();
    const tool = MODE_TO_TOOL[mode];
    let record: Record<string, any>;
    if (!tool) {
      record = { ok: false, mode, error: { code: "INVALID_MODE", message: "Unknown mode '" + mode + "'. Use search, get, recent, check, or stats." } };
    } else {
      const args = toEngineArgs(tool, raw);
      const v = validateArgs(tool, args);
      if (!v.ok) {
        record = { ok: false, mode, tool, error: { code: "INVALID_INPUT", message: v.message } };
      } else {
        const r = dispatch(engine, tool, v.data);
        if (r.ok) {
          const c = await chargeSafe(TOOL_TO_EVENT[tool]);
          summary.charged_events += c.chargedCount;
          if (c.limitReached) limitReached = true;
          record = { ok: true, mode, tool, ...flattenForTable(tool, r.data), result: r.data };
        } else {
          record = { ok: false, mode, tool, error: r.error };
        }
      }
    }
    record.index = i;
    if (record.ok) summary.succeeded++; else summary.failed++;
    await Actor.pushData(record);
    if (limitReached) {
      log.info("User's maximum charge limit reached; stopping.");
      break;
    }
  }
  await Actor.setValue("SUMMARY", summary);
  log.info("Done: " + JSON.stringify(summary));
  engine.close();
  if (summary.succeeded === 0 && summary.failed > 0) {
    await Actor.fail("All operations failed; see dataset for error details.");
  }
} catch (e) {
  await Actor.fail("Actor failed: " + String((e as any)?.message ?? e));
}
await Actor.exit();
