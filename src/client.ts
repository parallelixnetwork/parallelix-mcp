/**
 * Typed client for the ParalleliX Compute API (/v1). Reads its key + base URL
 * from the environment so the MCP server stays a thin stdio shim with no crypto
 * vocabulary of its own.
 */
const BASE = (process.env.PARALLELIX_BASE_URL ?? "https://api.parallelix.io").replace(/\/$/, "");
const KEY = process.env.PARALLELIX_API_KEY ?? "";

function headers(): Record<string, string> {
  return { "content-type": "application/json", authorization: `Bearer ${KEY}` };
}

export interface InferResult {
  content: string;
  nodeId: string | null;
  poe: string | null;
  costPrlx: number | null;
}

export async function infer(prompt: string, model?: string): Promise<InferResult> {
  const r = await fetch(`${BASE}/v1/chat/completions`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }] }),
  });
  if (!r.ok) throw new Error(`infer failed: ${r.status} ${await r.text()}`);
  const d = (await r.json()) as {
    choices?: { message?: { content?: string } }[];
    parallelix?: { nodeId?: string; poe?: string; costPrlx?: number };
  };
  return {
    content: d.choices?.[0]?.message?.content ?? "",
    nodeId: d.parallelix?.nodeId ?? null,
    poe: d.parallelix?.poe ?? null,
    costPrlx: d.parallelix?.costPrlx ?? null,
  };
}

export async function submitBatch(prompts: string[], model?: string): Promise<string> {
  const r = await fetch(`${BASE}/v1/batch`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ prompts, model }),
  });
  if (!r.ok) throw new Error(`batch submit failed: ${r.status} ${await r.text()}`);
  return ((await r.json()) as { batchId: string }).batchId;
}

export interface BatchItem {
  idx: number;
  status: string;
  result: string | null;
  poe: string | null;
}
export interface BatchView {
  done: number;
  total: number;
  pending: number;
  items: BatchItem[];
}

export async function pollBatch(batchId: string): Promise<BatchView> {
  const r = await fetch(`${BASE}/v1/batch/${batchId}`, { headers: headers() });
  if (!r.ok) throw new Error(`batch poll failed: ${r.status}`);
  return (await r.json()) as BatchView;
}

/**
 * Submit prompts and poll until every item is terminal or the timeout elapses.
 * Returns the per-item results (partial if it timed out). 2s poll interval.
 */
export async function batchMap(
  prompts: string[],
  model: string | undefined,
  timeoutMs = 180_000,
): Promise<BatchItem[]> {
  const batchId = await submitBatch(prompts, model);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await pollBatch(batchId);
    if (v.pending === 0 || Date.now() > deadline) return v.items;
    await new Promise((res) => setTimeout(res, 2000));
  }
}

export async function models(): Promise<string[]> {
  const r = await fetch(`${BASE}/v1/models`, { headers: headers() });
  if (!r.ok) throw new Error(`models failed: ${r.status}`);
  return ((await r.json()) as { data: { id: string }[] }).data.map((m) => m.id);
}

export interface UsageView {
  requests: number;
  creditsSpent: number;
  balance: number;
}
export async function usage(): Promise<UsageView> {
  const r = await fetch(`${BASE}/v1/usage`, { headers: headers() });
  if (!r.ok) throw new Error(`usage failed: ${r.status}`);
  return (await r.json()) as UsageView;
}
