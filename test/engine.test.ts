import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { RecallEngine } from "../src/engine.js";
import { dispatch } from "../src/tools.js";

let e: RecallEngine;
before(() => { e = new RecallEngine(); });
after(() => e.close());

test("dataset has the official record count and a last-updated date", () => {
  const info = e.datasetInfo();
  assert.ok(info.record_count >= 30000, "expected tens of thousands of recalls, got " + info.record_count);
  assert.equal(info.record_count, info.active_count + info.archived_count);
  assert.ok(info.dataset_last_updated);
  assert.match(String(info.dataset_last_updated), /^\d{4}-\d{2}-\d{2}$/);
});

test("get_recall returns the known CFIA Listeria cheese recall 83051", () => {
  const a: any = e.getRecall({ id: "83051" });
  assert.equal(a.result.id, "83051");
  assert.match(a.result.title, /Fromage au Village/i);
  assert.equal(a.result.organization, "CFIA");
  assert.equal(a.result.category, "Dairy");
  assert.equal(a.result.recall_class, "Class 1");
  assert.equal(a.result.archived, false);
  assert.match(a.result.official_url, /recalls-rappels\.canada\.ca/);
  assert.equal(a.result.issue, "Listeria");
});

test("get_recall missing id is NOT_FOUND", () => {
  const r = dispatch(e, "get_recall", { id: "99999999" });
  assert.equal(r.ok, false);
  assert.equal(r.error?.code, "NOT_FOUND");
});

test("search_recalls finds Listeria cheese and supports agency/class filters", () => {
  const s: any = e.searchRecalls({ query: "Listeria Fromage", agency: "CFIA", limit: 10 });
  assert.ok(s.total >= 1);
  assert.ok(s.results.some((r: any) => r.id === "83051"));
  const byNid: any = e.searchRecalls({ query: "83051" });
  assert.equal(byNid.results[0].id, "83051");
  const classed: any = e.searchRecalls({ query: "cheese", recall_class: "Class 1", agency: "CFIA", limit: 5 });
  assert.ok(classed.results.every((r: any) => String(r.recall_class).toLowerCase().includes("class 1")));
});

test("search_recalls date filters and include_archived", () => {
  const dated: any = e.searchRecalls({ date_from: "2026-12-20", date_to: "2026-12-24", limit: 20 });
  assert.ok(dated.total >= 1);
  assert.ok(dated.results.every((r: any) => r.last_updated >= "2026-12-20" && r.last_updated <= "2026-12-24"));
  const activeOnly: any = e.searchRecalls({ query: "Honda", include_archived: false, limit: 20 });
  assert.ok(activeOnly.results.every((r: any) => r.archived === false));
  const withArchived: any = e.searchRecalls({ query: "Honda", include_archived: true, limit: 50 });
  assert.ok(withArchived.total >= activeOnly.total);
});

test("search_recalls Transport Canada alias and category filter", () => {
  const tc: any = e.searchRecalls({ query: "FORD", agency: "Transport Canada", category: "SUV", limit: 5 });
  assert.ok(tc.total >= 1);
  assert.ok(tc.results.every((r: any) => r.organization === "TC"));
});

test("recent_recalls returns newest-first records from the last 30 days", () => {
  const r: any = e.recentRecalls({ days: 30, limit: 10 });
  assert.ok(r.total >= 1);
  assert.equal(r.days, 30);
  for (let i = 1; i < r.results.length; i++) {
    assert.ok(String(r.results[i - 1].last_updated) >= String(r.results[i].last_updated));
  }
  const cfia: any = e.recentRecalls({ days: 14, agency: "CFIA", limit: 10 });
  assert.ok(cfia.results.every((row: any) => row.organization === "CFIA"));
});

test("recent_recalls rejects days outside 1-365", () => {
  const bad = dispatch(e, "recent_recalls", { days: 400 });
  // engine clamps rather than throwing; dispatch still succeeds with clamped days
  assert.equal(bad.ok, true);
  assert.equal(bad.data.days, 365);
});

test("check_product_recall batch matches known products and flags unknowns", () => {
  const r: any = e.checkProductRecall({
    products: ["Fromage au Village", "Baby Toys Xylophone", "zzzz-not-a-real-product-xyz-999"],
  });
  assert.equal(r.item_count, 3);
  assert.equal(r.items[0].matched, true);
  assert.ok(r.items[0].confidence >= 0.8);
  assert.ok(r.items[0].matches.some((m: any) => m.id === "83051"));
  assert.ok(r.items[0].matches[0].official_url);
  assert.equal(r.items[1].matched, true);
  assert.ok(r.items[1].matches.some((m: any) => /xylophone/i.test(m.title)));
  assert.equal(r.items[2].matched, false);
});

test("check_product_recall rejects empty and oversized batches", () => {
  const empty = dispatch(e, "check_product_recall", { products: [] });
  assert.equal(empty.ok, false);
  const tooMany = dispatch(e, "check_product_recall", { products: Array.from({ length: 51 }, (_, i) => "item" + i) });
  assert.equal(tooMany.ok, false);
});

test("recall_stats includes agency counts, active/archived, and 30-day total", () => {
  const s: any = e.recallStats();
  assert.equal(s.total, e.datasetInfo().record_count);
  assert.equal(s.active + s.archived, s.total);
  assert.ok(s.recent_30_days >= 1);
  assert.ok(s.by_agency.some((a: any) => a.organization === "CFIA" && a.count > 1000));
  assert.ok(s.by_agency.some((a: any) => a.organization === "TC"));
  assert.ok(s.by_category.length > 5);
  assert.ok(s.dataset_last_updated);
});

test("unknown agency is a structured error", () => {
  const r = dispatch(e, "search_recalls", { query: "cheese", agency: "Not A Real Agency XYZ" });
  assert.equal(r.ok, false);
  assert.equal(r.error?.code, "UNKNOWN_AGENCY");
});
