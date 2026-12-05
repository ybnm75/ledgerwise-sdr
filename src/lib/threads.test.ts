import { describe, expect, it } from "vitest";
import { humanReplyBlockReason, nextThreadState, protectedThreadReply } from "@/lib/threads";

describe("conversation state priority", () => {
  it("keeps suppression permanent even when a later message asks to book", () => {
    const guard = protectedThreadReply({ state: "suppressed", owner: "agent", suppressed: true });

    expect(guard).toMatchObject({ action: "suppress", reply: "" });
    expect(nextThreadState("suppressed", { action: "offer_slots" })).toBe("suppressed");
  });

  it("keeps a human-required thread blocked until a person resolves it", () => {
    const guard = protectedThreadReply({ state: "handoff", owner: "agent", suppressed: false });

    expect(guard).toMatchObject({ action: "handoff", riskFlags: ["human_required"] });
    expect(nextThreadState("handoff", { action: "reply" })).toBe("handoff");
  });

  it("allows ordinary active threads to move into booking", () => {
    expect(protectedThreadReply({ state: "agent", owner: "agent", suppressed: false })).toBeNull();
    expect(nextThreadState("agent", { action: "offer_slots" })).toBe("booking");
  });

  it("allows a new stop request to override every non-terminal state", () => {
    expect(nextThreadState("booking", { action: "suppress" })).toBe("suppressed");
    expect(nextThreadState("agent", { action: "handoff" })).toBe("handoff");
  });

  it("allows a human owner to record a reply while keeping the handoff", () => {
    expect(humanReplyBlockReason({ owner: "human", state: "handoff", suppressed: false })).toBeNull();
  });

  it("requires takeover before a human reply can be recorded", () => {
    expect(humanReplyBlockReason({ owner: "agent", state: "handoff", suppressed: false })).toContain("Take over");
  });

  it("never allows a reply to a suppressed contact", () => {
    expect(humanReplyBlockReason({ owner: "human", state: "suppressed", suppressed: true })).toContain("permanently suppressed");
  });
});
