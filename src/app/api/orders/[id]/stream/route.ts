import { requireUser } from "@/lib/auth";
import { trackOrder } from "@/lib/commerce";
import { route } from "@/lib/http";

export const maxDuration = 300;

/** Server-Sent Events: pushes the order each time its status changes. EventSource reconnects if the function times out. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const user = await requireUser(req);
  const { id } = await params;
  await trackOrder(user, id); // 404 before the stream opens if it is not this user's order
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const stopAt = Date.now() + 280_000;
      let last = "";
      while (!req.signal.aborted && Date.now() < stopAt) {
        const order = await trackOrder(user, id);
        if (order.status !== last) controller.enqueue(encoder.encode(`data: ${JSON.stringify(order)}\n\n`));
        last = order.status;
        if (last === "DELIVERED" || last === "CANCELLED") break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (!req.signal.aborted) controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
});
