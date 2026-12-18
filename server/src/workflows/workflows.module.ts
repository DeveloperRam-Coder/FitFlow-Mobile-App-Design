import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { MembersController } from './members.controller';
import { MembershipsController } from './memberships.controller';
import { PaymentsController, RazorpayWebhookController } from './payments.controller';
import { PlansController } from './plans.controller';
import { WorkflowsService } from './workflows.service';
import { GymGuard } from '../auth/gym.guard';

@Module({
  controllers: [
    MembersController,
    MembershipsController,
    PlansController,
    PaymentsController,
    RazorpayWebhookController,
    DashboardController,
  ],
  providers: [WorkflowsService, GymGuard],
})
export class WorkflowsModule {}
