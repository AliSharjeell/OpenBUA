// WhatsApp Agent Platform v1. Keep the key and sender binding in this session only.
type Update = { next_offset: number; entry?: { changes: { value: {
  messages?: { id: string; from: string; type: string; text?: { body: string } }[]
} }[] }[] };

export async function listenWhatsApp(options: {
  key: string;
  code: string;
  signal: AbortSignal;
  status: (value: string) => void;
  answer: (question: string) => Promise<string>;
  sent?: (id: string) => void;
  request?: typeof fetch;
  delay?: (ms: number) => Promise<void>;
}) {
  const { key, code, signal, status, answer, request = fetch } = options;
  if (!key.trim() || code.length < 8) throw new Error("Missing key or pairing challenge");
  const delay = options.delay ?? ((ms: number) => new Promise<void>((resolve) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  }));
  const base = "https://api.whatsapp.com/agent/v1/";
  const headers = { Authorization: "Bearer " + key, "Content-Type": "application/json" };
  let owner = "";
  let offset: number | undefined;
  let failures = 0;
  const seen = new Set<string>();
  while (!signal.aborted) {
    const start = Date.now();
    const url = new URL("updates?timeout=20&limit=1", base);
    if (offset !== undefined) url.searchParams.set("offset", String(offset));
    const response = await request(url, { headers, redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]) }).catch(() => null);
    if (signal.aborted) return;
    if (!response || response.status === 429 || response.status >= 500) {
      status("Reconnecting");
      await delay(Math.min(60000, 6000 * 2 ** failures++));
      continue;
    }
    if (!response.ok) throw new Error(response.status === 409 ? "Another poller is using this key" : "Check WhatsApp key (" + response.status + ")");
    failures = 0;
    const data: Update = await response.json();
    if (!Number.isSafeInteger(data.next_offset) || data.next_offset < (offset ?? 0)) throw new Error("Invalid updates cursor");
    offset = data.next_offset;
    for (const entry of data.entry ?? []) for (const change of entry.changes) {
      for (const m of change.value.messages ?? []) {
        if (!m.id || seen.has(m.id) || !/^user:.+/.test(m.from) || m.type !== "text" || !m.text?.body.trim()) continue;
        seen.add(m.id);
        if (seen.size > 500) seen.delete(seen.values().next().value!);
        if (!owner) {
          if (m.text.body.trim() === code) owner = m.from;
          continue;
        }
        if (owner !== m.from || m.text.body.trim() === code) continue;
        signal.throwIfAborted();
        status("Working");
        const text = await answer(m.text.body);
        signal.throwIfAborted();
        if (!text.trim()) throw new Error("No verified reply");
        const sent = await request(base + "messages", {
          method: "POST", headers, redirect: "error",
          signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
          body: JSON.stringify({ messaging_product: "whatsapp", to: owner, type: "text",
            text: { body: text.length > 4096 ? text.slice(0, 4092) + "..." : text } }),
        });
        if (!sent.ok) throw new Error("Reply failed (" + sent.status + ")");
        const result = await sent.json() as { messages?: {id:string}[] };
        if (result.messages?.[0]) options.sent?.(result.messages[0].id);
        if (!signal.aborted) await delay(5100);
      }
    }
    if (signal.aborted) return;
    status(owner ? "Connected" : "Waiting for code");
    await delay(Math.max(0, 4200 - (Date.now() - start)));
  }
}
