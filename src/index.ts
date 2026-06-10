#!/usr/bin/env node
/**
 * parallelix-mcp — Model Context Protocol server for the ParalleliX Compute API.
 *
 * Gives an MCP client (Claude Code, Claude Desktop) tools to offload parallel
 * inference sub-tasks to the ParalleliX network, paid in $PRLX credits. The
 * pattern: a frontier agent orchestrates and reasons; the distributed
 * open-source fleet executes the cheap, embarrassingly-parallel parts (bulk
 * classify / extract / summarize / translate).
 *
 * Setup:
 *   PARALLELIX_API_KEY=pk_live_…   (create one in the ParalleliX app, Developers)
 *   PARALLELIX_BASE_URL=…          (optional; defaults to https://api.parallelix.io)
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { infer, batchMap, models, usage } from "./client.js";

const server = new Server(
  { name: "parallelix-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "parallel_map",
      description:
        "Run the SAME instruction over MANY items in parallel on the ParalleliX network. Ideal for bulk classify / extract / summarize / translate where each item is independent. Returns one result per item with a Proof-of-Execution hash. Use this instead of looping single calls: it fans out across the network's nodes simultaneously.",
      inputSchema: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: { type: "string" },
            description: "The inputs to process, one job each.",
          },
          instruction: {
            type: "string",
            description:
              "What to do with each item, e.g. 'Classify the sentiment as positive, negative, or neutral.'",
          },
          model: { type: "string", description: "Optional model id (see network_status)." },
        },
        required: ["items", "instruction"],
      },
    },
    {
      name: "infer",
      description:
        "Run a single prompt on the ParalleliX network. Returns the completion plus the serving node id and Proof-of-Execution hash. For bulk independent work, prefer parallel_map.",
      inputSchema: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          model: { type: "string", description: "Optional model id (see network_status)." },
        },
        required: ["prompt"],
      },
    },
    {
      name: "network_status",
      description: "List the models the ParalleliX network currently serves.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "usage",
      description:
        "Show this API key's request count, $PRLX credits spent, and remaining credit balance.",
      inputSchema: { type: "object", properties: {} },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  try {
    if (name === "parallel_map") {
      const items = (args?.items as string[]) ?? [];
      const instruction = (args?.instruction as string) ?? "";
      if (items.length === 0) {
        return { content: [{ type: "text", text: "parallel_map: 'items' must be a non-empty array." }], isError: true };
      }
      const prompts = items.map((it) => `${instruction}\n\nINPUT:\n${it}`);
      const results = await batchMap(prompts, args?.model as string | undefined);
      const text = results
        .map(
          (r) =>
            `#${r.idx} [${r.status}]${r.poe ? ` poe=${r.poe.slice(0, 12)}…` : ""}\n${r.result ?? "(no result)"}`,
        )
        .join("\n\n---\n\n");
      return { content: [{ type: "text", text }] };
    }
    if (name === "infer") {
      const r = await infer(args?.prompt as string, args?.model as string | undefined);
      const tag = `[served by node ${r.nodeId ?? "?"}${r.poe ? `, PoE ${r.poe.slice(0, 12)}…` : ""}]`;
      return { content: [{ type: "text", text: `${r.content}\n\n${tag}` }] };
    }
    if (name === "network_status") {
      const m = await models();
      return { content: [{ type: "text", text: `ParalleliX network models: ${m.join(", ") || "(none online)"}` }] };
    }
    if (name === "usage") {
      const u = await usage();
      return {
        content: [
          {
            type: "text",
            text: `Requests: ${u.requests}\nCredits spent: ${u.creditsSpent} $PRLX\nBalance: ${u.balance} $PRLX`,
          },
        ],
      };
    }
    return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
  } catch (e) {
    return { content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true };
  }
});

if (!process.env.PARALLELIX_API_KEY) {
  console.error(
    "parallelix-mcp: set PARALLELIX_API_KEY (create one in the ParalleliX app, Developers).",
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("parallelix-mcp running on stdio.");
