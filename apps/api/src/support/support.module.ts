import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { SupportController } from "./support.controller";
import { SupportService } from "./support.service";
import { StaffAccessGuard } from "../marketplace/staff-access.guard";

@Module({ imports: [DatabaseModule], controllers: [SupportController], providers: [SupportService, StaffAccessGuard] })
export class SupportModule {}
