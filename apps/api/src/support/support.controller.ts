import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { CurrentUser, AuthenticatedUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { StaffAccessGuard, RequireStaffRole } from "../marketplace/staff-access.guard";
import { SupportService } from "./support.service";
import { AssignSupportTicketDto, CreateSupportTicketDto, ReplySupportTicketDto, SupportTicketFiltersDto, UpdateSupportTicketDto } from "./dto/support.dto";

@Controller()
@UseGuards(JwtAuthGuard)
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post("support/tickets") create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSupportTicketDto) { return this.support.createTicket(user.id, dto); }
  @Get("support/tickets") mine(@CurrentUser() user: AuthenticatedUser) { return this.support.listCustomerTickets(user.id); }
  @Get("support/tickets/:ticketId") detail(@CurrentUser() user: AuthenticatedUser, @Param("ticketId", new ParseUUIDPipe()) id: string) { return this.support.getCustomerTicket(user.id, id); }
  @Post("support/tickets/:ticketId/messages") reply(@CurrentUser() user: AuthenticatedUser, @Param("ticketId", new ParseUUIDPipe()) id: string, @Body() dto: ReplySupportTicketDto) { return this.support.replyAsCustomer(user.id, id, dto); }

  @Get("admin/support/assignees") @UseGuards(StaffAccessGuard) @RequireStaffRole("SUPPORT_AGENT")
  supportAssignees() { return this.support.listSupportAssignees(); }

  @Get("admin/support/tickets") @UseGuards(StaffAccessGuard) @RequireStaffRole("SUPPORT_AGENT")
  staffList(@CurrentUser() user: AuthenticatedUser, @Query() filters: SupportTicketFiltersDto) {
    return this.support.listStaffTickets({ ...(filters.status ? { status: filters.status } : {}), ...(filters.priority ? { priority: filters.priority } : {}), assignedToMe: filters.assignedToMe === "true" }, user.id);
  }
  @Get("admin/support/tickets/:ticketId") @UseGuards(StaffAccessGuard) @RequireStaffRole("SUPPORT_AGENT")
  staffDetail(@Param("ticketId", new ParseUUIDPipe()) id: string) { return this.support.getStaffTicket(id); }
  @Post("admin/support/tickets/:ticketId/messages") @UseGuards(StaffAccessGuard) @RequireStaffRole("SUPPORT_AGENT")
  staffReply(@CurrentUser() user: AuthenticatedUser, @Param("ticketId", new ParseUUIDPipe()) id: string, @Body() dto: ReplySupportTicketDto) { return this.support.replyAsStaff(user.id, id, dto); }
  @Patch("admin/support/tickets/:ticketId") @UseGuards(StaffAccessGuard) @RequireStaffRole("SUPPORT_AGENT")
  update(@CurrentUser() user: AuthenticatedUser, @Param("ticketId", new ParseUUIDPipe()) id: string, @Body() dto: UpdateSupportTicketDto) { return this.support.updateTicket(user.id, id, dto); }
  @Patch("admin/support/tickets/:ticketId/assignment") @UseGuards(StaffAccessGuard) @RequireStaffRole("SUPPORT_AGENT")
  assign(@CurrentUser() user: AuthenticatedUser, @Param("ticketId", new ParseUUIDPipe()) id: string, @Body() dto: AssignSupportTicketDto) { return this.support.assignTicket(user.id, id, dto.assigneeId ?? null); }
}
