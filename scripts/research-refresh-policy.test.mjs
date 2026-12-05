import { describe, expect, it } from "vitest";
import {
  automatedRefreshDeletes,
  mergeRefreshEvidence,
  preferredRefreshLocation
} from "./research-refresh-policy.mjs";
import { qualifyEvidence } from "./research-policy.mjs";

describe("scheduled research refresh", () => {
  const humanEvidence = [
    { kind: "location", claim: "Austin, Texas" },
    { kind: "contact", claim: "Michael Landa is CEO" },
    { kind: "scale", claim: "Products are sold through 179 stores" }
  ];

  it("keeps human evidence in the refreshed qualification result", () => {
    const automated = [
      { kind: "commerce", claim: "Nulo sells pet food online" },
      { kind: "trigger", claim: "Nulo launched a current campaign" }
    ];

    const result = qualifyEvidence(mergeRefreshEvidence(automated, humanEvidence));

    expect(result.score).toBe(80);
    expect(result.band).toBe("qualified");
    expect(result.gaps).toEqual([]);
  });

  it("uses a human-verified location instead of overwriting it", () => {
    expect(preferredRefreshLocation("Location unverified", humanEvidence)).toBe("Austin, Texas");
    expect(preferredRefreshLocation("New York", [])).toBe("New York");
  });

  it("deletes only automated evidence and unverified contacts", () => {
    const operations = automatedRefreshDeletes("company_nulo");

    expect(operations[0].sql).toContain("id NOT LIKE 'manual_%'");
    expect(operations[1].sql).toContain("email_status <> 'source-verified'");
    expect(operations.every((operation) => operation.args[0] === "company_nulo")).toBe(true);
  });
});
