import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXPECTED_TOOLS = ["check_product_recall", "get_recall", "recall_stats", "recent_recalls", "search_recalls"];

function parse(res: any) { return JSON.parse(res.content[0].text); }

async function exercise(client: Client) {
  const tools = await client.listTools();
  assert.deepEqual(tools.tools.map((t) => t.name).sort(), EXPECTED_TOOLS);

  const search = parse(await client.callTool({ name: "search_recalls", arguments: { query: "Listeria", agency: "CFIA", limit: 5 } }));
  assert.ok(search.total >= 1);
  assert.ok(search.results[0].official_url);

  const got = parse(await client.callTool({ name: "get_recall", arguments: { id: "83051" } }));
  assert.equal(got.result.id, "83051");
  assert.match(got.result.title, /Fromage au Village/i);

  const recent = parse(await client.callTool({ name: "recent_recalls", arguments: { days: 30, limit: 5 } }));
  assert.ok(recent.total >= 1);

  const check = parse(await client.callTool({ name: "check_product_recall", arguments: { products: ["Fromage au Village", "Baby Toys Xylophone"] } }));
  assert.equal(check.item_count, 2);
  assert.equal(check.matched_count, 2);

  const stats = parse(await client.callTool({ name: "recall_stats", arguments: {} }));
  assert.ok(stats.total >= 30000);

  const bad: any = await client.callTool({ name: "get_recall", arguments: { id: "99999999" } });
  assert.equal(bad.isError, true);
  assert.equal(parse(bad).code, "NOT_FOUND");
}

test("MCP server over stdio (official MCP client)", async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(ROOT, "dist/src/mcp-server.js")], cwd: ROOT });
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(transport);
  await exercise(client);
  await client.close();
});

test("MCP server over Streamable HTTP (official MCP client) + raw JSON-RPC + health", async () => {
  const port = 39000 + Math.floor(Math.random() * 1000);
  const proc = spawn(process.execPath, [join(ROOT, "dist/src/mcp-server.js"), "--http"], { cwd: ROOT, env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
  try {
    const base = "http://127.0.0.1:" + port;
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      try { up = (await fetch(base + "/health")).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(up, "HTTP server started");
    const health: any = await (await fetch(base + "/health")).json();
    assert.equal(health.status, "ok");
    assert.equal(health.server, "canada-recalls-safety-alerts");
    assert.ok(health.dataset.record_count >= 30000);
    assert.ok(health.version);

    const client = new Client({ name: "test-http-client", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp")));
    await exercise(client);
    await client.close();

    const rpc = async (body: any) => {
      const r = await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });
      return { status: r.status, body: await r.json() as any };
    };
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } } });
    assert.equal(init.status, 200);
    assert.equal(init.body.result.serverInfo.name, "canada-recalls-safety-alerts");
    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    assert.equal(list.body.result.tools.length, 5);
    const call = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_recall", arguments: { id: "83051" } } });
    const data = JSON.parse(call.body.result.content[0].text);
    assert.equal(data.result.id, "83051");
    assert.ok(call.body.result.structuredContent, "structuredContent returned");
  } finally {
    proc.kill();
  }
});

test("CLI search, get, recent, check, stats", () => {
  const run = (args: string[]) => JSON.parse(execFileSync(process.execPath, [join(ROOT, "dist/src/cli.js"), ...args], { cwd: ROOT, encoding: "utf8" }));
  const search = run(["search", "Listeria", "--agency", "CFIA", "--limit", "3"]);
  assert.ok(search.total >= 1);
  const got = run(["get", "83051"]);
  assert.equal(got.result.id, "83051");
  const recent = run(["recent", "--days", "30", "--limit", "3"]);
  assert.ok(recent.results.length >= 1);
  const check = run(["check", "Fromage au Village", "Baby Toys Xylophone"]);
  assert.equal(check.matched_count, 2);
  const stats = run(["stats"]);
  assert.ok(stats.total >= 30000);
});

test("Apify Actor local runs: all modes, batch, and error handling", () => {
  const run = (input: any) => {
    const dir = mkdtempSync(join(tmpdir(), "recalls-actor-"));
    const kv = join(dir, "key_value_stores", "default");
    execFileSync("mkdir", ["-p", kv]);
    writeFileSync(join(kv, "INPUT.json"), JSON.stringify(input));
    let status = 0;
    try {
      execFileSync(process.execPath, [join(ROOT, "dist/src/main.js")], { cwd: ROOT, env: { ...process.env, CRAWLEE_STORAGE_DIR: dir, APIFY_LOCAL_STORAGE_DIR: dir }, stdio: "pipe" });
    } catch (e: any) { status = e.status ?? 1; }
    const dsDir = join(dir, "datasets", "default");
    const items = readdirSync(dsDir).filter((f) => f.endsWith(".json") && f !== "__metadata__.json").sort()
      .map((f) => JSON.parse(readFileSync(join(dsDir, f), "utf8")));
    rmSync(dir, { recursive: true, force: true });
    return { status, items };
  };

  const search = run({ mode: "search", query: "Listeria", agency: "CFIA", limit: 5 });
  assert.equal(search.status, 0);
  assert.equal(search.items[0].ok, true);
  assert.ok(search.items[0].result.total >= 1);

  const got = run({ mode: "get", id: "83051" });
  assert.equal(got.items[0].ok, true);
  assert.equal(got.items[0].id, "83051");

  const recent = run({ mode: "recent", days: 30, agency: "CFIA", limit: 5 });
  assert.equal(recent.items[0].ok, true);

  const check = run({ mode: "check", products: ["Fromage au Village", "Baby Toys Xylophone"] });
  assert.equal(check.items[0].ok, true);
  assert.equal(check.items[0].matched_count, 2);

  const stats = run({ mode: "stats" });
  assert.equal(stats.items[0].ok, true);
  assert.ok(stats.items[0].total >= 30000);

  const batch = run({
    mode: "search",
    batch: [
      { mode: "get", id: "83051" },
      { mode: "search", query: "xylophone", limit: 3 },
      { mode: "stats" },
    ],
  });
  assert.equal(batch.items.length, 3);
  assert.ok(batch.items.every((i: any) => i.ok));

  const bad = run({ mode: "get", id: "99999999" });
  assert.notEqual(bad.status, 0, "all-failed run exits as failed");
  assert.equal(bad.items[0].ok, false);
  assert.equal(bad.items[0].error.code, "NOT_FOUND");
});
