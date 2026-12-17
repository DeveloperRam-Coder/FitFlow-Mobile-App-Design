import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { DashboardController } from './dashboard.controller';
import { MembersController } from './members.controller';
import { MembershipsController } from './memberships.controller';
import { PaymentsController } from './payments.controller';
import { PlansController } from './plans.controller';
import { WorkflowsService } from './workflows.service';
import { RazorpayController } from '../integrations/razorpay.controller';
import { RazorpayService } from '../integrations/razorpay.service';
import { WhatsAppController } from '../integrations/whatsapp.controller';
import { WhatsAppService } from '../integrations/whatsapp.service';

@Module({
  controllers: [
    MembersController,
    MembershipsController,
    PlansController,
    PaymentsController,
    AttendanceController,
    DashboardController,
    RazorpayController,
    WhatsAppController,
  ],
  providers: [WorkflowsService, RazorpayService, WhatsAppService],
})
export class WorkflowsModule {}
