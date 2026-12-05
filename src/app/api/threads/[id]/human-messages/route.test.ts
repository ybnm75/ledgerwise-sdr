import { beforeEach, describe, expect, it, vi } from "vitest";

const { recordHumanReply } = vi.hoisted(() => ({ recordHumanReply: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireApiSession: () => ({ session: { sub: "reviewer" }, response: null }) }));
vi.mock("@/lib/threads", () => ({ recordHumanReply }));

import { POST } from "@/app/api/threads/[id]/human-messages/route";

function request(body: unknown) {
  return new Request("https://ledgerwise.example/api/threads/demo-thread/human-messages", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://ledgerwise.example" },
    body: JSON.stringify(body)
  });
}

describe("human conversation reply route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recordHumanReply.mockResolvedValue({ messageId: "message-1", threads: [] });
  });

  it("records a reply from the authenticated reviewer", async () => {
    const response = await POST(request({ message: "I will confirm this with our security team." }), { params: Promise.resolve({ id: "demo-thread" }) });

    expect(response.status).toBe(201);
    expect(recordHumanReply).toHaveBeenCalledWith({
      threadId: "demo-thread",
      message: "I will confirm this with our security team.",
      actorId: "reviewer"
    });
  });

  it("rejects an empty reply", async () => {
    const response = await POST(request({ message: "   " }), { params: Promise.resolve({ id: "demo-thread" }) });

    expect(response.status).toBe(400);
    expect(recordHumanReply).not.toHaveBeenCalled();
  });

  it("returns a conflict when the conversation cannot accept a human reply", async () => {
    recordHumanReply.mockRejectedValue(new Error("Take over this conversation before recording a human reply."));

    const response = await POST(request({ message: "Hello" }), { params: Promise.resolve({ id: "demo-thread" }) });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Take over this conversation before recording a human reply." });
  });
});
