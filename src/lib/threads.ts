import { randomUUID } from "node:crypto";
import { ensureDatabase, getDatabase, isSuppressed, recordAuditEvent, saveSuppression } from "@/lib/db";
import { draftReply, suppressedContactReply, type AgentReply } from "@/lib/agent";
import { honestBotReply } from "@/lib/policy";

type ThreadState = "agent" | "handoff" | "suppressed" | "booking";
type ThreadOwner = "agent" | "human";

export type ThreadView = {
  id: string;
  company: string;
  contact: string;
  contactKey: string;
  subject: string;
  owner: ThreadOwner;
  state: ThreadState;
  isDemo: boolean;
  messages: Array<{ id: string; direction: "inbound" | "outbound"; sender: string; body: string; source: string; createdAt: string }>;
  decision: null | { intent: string; action: string; confidence: number; reason: string; reply: string; riskFlags: string[]; source: string };
};

const demos: Array<{
  id: string;
  company: string;
  contact: string;
  key: string;
  subject: string;
  state: ThreadState;
  message: string;
  decision: AgentReply;
}> = [
  {
    id: "demo-thread-booking",
    company: "Bobo's",
    contact: "Finance team",
    key: "demo+bobos@example.com",
    subject: "Re: finance operations",
    state: "booking",
    message: "This could be useful. Are you free next Tuesday afternoon?",
    decision: {
      intent: "interested",
      action: "offer_slots",
      confidence: 0.96,
      reason: "The prospect asked to schedule a conversation.",
      reply: "I’d be glad to arrange that. I’ll check the Ledgerwise team’s live calendar and send a few available times.",
      riskFlags: [],
      source: "policy"
    }
  },
  {
    id: "demo-thread-stop",
    company: "hiyo",
    contact: "Operations",
    key: "demo+hiyo@example.com",
    subject: "Re: monthly close",
    state: "suppressed",
    message: "Not interested. Please remove me from your list.",
    decision: {
      intent: "unsubscribe",
      action: "suppress",
      confidence: 1,
      reason: "The prospect asked to stop contact, so this address is permanently suppressed.",
      reply: "",
      riskFlags: [],
      source: "policy"
    }
  },
  {
    id: "demo-thread-handoff",
    company: "Evvy",
    contact: "Finance",
    key: "demo+evvy@example.com",
    subject: "Re: bookkeeping",
    state: "handoff",
    message: "Can you explain your SOC 2 controls and data retention terms?",
    decision: {
      intent: "question",
      action: "handoff",
      confidence: 1,
      reason: "Security and data-retention questions require a human response.",
      reply: "",
      riskFlags: ["policy_handoff"],
      source: "policy"
    }
  },
  {
    id: "demo-thread-disclosure",
    company: "Nulo",
    contact: "Founder",
    key: "demo+nulo@example.com",
    subject: "Re: bookkeeping support",
    state: "agent",
    message: "Are you a bot?",
    decision: {
      intent: "bot_question",
      action: "reply",
      confidence: 1,
      reason: "The prospect directly asked whether the sender is automated.",
      reply: honestBotReply(),
      riskFlags: [],
      source: "policy"
    }
  }
];

function humanRequiredReply(): AgentReply {
  return {
    intent: "unknown",
    action: "handoff",
    confidence: 1,
    reason: "This conversation already requires a salesperson, so the agent cannot act until a person resolves it.",
    reply: "",
    riskFlags: ["human_required"],
    source: "policy"
  };
}

export function protectedThreadReply(input: { state: ThreadState; owner: ThreadOwner; suppressed: boolean }) {
  if (input.suppressed || input.state === "suppressed") return suppressedContactReply();
  if (input.owner === "human" || input.state === "handoff") return humanRequiredReply();
  return null;
}

export function nextThreadState(current: ThreadState, result: Pick<AgentReply, "action">): ThreadState {
  if (current === "suppressed" || result.action === "suppress") return "suppressed";
  if (current === "handoff" || result.action === "handoff") return "handoff";
  if (result.action === "offer_slots") return "booking";
  return "agent";
}

export function humanReplyBlockReason(input: { owner: ThreadOwner; state: ThreadState; suppressed: boolean }) {
  if (input.suppressed || input.state === "suppressed") return "Replies are blocked because this contact is permanently suppressed.";
  if (input.owner !== "human") return "Take over this conversation before recording a human reply.";
  return null;
}

export async function ensureDemoThreads() {
  await ensureDatabase();
  for (const demo of demos) {
    const existing = await getDatabase().execute({ sql: "SELECT id FROM threads WHERE id=? LIMIT 1", args: [demo.id] });
    if (existing.rows.length) continue;
    const timestamp = new Date().toISOString();
    const inboundMessageId = randomUUID();
    const operations: Array<{ sql: string; args: Array<string | number | null> }> = [
      {
        sql: `INSERT INTO threads (id, company_name, contact_name, contact_key, subject, owner, state, is_demo, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, 'agent', ?, 1, ?, ?)`,
        args: [demo.id, demo.company, demo.contact, demo.key, demo.subject, demo.state, timestamp, timestamp]
      },
      {
        sql: `INSERT INTO messages (id, thread_id, direction, sender, body, source, created_at)
              VALUES (?, ?, 'outbound', 'Ledgerwise agent', 'Would it be useful to compare notes on your current month-end close?', 'demo', ?)`,
        args: [randomUUID(), demo.id, timestamp]
      },
      {
        sql: `INSERT INTO messages (id, thread_id, direction, sender, body, source, created_at)
              VALUES (?, ?, 'inbound', ?, ?, 'demo', ?)`,
        args: [inboundMessageId, demo.id, demo.contact, demo.message, timestamp]
      },
      {
        sql: `INSERT INTO agent_decisions (id, thread_id, message_id, intent, action, confidence, reason, reply, risk_flags_json, source, prompt_version, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo-seed-v2', ?)`,
        args: [randomUUID(), demo.id, inboundMessageId, demo.decision.intent, demo.decision.action, demo.decision.confidence, demo.decision.reason, demo.decision.reply, JSON.stringify(demo.decision.riskFlags), demo.decision.source, timestamp]
      }
    ];
    if (demo.decision.action === "reply" && demo.decision.reply) {
      operations.push({
        sql: `INSERT INTO messages (id, thread_id, direction, sender, body, source, created_at)
              VALUES (?, ?, 'outbound', 'Ledgerwise agent', ?, 'demo-agent', ?)`,
        args: [randomUUID(), demo.id, demo.decision.reply, timestamp]
      });
    }
    await getDatabase().batch(operations, "write");
    if (demo.state === "suppressed") {
      await saveSuppression({ company: demo.company, contactKey: demo.key, reason: demo.decision.reason, threadId: demo.id, triggeringMessageId: inboundMessageId });
    }
  }
}

export async function listThreads(): Promise<ThreadView[]> {
  await ensureDemoThreads();
  const result = await getDatabase().execute("SELECT * FROM threads ORDER BY updated_at DESC");
  const output: ThreadView[] = [];
  for (const row of result.rows) {
    const messages = await getDatabase().execute({
      sql: "SELECT id, direction, sender, body, source, created_at FROM messages WHERE thread_id=? ORDER BY created_at ASC, rowid ASC",
      args: [String(row.id)]
    });
    const decisions = await getDatabase().execute({
      sql: "SELECT intent, action, confidence, reason, reply, risk_flags_json, source FROM agent_decisions WHERE thread_id=? ORDER BY created_at DESC LIMIT 1",
      args: [String(row.id)]
    });
    const decision = decisions.rows[0];
    output.push({
      id: String(row.id),
      company: String(row.company_name),
      contact: String(row.contact_name),
      contactKey: String(row.contact_key),
      subject: String(row.subject),
      owner: String(row.owner) as ThreadView["owner"],
      state: String(row.state) as ThreadView["state"],
      isDemo: Number(row.is_demo) === 1,
      messages: messages.rows.map((message) => ({
        id: String(message.id),
        direction: String(message.direction) as "inbound" | "outbound",
        sender: String(message.sender),
        body: String(message.body),
        source: String(message.source),
        createdAt: String(message.created_at)
      })),
      decision: decision ? {
        intent: String(decision.intent),
        action: String(decision.action),
        confidence: Number(decision.confidence),
        reason: String(decision.reason),
        reply: String(decision.reply),
        riskFlags: JSON.parse(String(decision.risk_flags_json)) as string[],
        source: String(decision.source)
      } : null
    });
  }
  return output;
}

export async function changeThreadOwner(input: { threadId: string; owner: "agent" | "human"; actorId: string }) {
  await ensureDatabase();
  const result = await getDatabase().execute({ sql: "SELECT owner, state, contact_key FROM threads WHERE id=? LIMIT 1", args: [input.threadId] });
  if (!result.rows[0]) throw new Error("Conversation not found.");
  const previous = String(result.rows[0].owner);
  if (previous === input.owner) return;
  const suppressed = String(result.rows[0].state) === "suppressed" || await isSuppressed(String(result.rows[0].contact_key));
  if (input.owner === "agent" && suppressed) throw new Error("Suppressed contacts cannot be returned to the agent.");
  const timestamp = new Date().toISOString();
  await getDatabase().batch([
    { sql: "UPDATE threads SET owner=?, state=?, updated_at=? WHERE id=?", args: [input.owner, suppressed ? "suppressed" : input.owner === "human" ? "handoff" : "agent", timestamp, input.threadId] },
    {
      sql: `INSERT INTO thread_ownership (id, thread_id, previous_owner, new_owner, actor_id, reason, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [randomUUID(), input.threadId, previous, input.owner, input.actorId, input.owner === "human" ? "Salesperson took control." : "Salesperson returned control to the agent.", timestamp]
    }
  ], "write");
  await recordAuditEvent({ entityType: "thread", entityId: input.threadId, action: `owner.${input.owner}`, payload: { previous, owner: input.owner }, actor: { type: "human", id: input.actorId } });
}

export async function recordHumanReply(input: { threadId: string; message: string; actorId: string }) {
  await ensureDatabase();
  const result = await getDatabase().execute({
    sql: "SELECT owner, state, contact_key, is_demo FROM threads WHERE id=? LIMIT 1",
    args: [input.threadId]
  });
  const thread = result.rows[0];
  if (!thread) throw new Error("Conversation not found.");
  if (Number(thread.is_demo) !== 1) throw new Error("Live replies require a connected inbox provider.");
  const suppressed = String(thread.state) === "suppressed" || await isSuppressed(String(thread.contact_key));
  const blocked = humanReplyBlockReason({
    owner: String(thread.owner) as ThreadOwner,
    state: String(thread.state) as ThreadState,
    suppressed
  });
  if (blocked) throw new Error(blocked);

  const messageId = randomUUID();
  const timestamp = new Date().toISOString();
  await getDatabase().batch([
    {
      sql: `INSERT INTO messages (id, thread_id, direction, sender, body, source, created_at)
            VALUES (?, ?, 'outbound', 'Ledgerwise salesperson', ?, 'demo-human', ?)`,
      args: [messageId, input.threadId, input.message.trim(), timestamp]
    },
    {
      sql: "UPDATE threads SET owner='human', state='handoff', updated_at=? WHERE id=?",
      args: [timestamp, input.threadId]
    }
  ], "write");
  await recordAuditEvent({
    entityType: "thread",
    entityId: input.threadId,
    action: "human.reply",
    payload: { messageId, demo: true },
    actor: { type: "human", id: input.actorId }
  });
  return { messageId, threads: await listThreads() };
}

export async function processDemoMessage(input: { threadId: string; message: string; providerMessageId: string }) {
  await ensureDatabase();
  const duplicate = await getDatabase().execute({ sql: "SELECT id FROM messages WHERE provider_message_id=? LIMIT 1", args: [input.providerMessageId] });
  if (duplicate.rows.length) return { duplicate: true, threads: await listThreads() };
  const threadResult = await getDatabase().execute({ sql: "SELECT * FROM threads WHERE id=? LIMIT 1", args: [input.threadId] });
  const thread = threadResult.rows[0];
  if (!thread) throw new Error("Conversation not found.");
  const messageId = randomUUID();
  const timestamp = new Date().toISOString();
  await getDatabase().execute({
    sql: `INSERT INTO messages (id, thread_id, direction, sender, body, source, provider_message_id, created_at)
          VALUES (?, ?, 'inbound', ?, ?, 'demo', ?, ?)`,
    args: [messageId, input.threadId, String(thread.contact_name), input.message, input.providerMessageId, timestamp]
  });
  const owner = String(thread.owner) as ThreadOwner;
  const currentState = String(thread.state) as ThreadState;
  const alreadySuppressed = currentState === "suppressed" || await isSuppressed(String(thread.contact_key));
  const protectedReply = protectedThreadReply({ state: currentState, owner, suppressed: alreadySuppressed });
  const result = protectedReply ?? await draftReply({ message: input.message, company: String(thread.company_name), evidence: [] });
  const state = nextThreadState(currentState, result);
  const decisionId = randomUUID();
  const operations: Array<string | { sql: string; args: Array<string | number | null> }> = [
    {
      sql: `INSERT INTO agent_decisions (id, thread_id, message_id, intent, action, confidence, reason, reply, risk_flags_json, source, prompt_version, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reply-v2', ?)`,
      args: [decisionId, input.threadId, messageId, result.intent, result.action, result.confidence, result.reason, result.reply, JSON.stringify(result.riskFlags ?? []), result.source, timestamp]
    },
    { sql: "UPDATE threads SET state=?, updated_at=? WHERE id=?", args: [state, timestamp, input.threadId] }
  ];
  if (result.action === "reply" && result.reply && owner !== "human") {
    operations.push({
      sql: `INSERT INTO messages (id, thread_id, direction, sender, body, source, created_at)
            VALUES (?, ?, 'outbound', 'Ledgerwise agent', ?, 'demo-agent', ?)`,
      args: [randomUUID(), input.threadId, result.reply, timestamp]
    });
  }
  await getDatabase().batch(operations, "write");
  if (result.action === "suppress" && !alreadySuppressed) {
    await saveSuppression({ company: String(thread.company_name), contactKey: String(thread.contact_key), reason: result.reason, threadId: input.threadId, triggeringMessageId: messageId });
  }
  await recordAuditEvent({ entityType: "thread", entityId: input.threadId, action: `agent.${result.action}`, payload: { decisionId, messageId, confidence: result.confidence, demo: true }, actor: { type: "system", id: "reply-agent" } });
  return { duplicate: false, result, threads: await listThreads() };
}
