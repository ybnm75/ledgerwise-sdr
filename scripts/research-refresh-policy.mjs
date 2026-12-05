export function preservedHumanEvidence(rows) {
  return rows.map((row) => ({
    kind: String(row.kind),
    claim: String(row.claim || "")
  }));
}

export function mergeRefreshEvidence(automatedEvidence, humanEvidence) {
  return [...automatedEvidence, ...preservedHumanEvidence(humanEvidence)];
}

export function preferredRefreshLocation(extractedLocation, humanEvidence) {
  const verifiedLocation = humanEvidence.find((item) => String(item.kind) === "location");
  return verifiedLocation ? String(verifiedLocation.claim) : extractedLocation;
}

export function automatedRefreshDeletes(companyId) {
  return [
    {
      sql: "DELETE FROM evidence WHERE company_id = ? AND id NOT LIKE 'manual_%'",
      args: [companyId]
    },
    {
      sql: "DELETE FROM contacts WHERE company_id = ? AND email_status <> 'source-verified'",
      args: [companyId]
    }
  ];
}
