import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Request } from 'express';
import { IsDate, IsDateString, IsOptional, IsString, MinLength } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { AuthUser } from '../auth/jwt.strategy';
import { WorkflowsService } from './workflows.service';

class CheckInDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @MinLength(1)
  memberId!: string;
}

class UpdateAttendanceDto {
  @Type(() => Date)
  @IsDate()
  checkedInAt!: Date;
}

class AttendanceQueryDto {
  @IsOptional()
  @IsDateString({ strict: true })
  date?: string;
}

type AuthRequest = Request & { user: AuthUser };

@Controller('attendance')
@UseGuards(AuthGuard('jwt'))
export class AttendanceController {
  constructor(private readonly workflows: WorkflowsService) {}

  @Get()
  list(@Req() req: AuthRequest, @Query() query: AttendanceQueryDto) {
    return this.workflows.attendance(req.user.gymId, query.date);
  }

  @Post('check-in')
  checkIn(@Req() req: AuthRequest, @Body() body: CheckInDto) {
    return this.workflows.checkIn(req.user.gymId, body.memberId);
  }

  @Patch(':id')
  update(@Req() req: AuthRequest, @Param('id') attendanceId: string, @Body() body: UpdateAttendanceDto) {
    return this.workflows.updateAttendance(req.user.gymId, attendanceId, body.checkedInAt);
  }

  @Delete(':id')
  void(@Req() req: AuthRequest, @Param('id') attendanceId: string) {
    return this.workflows.voidAttendance(req.user.gymId, attendanceId);
  }
}
