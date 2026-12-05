import { describe, expect, it } from "vitest";
import { leadQueueStatus, leadsForQueue } from "@/lib/lead-queue";
import type { Lead } from "@/lib/types";

function lead(overrides: Partial<Lead>): Lead {
  return {
    id: "company-1",
    company: "Example",
    domain: "example.com",
    category: "Retail",
    location: "United States",
    contactName: "",
    contactRole: "Decision-maker unverified",
    score: 40,
    status: "review",
    rationale: "More evidence is required.",
    gaps: ["Named decision-maker"],
    evidence: [],
    draft: { subject: "Example", body: "Hello", status: "pending" },
    ...overrides
  };
}

describe("task-focused lead queues", () => {
  const researchLead = lead({ id: "research" });
  const qualifiedLead = lead({ id: "qualified", status: "qualified", score: 80, gaps: [], draft: { subject: "Qualified", body: "Hello", status: "approved" } });

  it("keeps every sourced company in Research", () => {
    expect(leadsForQueue([researchLead, qualifiedLead], "research")).toHaveLength(2);
  });

  it("shows only qualified companies in Outreach", () => {
    expect(leadsForQueue([researchLead, qualifiedLead], "outreach").map((item) => item.id)).toEqual(["qualified"]);
  });

  it("shows qualification state in Research and draft state in Outreach", () => {
    expect(leadQueueStatus(qualifiedLead, "research")).toBe("Qualified");
    expect(leadQueueStatus(qualifiedLead, "outreach")).toBe("approved");
    expect(leadQueueStatus(lead({ status: "rejected" }), "research")).toBe("Rejected");
  });
});
