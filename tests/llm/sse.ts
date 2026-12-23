/** A response that streams each value as one server-sent event. Strings go as they are. */
export function events(chunks: readonly unknown[], status = 200): Response {
  const body = chunks
    .map((chunk) => `data: ${typeof chunk === "string" ? chunk : JSON.stringify(chunk)}\n\n`)
    .join("");
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } });
}

/** A body that sends each piece after `everyMs` and never ends, unless `end` is set. */
export function trickle(pieces: readonly string[], everyMs: number, end = false): Response {
  const encoder = new TextEncoder();
  let next = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      await Bun.sleep(everyMs);
      const piece = pieces[next++];
      if (piece !== undefined) controller.enqueue(encoder.encode(piece));
      else if (end) controller.close();
      else await new Promise(() => {});
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}
