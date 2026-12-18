import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    let status: number;
    let message: string;

    switch (exception.code) {
      case 'P2025':
      case 'P2001':
      case 'P2015':
      case 'P2018':
        status = HttpStatus.NOT_FOUND;
        message = 'The requested record was not found';
        break;
      case 'P2002':
        status = HttpStatus.CONFLICT;
        message = 'A record with these details already exists';
        break;
      case 'P2003':
        status = HttpStatus.BAD_REQUEST;
        message = 'A related record does not exist';
        break;
      case 'P2014':
        status = HttpStatus.CONFLICT;
        message = 'The change conflicts with a required relationship';
        break;
      case 'P2000':
      case 'P2006':
      case 'P2023':
        status = HttpStatus.BAD_REQUEST;
        message = 'The submitted data is invalid';
        break;
      case 'P2021':
      case 'P2022':
        status = HttpStatus.SERVICE_UNAVAILABLE;
        message = 'Database setup is incomplete. Update the database schema and restart the server.';
        this.logger.error(`Prisma ${exception.code}: database schema is incomplete`);
        break;
      default:
        status = HttpStatus.INTERNAL_SERVER_ERROR;
        message = 'A database error occurred';
        this.logger.error(`Unhandled Prisma error ${exception.code}`);
    }

    response.status(status).json({ statusCode: status, message });
  }
}
