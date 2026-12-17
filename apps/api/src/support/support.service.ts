import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service";
import { CreateSupportTicketDto, ReplySupportTicketDto, UpdateSupportTicketDto } from "./dto/support.dto";

const ticketInclude = { customer: { select: { id: true, email: true } }, assignee: { select: { id: true, email: true } }, messages: { where: { staffOnly: false }, orderBy: { createdAt: "asc" as const }, include: { sender: { select: { id: true, email: true } } } } };

@Injectable()
export class SupportService {
  constructor(private readonly prisma: PrismaService) {}

  async createTicket(customerId: string, input: CreateSupportTicketDto) {
    return this.prisma.$transaction(async (tx) => {
      const ticket = await tx.supportTicket.create({ data: { customerId, subject: input.subject.trim(), category: input.category }, select: { id: true } });
      await tx.supportTicketMessage.create({ data: { ticketId: ticket.id, senderId: customerId, body: input.message.trim() } });
      return tx.supportTicket.findUniqueOrThrow({ where: { id: ticket.id }, include: ticketInclude });
    });
  }

  listCustomerTickets(customerId: string) {
    return this.prisma.supportTicket.findMany({ where: { customerId }, orderBy: { updatedAt: "desc" }, take: 100, include: { assignee: { select: { id: true, email: true } }, _count: { select: { messages: true } } } });
  }

  async getCustomerTicket(customerId: string, ticketId: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, include: ticketInclude });
    if (!ticket) throw new NotFoundException("Support ticket not found.");
    if (ticket.customerId !== customerId) throw new ForbiddenException("You cannot access this support ticket.");
    return ticket;
  }

  async replyAsCustomer(customerId: string, ticketId: string, input: ReplySupportTicketDto) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, customerId: true, status: true, assigneeId: true } });
    if (!ticket) throw new NotFoundException("Support ticket not found.");
    if (ticket.customerId !== customerId) throw new ForbiddenException("You cannot reply to this support ticket.");
    if (ticket.status === "CLOSED" || ticket.status === "RESOLVED") throw new BadRequestException("This ticket is resolved. Reopen it by creating a new support request.");
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicketMessage.create({ data: { ticketId, senderId: customerId, body: input.body.trim() } });
      await tx.supportTicket.update({ where: { id: ticketId }, data: { status: "OPEN" } });
      if (ticket.assigneeId) await tx.appNotification.create({ data: { userId: ticket.assigneeId, title: "Customer replied to a support ticket", body: input.body.trim().slice(0, 450), data: { type: "SUPPORT_TICKET_REPLY", ticketId } } });
    });
    return this.getCustomerTicket(customerId, ticketId);
  }

  listSupportAssignees() {
    return this.prisma.staffMembership.findMany({
      where: { isActive: true, role: { in: ["SUPPORT_AGENT", "ADMIN", "SUPER_ADMIN"] } },
      orderBy: [{ role: "desc" }, { createdAt: "asc" }],
      select: { role: true, user: { select: { id: true, email: true } } },
    });
  }

  listStaffTickets(filters: { status?: string; priority?: string; assignedToMe?: boolean }, staffId: string) {
    return this.prisma.supportTicket.findMany({ where: { ...(filters.status ? { status: filters.status as never } : {}), ...(filters.priority ? { priority: filters.priority as never } : {}), ...(filters.assignedToMe ? { assigneeId: staffId } : {}) }, orderBy: [{ priority: "desc" }, { updatedAt: "desc" }], take: 200, include: { ...ticketInclude, messages: { orderBy: { createdAt: "asc" }, include: { sender: { select: { id: true, email: true } } } }, _count: { select: { messages: true } } } });
  }

  async getStaffTicket(ticketId: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, include: { ...ticketInclude, messages: { orderBy: { createdAt: "asc" }, include: { sender: { select: { id: true, email: true } } } } } });
    if (!ticket) throw new NotFoundException("Support ticket not found.");
    return ticket;
  }

  async replyAsStaff(staffId: string, ticketId: string, input: ReplySupportTicketDto) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, customerId: true, status: true } });
    if (!ticket) throw new NotFoundException("Support ticket not found.");
    if (ticket.status === "CLOSED") throw new BadRequestException("Closed tickets cannot receive replies.");
    const internal = input.staffOnly === true;
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicketMessage.create({ data: { ticketId, senderId: staffId, body: input.body.trim(), staffOnly: internal } });
      await tx.supportTicket.update({ where: { id: ticketId }, data: { status: internal ? "IN_PROGRESS" : "WAITING_ON_CUSTOMER" } });
      if (!internal) {
        await tx.appNotification.create({ data: { userId: ticket.customerId, title: "AnySkill support replied", body: input.body.trim().slice(0, 450), data: { type: "SUPPORT_TICKET_REPLY", ticketId } } });
      }
      await tx.staffAuditLog.create({ data: { actorId: staffId, targetUserId: ticket.customerId, action: internal ? "SUPPORT_INTERNAL_NOTE_ADDED" : "SUPPORT_TICKET_REPLIED", metadata: { ticketId } } });
    });
    return this.getStaffTicket(ticketId);
  }

  async updateTicket(staffId: string, ticketId: string, input: UpdateSupportTicketDto) {
    if (input.status === undefined && input.priority === undefined) throw new BadRequestException("Choose a ticket status or priority change.");
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, customerId: true, status: true, priority: true, assigneeId: true } });
    if (!ticket) throw new NotFoundException("Support ticket not found.");
    const resolved = input.status === "RESOLVED" || input.status === "CLOSED";
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.supportTicket.update({ where: { id: ticketId }, data: { ...(input.status ? { status: input.status as never } : {}), ...(input.priority ? { priority: input.priority as never } : {}), ...(input.status === "RESOLVED" ? { resolvedAt: new Date() } : {}), ...(input.status === "CLOSED" ? { closedAt: new Date() } : {}) } });
      await tx.staffAuditLog.create({ data: { actorId: staffId, targetUserId: ticket.customerId, action: "SUPPORT_TICKET_UPDATED", metadata: { ticketId, before: { status: ticket.status, priority: ticket.priority }, after: { status: result.status, priority: result.priority }, resolutionNote: input.resolutionNote?.trim() || null } } });
      if (resolved) await tx.appNotification.create({ data: { userId: ticket.customerId, title: "Your support ticket was resolved", body: input.resolutionNote?.trim().slice(0, 450) || "Your AnySkill support request has been marked resolved.", data: { type: "SUPPORT_TICKET_RESOLVED", ticketId } } });
      return result;
    });
    return this.getStaffTicket(updated.id);
  }

  async assignTicket(staffId: string, ticketId: string, assigneeId: string | null) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId }, select: { id: true, customerId: true, assigneeId: true } });
    if (!ticket) throw new NotFoundException("Support ticket not found.");
    if (assigneeId) {
      const member = await this.prisma.staffMembership.findUnique({ where: { userId: assigneeId }, select: { role: true, isActive: true } });
      if (!member?.isActive || !["SUPPORT_AGENT", "ADMIN", "SUPER_ADMIN"].includes(member.role)) throw new BadRequestException("Assign tickets only to active Support Agents or Administrators.");
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.supportTicket.update({ where: { id: ticketId }, data: { assigneeId } });
      await tx.staffAuditLog.create({ data: { actorId: staffId, targetUserId: ticket.customerId, action: "SUPPORT_TICKET_ASSIGNED", metadata: { ticketId, previousAssigneeId: ticket.assigneeId, assigneeId } } });
    });
    return this.getStaffTicket(ticketId);
  }
}
