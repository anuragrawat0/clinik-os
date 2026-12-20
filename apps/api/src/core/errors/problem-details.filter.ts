import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import type { Request, Response } from 'express';
import type { AuditWriter } from '../audit';
import type { TenantRequest } from '../tenancy-context/request-transaction';
import { logger } from '../logging/logger';
import {
  errorClass,
  errorCode,
  errorConstraint,
  StorageFailure,
  storageFailureDetails,
} from '../logging/startup-failure';
import { InvalidFieldsException } from './http-validation';

export function setApiCachePolicy(path: string, response: Response): void {
  if (/^\/api\/v1(?:\/|$)/i.test(path) && !/^\/api\/v1\/health\/?$/i.test(path))
    response.setHeader('Cache-Control', 'no-store');
}

const pgPoolTimeoutMessages = new Set([
  'timeout exceeded when trying to connect',
  'Connection terminated due to connection timeout',
  'timeout expired',
]);

const registryPath = /^\/api\/v1\/orgs\/[^/]+\/(patients|insurance-policies)(?:\/|$)/i;
const clinicalPath = /^\/api\/v1\/orgs\/[^/]+\/(encounters|files|my-open-visits)(?:\/|$)/i;
const labStatusPath = /^\/api\/v1\/orgs\/[^/]+\/appointments\/[^/]+\/lab-status\/?$/i;
const videoTokenPath =
  /^\/api\/v1\/(?:orgs\/[^/]+|portal\/clinics\/[^/]+)\/video-sessions\/[^/]+\/token\/?$/i;
const safeRegistryPath =
  /^\/api\/v1\/orgs\/[\da-f-]{36}\/(?:patients(?:\/search|\/[\da-f-]{36}(?:\/(?:possible-duplicates|verify|mark-duplicate|deactivate|insurance-policies))?)?|insurance-policies\/[\da-f-]{36})\/?$/i;

interface ProblemDetails {
  type: 'about:blank';
  title: string;
  status: number;
  detail: string;
  instance: string;
  code: string;
  requestId?: string;
  matches?: unknown[];
  truncated?: boolean;
  conflicts?: unknown[];
  fieldErrors?: Readonly<Record<string, string>>;
}

@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly auditWriter?: () => AuditWriter) {}

  async catch(exception: unknown, host: ArgumentsHost): Promise<void> {
    await this.respond(exception, host);
  }

  private async respond(exception: unknown, host: ArgumentsHost, audit = true): Promise<void> {
    const http = host.switchToHttp();
    const request = http.getRequest<Request & TenantRequest & { id?: string }>();
    const response = http.getResponse<Response>();
    const requestPath = (request.originalUrl ?? request.path).split(/[?#]/)[0];
    const invitationPath = /^\/api\/v1\/auth\/invitations(?:\/|$)/i.test(requestPath);
    const registry = registryPath.exec(requestPath)?.[1];
    const clinical = clinicalPath.exec(requestPath)?.[1];
    const video =
      /^\/api\/v1\/(?:portal(?!\/invoices(?:\/|$))(?:\/|$)|orgs\/[^/]+\/(?:video-sessions|portal-invitations)(?:\/|$)|orgs\/[^/]+\/appointments\/[^/]+\/video-session\/?$)/i.test(
        requestPath,
      );
    const cause = exception instanceof HttpException ? (exception.cause ?? exception) : exception;
    const error = cause instanceof DrizzleQueryError ? (cause.cause ?? cause) : cause;
    const poolTimedOut = error instanceof Error && pgPoolTimeoutMessages.has(error.message);
    const status =
      invitationPath &&
      (exception instanceof URIError ||
        (exception instanceof HttpException && exception.cause instanceof URIError))
        ? HttpStatus.NOT_FOUND
        : exception instanceof HttpException
          ? exception.getStatus()
          : poolTimedOut
            ? HttpStatus.SERVICE_UNAVAILABLE
            : HttpStatus.INTERNAL_SERVER_ERROR;
    const exceptionBody = exception instanceof HttpException ? exception.getResponse() : undefined;
    const body =
      typeof exceptionBody === 'object' && exceptionBody !== null ? exceptionBody : undefined;
    const title = HttpStatus[status] ?? 'Error';
    const detail =
      status >= 500 ? 'An unexpected error occurred.' : 'The request could not be completed.';
    const codeCandidate = body && 'code' in body ? body.code : undefined;
    const code =
      typeof codeCandidate === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(codeCandidate)
        ? codeCandidate
        : status === HttpStatus.SERVICE_UNAVAILABLE
          ? 'SERVICE_UNAVAILABLE'
          : status === HttpStatus.NOT_FOUND
            ? 'NOT_FOUND'
            : 'REQUEST_FAILED';
    if (
      audit &&
      this.auditWriter &&
      request.method === 'POST' &&
      videoTokenPath.test(requestPath)
    ) {
      try {
        // The request transaction is finished. Use only the authenticated actor and resolved tenant.
        await this.auditWriter().record({
          action: status >= 500 ? 'video.join.failed' : 'video.join.denied',
          outcome: status >= 500 ? 'error' : 'denied',
          organizationId: request.tenant?.orgId,
          actorUserId: request.auth?.userId,
          resourceType: 'video_session',
          requestId: request.id,
          metadata: { status },
        });
      } catch (cause) {
        await this.respond(
          new HttpException({ code: 'SERVICE_UNAVAILABLE' }, 503, { cause }),
          host,
          false,
        );
        return;
      }
    }
    const problem: ProblemDetails = {
      type: 'about:blank',
      title,
      status,
      detail,
      // Invitation URLs carry a credential, including when a path parameter fails to decode.
      instance: invitationPath
        ? '/api/v1/auth/invitations'
        : video
          ? '/api/v1/telehealth'
          : /^\/api\/v1\/portal\/invoices(?:\/|$)/i.test(requestPath)
            ? '/api/v1/portal/invoices'
            : labStatusPath.test(requestPath)
              ? '/api/v1/orgs/:orgId/appointments/:id/lab-status'
              : clinical
                ? `/api/v1/orgs/:orgId/${clinical.toLowerCase()}`
                : registry && !safeRegistryPath.test(requestPath)
                  ? `/api/v1/orgs/:orgId/${registry.toLowerCase()}`
                  : requestPath,
      code,
      ...(request.id ? { requestId: request.id } : {}),
      ...(exception instanceof InvalidFieldsException && Object.keys(exception.fieldErrors).length
        ? { fieldErrors: exception.fieldErrors }
        : {}),
      ...(status === 409 &&
      code === 'SERIES_CONFLICT' &&
      body &&
      'conflicts' in body &&
      Array.isArray(body.conflicts)
        ? { conflicts: body.conflicts }
        : {}),
      ...(status === 409 &&
      code === 'POSSIBLE_DUPLICATE' &&
      body &&
      'matches' in body &&
      Array.isArray(body.matches)
        ? {
            matches: body.matches,
            ...('truncated' in body && typeof body.truncated === 'boolean'
              ? { truncated: body.truncated }
              : {}),
          }
        : {}),
    };

    if (error instanceof StorageFailure) {
      logger.error(storageFailureDetails(error), 'File storage request failed');
    } else if (status >= 500) {
      logger.error(
        {
          requestId: request.id,
          errorClass: errorClass(error),
          code: errorCode(error) ?? (poolTimedOut ? 'ETIMEDOUT' : undefined),
          constraint: errorConstraint(error),
        },
        'HTTP request failed',
      );
    }
    setApiCachePolicy(requestPath, response);
    response.status(status).type('application/problem+json').json(problem);
  }
}
