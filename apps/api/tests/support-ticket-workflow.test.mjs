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
