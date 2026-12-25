import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { ContextRequest } from './request-context.middleware';

/**
 * Formats HTTP errors consistently while keeping standard NestJS message/statusCode fields
 * compatible with existing clients and tests, plus RFC 7807 Problem Details fields (SRS Section 10).
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<ContextRequest>();

    const status = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    const raw = exception instanceof HttpException ? exception.getResponse() : 'Internal server error';
    const message = typeof raw === 'string'
      ? raw
      : (raw as { message?: string | string[] }).message ?? 'Internal server error';
    const error = typeof raw === 'object' && raw !== null && 'error' in raw
      ? String((raw as { error?: string }).error)
      : HttpStatus[status] ?? 'Error';

    res.status(status).json({
      statusCode: status,
      error,
      message,
      title: error,
      status,
      detail: Array.isArray(message) ? message.join('; ') : message,
      instance: req.originalUrl,
      requestId: req.requestId ?? null,
    });
  }
}
