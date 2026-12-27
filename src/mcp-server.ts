#!/usr/bin/env node
/**
 * Canada Recalls & Safety Alerts Lookup - MCP server.
 *   node dist/src/mcp-server.js            # stdio
 *   node dist/src/mcp-server.js --http     # Streamable HTTP on 0.0.0.0:$PORT (default 8080), endpoint /mcp
 *   MCP_TRANSPORT=http ...                 # same as --http
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer as createHttpServer } from "node:http";
import { RecallEngine, VERSION } from "./engine.js";
import { TOOL_DEFS, TOOL_NAMES, dispatch, ToolName } from "./tools.js";

export function createMcpServer(engine: RecallEngine): McpServer {
  const server = new McpServer(
    { name: "canada-recalls-safety-alerts", version: VERSION },
    {
      instructions: "Canadian recalls and safety alerts from the official Government of Canada open data (Health Canada, CFIA, Transport Canada). Use search_recalls for keyword/brand/product search, get_recall for a known NID, recent_recalls for monitoring, check_product_recall to batch-check 1-50 products, and recall_stats for dataset counts. Results are informational; always confirm on the official recall page.",
    },
  );
  for (const name of TOOL_NAMES) {
    const def = TOOL_DEFS[name];
    server.registerTool(
      name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.schema,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (args: any) => {
        const r = dispatch(engine, name as ToolName, args);
        if (!r.ok) {
          return { isError: true, content: [{ type: "text" as const, text: JSON.stringify(r.error, null, 2) }] };
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(r.data, null, 2) }],
          structuredContent: r.data,
        };
      },
    );
  }
  return server;
}

async function main() {
  const engine = new RecallEngine();
  const http = process.argv.includes("--http") || (process.env.MCP_TRANSPORT ?? "").toLowerCase() === "http";
  if (!http) {
    const server = createMcpServer(engine);
    await server.connect(new StdioServerTransport());
    console.error("canada-recalls-safety-alerts MCP server running on stdio (" + engine.meta.record_count + " records)");
    return;
  }
  const port = Number(process.env.PORT || process.env.MCP_PORT || 8080);
  const host = process.env.HOST || "0.0.0.0";
  const httpServer = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health" || url.pathname === "/healthz")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        status: "ok",
        server: "canada-recalls-safety-alerts",
        version: VERSION,
        dataset: engine.datasetInfo(),
      }));
      return;
    }
    if (url.pathname === "/mcp" || url.pathname === "/") {
      if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "application/json", allow: "POST" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. POST JSON-RPC to /mcp." }, id: null }));
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      let parsed: unknown;
      try { parsed = body ? JSON.parse(body) : undefined; } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }));
        return;
      }
      try {
        const server = createMcpServer(engine);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => { transport.close(); server.close(); });
        await server.connect(transport);
        await transport.handleRequest(req, res, parsed);
      } catch (err) {
        console.error("MCP request failed", err);
        if (!res.headersSent) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null }));
        }
      }
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found. Use POST /mcp or GET /health." }));
  });
  httpServer.listen(port, host, () => console.error("canada-recalls-safety-alerts MCP server (Streamable HTTP) listening on " + host + ":" + port + "/mcp"));
}

const isDirect = process.argv[1] && (process.argv[1].endsWith("mcp-server.js") || process.argv[1].endsWith("mcp-server.ts"));
if (isDirect) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
