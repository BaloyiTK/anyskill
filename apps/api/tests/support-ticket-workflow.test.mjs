import test from "node:test";
import assert from "node:assert/strict";
import { SupportService } from "../dist/support/support.service.js";

test("customers cannot read another customer's support ticket", async () => {
  const prisma = { supportTicket: { findUnique: async () => ({ id: "ticket-1", customerId: "customer-2" }) } };
  const service = new SupportService(prisma);
  await assert.rejects(() => service.getCustomerTicket("customer-1", "ticket-1"), (error) => error?.status === 403);
});

test("customer replies reopen a ticket and notify its assigned agent", async () => {
  const writes = [];
  let lookup = 0;
  const ticket = { id: "ticket-1", customerId: "customer-1", status: "WAITING_ON_CUSTOMER", assigneeId: "agent-1" };
  const detail = { ...ticket, messages: [] };
  const tx = {
    supportTicketMessage: { create: async ({ data }) => writes.push({ type: "message", data }) },
    supportTicket: { update: async ({ data }) => writes.push({ type: "ticket", data }) },
    appNotification: { create: async ({ data }) => writes.push({ type: "notification", data }) },
  };
  const prisma = {
    supportTicket: { findUnique: async () => (++lookup === 1 ? ticket : detail) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new SupportService(prisma);
  await service.replyAsCustomer("customer-1", "ticket-1", { body: "I have added the requested information." });
  assert.equal(writes.find((x) => x.type === "message").data.body, "I have added the requested information.");
  assert.equal(writes.find((x) => x.type === "ticket").data.status, "OPEN");
  assert.equal(writes.find((x) => x.type === "notification").data.userId, "agent-1");
});

test("staff replies notify the customer and record an audit event", async () => {
  const writes = [];
  const ticket = { id: "ticket-1", customerId: "customer-1", status: "IN_PROGRESS" };
  const tx = {
    supportTicketMessage: { create: async ({ data }) => writes.push({ type: "message", data }) },
    supportTicket: { update: async ({ data }) => writes.push({ type: "ticket", data }) },
    appNotification: { create: async ({ data }) => writes.push({ type: "notification", data }) },
    staffAuditLog: { create: async ({ data }) => writes.push({ type: "audit", data }) },
  };
  const prisma = {
    supportTicket: { findUnique: async () => ticket },
    $transaction: async (callback) => callback(tx),
  };
  const service = new SupportService(prisma);
  service.getStaffTicket = async () => ({ id: "ticket-1" });
  await service.replyAsStaff("agent-1", "ticket-1", { body: "We are looking into this." });
  assert.equal(writes.find((x) => x.type === "ticket").data.status, "WAITING_ON_CUSTOMER");
  assert.equal(writes.find((x) => x.type === "notification").data.userId, "customer-1");
  assert.equal(writes.find((x) => x.type === "audit").data.actorId, "agent-1");
  assert.equal(writes.find((x) => x.type === "audit").data.targetUserId, "customer-1");
});

test("internal staff notes are hidden from customers and do not notify them", async () => {
  const writes = [];
  const tx = {
    supportTicketMessage: { create: async ({ data }) => writes.push({ type: "message", data }) },
    supportTicket: { update: async ({ data }) => writes.push({ type: "ticket", data }) },
    appNotification: { create: async ({ data }) => writes.push({ type: "notification", data }) },
    staffAuditLog: { create: async ({ data }) => writes.push({ type: "audit", data }) },
  };
  const prisma = { supportTicket: { findUnique: async () => ({ id: "ticket-1", customerId: "customer-1", status: "OPEN" }) }, $transaction: async (callback) => callback(tx) };
  const service = new SupportService(prisma);
  service.getStaffTicket = async () => ({ id: "ticket-1" });
  await service.replyAsStaff("agent-1", "ticket-1", { body: "Escalate to operations.", staffOnly: true });
  assert.equal(writes.find((x) => x.type === "message").data.staffOnly, true);
  assert.equal(writes.find((x) => x.type === "ticket").data.status, "IN_PROGRESS");
  assert.equal(writes.some((x) => x.type === "notification"), false);
  assert.equal(writes.find((x) => x.type === "audit").data.action, "SUPPORT_INTERNAL_NOTE_ADDED");
});


test("ticket creation stores the request and first customer message atomically", async () => {
  const writes = [];
  const tx = {
    supportTicket: {
      create: async ({ data }) => { writes.push({ type: "ticket", data }); return { id: "ticket-new" }; },
      findUniqueOrThrow: async ({ where }) => ({ id: where.id, customerId: "customer-1", messages: [] }),
    },
    supportTicketMessage: { create: async ({ data }) => writes.push({ type: "message", data }) },
  };
  const prisma = { $transaction: async (callback) => callback(tx) };
  const service = new SupportService(prisma);
  const result = await service.createTicket("customer-1", {
    subject: "  Cannot update my profile  ",
    category: "ACCOUNT",
    message: "  The save button does not respond.  ",
  });
  assert.equal(writes.find((x) => x.type === "ticket").data.subject, "Cannot update my profile");
  assert.deepEqual(writes.find((x) => x.type === "message").data, {
    ticketId: "ticket-new",
    senderId: "customer-1",
    body: "The save button does not respond.",
  });
  assert.equal(result.id, "ticket-new");
});

test("customer ticket detail explicitly excludes internal staff notes", async () => {
  let query;
  const prisma = {
    supportTicket: {
      findUnique: async (args) => {
        query = args;
        return { id: "ticket-1", customerId: "customer-1", messages: [{ body: "Public reply" }] };
      },
    },
  };
  const service = new SupportService(prisma);
  const result = await service.getCustomerTicket("customer-1", "ticket-1");
  assert.deepEqual(query.include.messages.where, { staffOnly: false });
  assert.deepEqual(result.messages, [{ body: "Public reply" }]);
});

test("staff assignment validates an active support agent and audits the change", async () => {
  const writes = [];
  const tx = {
    supportTicket: { update: async ({ data }) => writes.push({ type: "ticket", data }) },
    staffAuditLog: { create: async ({ data }) => writes.push({ type: "audit", data }) },
  };
  const prisma = {
    supportTicket: { findUnique: async () => ({ id: "ticket-1", customerId: "customer-1", assigneeId: null }) },
    staffMembership: { findUnique: async () => ({ role: "SUPPORT_AGENT", isActive: true }) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new SupportService(prisma);
  service.getStaffTicket = async () => ({ id: "ticket-1", assigneeId: "agent-1" });
  await service.assignTicket("admin-1", "ticket-1", "agent-1");
  assert.equal(writes.find((x) => x.type === "ticket").data.assigneeId, "agent-1");
  assert.equal(writes.find((x) => x.type === "audit").data.action, "SUPPORT_TICKET_ASSIGNED");
  assert.equal(writes.find((x) => x.type === "audit").data.actorId, "admin-1");
});

test("resolving a ticket notifies the customer and records the resolution note", async () => {
  const writes = [];
  const updated = { id: "ticket-1", status: "RESOLVED", priority: "NORMAL" };
  const tx = {
    supportTicket: { update: async ({ data }) => { writes.push({ type: "ticket", data }); return updated; } },
    staffAuditLog: { create: async ({ data }) => writes.push({ type: "audit", data }) },
    appNotification: { create: async ({ data }) => writes.push({ type: "notification", data }) },
  };
  const prisma = {
    supportTicket: { findUnique: async () => ({ id: "ticket-1", customerId: "customer-1", status: "IN_PROGRESS", priority: "NORMAL", assigneeId: "agent-1" }) },
    $transaction: async (callback) => callback(tx),
  };
  const service = new SupportService(prisma);
  service.getStaffTicket = async () => ({ ...updated, messages: [] });
  await service.updateTicket("agent-1", "ticket-1", { status: "RESOLVED", resolutionNote: "Your profile has been corrected." });
  assert.equal(writes.find((x) => x.type === "ticket").data.status, "RESOLVED");
  assert.equal(writes.find((x) => x.type === "audit").data.metadata.resolutionNote, "Your profile has been corrected.");
  assert.equal(writes.find((x) => x.type === "notification").data.userId, "customer-1");
  assert.equal(writes.find((x) => x.type === "notification").data.data.ticketId, "ticket-1");
});


test("support assignee directory returns only active support-capable memberships", async () => {
  let query;
  const expected = [{ role: "SUPPORT_AGENT", user: { id: "agent-1", email: "agent@example.test" } }];
  const prisma = {
    staffMembership: {
      findMany: async (args) => { query = args; return expected; },
    },
  };
  const service = new SupportService(prisma);
  const result = await service.listSupportAssignees();
  assert.deepEqual(query.where, {
    isActive: true,
    role: { in: ["SUPPORT_AGENT", "ADMIN", "SUPER_ADMIN"] },
  });
  assert.deepEqual(query.select, { role: true, user: { select: { id: true, email: true } } });
  assert.deepEqual(result, expected);
});
