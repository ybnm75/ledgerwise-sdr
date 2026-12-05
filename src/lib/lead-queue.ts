import type { Lead } from "@/lib/types";

export type LeadQueueMode = "research" | "outreach";

export function leadsForQueue(leads: Lead[], mode: LeadQueueMode) {
  return mode === "outreach" ? leads.filter((lead) => lead.status === "qualified") : leads;
}

export function leadQueueStatus(lead: Lead, mode: LeadQueueMode) {
  if (mode === "outreach") return lead.draft.status;
  if (lead.status === "qualified") return "Qualified";
  if (lead.status === "rejected") return "Rejected";
  if (lead.status === "suppressed") return "Contact stopped";
  return "Research needed";
}
