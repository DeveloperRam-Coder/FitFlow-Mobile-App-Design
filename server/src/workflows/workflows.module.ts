import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { MembersController } from './members.controller';
import { MembershipsController } from './memberships.controller';
import { PaymentsController, RazorpayWebhookController } from './payments.controller';
import { PlansController } from './plans.controller';
import { WorkflowsService } from './workflows.service';

@Module({
  controllers: [
    MembersController,
    MembershipsController,
    PlansController,
    PaymentsController,
    RazorpayWebhookController,
    DashboardController,
  ],
  providers: [WorkflowsService],
})
export class WorkflowsModule {}
