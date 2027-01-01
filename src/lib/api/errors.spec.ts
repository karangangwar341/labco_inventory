import { describe, it, expect } from 'vitest';
import { ApiError } from './errors';

describe('ApiError', () => {
  it('joins array validation messages and populates validationErrors', () => {
    const err = new ApiError(400, 'Bad Request', {
      message: ['username is required', 'password is too short'],
    });
    expect(err.message).toBe('username is required; password is too short');
    expect(err.validationErrors).toEqual([
      'username is required',
      'password is too short',
    ]);
    expect(err.code).toBe('VALIDATION_ERROR');
  });

  it('uses string data.message when provided', () => {
    const err = new ApiError(400, 'Fallback', { message: 'Specific error' });
    expect(err.message).toBe('Specific error');
  });

  it('detects session replacement via message or error code on 401', () => {
    const byMsg = new ApiError(401, 'Session replaced by another login');
    expect(byMsg.isSessionReplaced).toBe(true);
    expect(byMsg.isUnauthorized).toBe(true);
    expect(byMsg.code).toBe('SESSION_REPLACED');

    const byTerminated = new ApiError(401, 'Active session terminated');
    expect(byTerminated.isSessionReplaced).toBe(true);
    expect(byTerminated.code).toBe('SESSION_REPLACED');

    const byCode = new ApiError(401, 'Unauthorized', { error: 'SESSION_REPLACED' });
    expect(byCode.isSessionReplaced).toBe(true);
    expect(byCode.code).toBe('SESSION_REPLACED');
  });

  it('does not mark plain 401 or 403 as session replaced', () => {
    const unauth = new ApiError(401, 'Invalid credentials');
    expect(unauth.isSessionReplaced).toBe(false);
    expect(unauth.isUnauthorized).toBe(true);
    expect(unauth.code).toBe('UNAUTHORIZED');

    const forbidden = new ApiError(403, 'Forbidden');
    expect(forbidden.isForbidden).toBe(true);
    expect(forbidden.code).toBe('FORBIDDEN');
  });

  it('detects account lockout (423) and sets 900s baseline retryAfterSeconds', () => {
    const err = new ApiError(423, 'Account locked');
    expect(err.isLocked).toBe(true);
    expect(err.code).toBe('ACCOUNT_LOCKED');
    expect(err.details.retryAfterSeconds).toBe(900);
  });

  it('detects conflicts (409) and parses insufficient stock from message', () => {
    const conflict = new ApiError(409, 'Duplicate entry');
    expect(conflict.isConflict).toBe(true);
    expect(conflict.code).toBe('CONFLICT');

    const stockErr = new ApiError(
      400,
      'Insufficient available stock. Requested: 10, Available: 4',
      { code: 'INSUFFICIENT_AVAILABLE_STOCK' },
    );
    expect(stockErr.isInsufficientStock).toBe(true);
    expect(stockErr.code).toBe('INSUFFICIENT_AVAILABLE_STOCK');
    expect(stockErr.details.insufficientStock).toEqual({
      requested: 10,
      available: 4,
    });
  });

  it('detects rate limiting (429) and service unavailable (503)', () => {
    const rateLimited = new ApiError(429, 'Too many requests');
    expect(rateLimited.isRateLimited).toBe(true);
    expect(rateLimited.code).toBe('RATE_LIMITED');

    const unavailable = new ApiError(503, 'Database unreachable', {
      error: 'SERVICE_UNAVAILABLE',
    });
    expect(unavailable.isServiceUnavailable).toBe(true);
    expect(unavailable.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('marks status 0 as NETWORK_ERROR and 422 as VALIDATION_ERROR', () => {
    const netErr = new ApiError(0, 'Network error');
    expect(netErr.code).toBe('NETWORK_ERROR');

    const fieldErr = new ApiError(422, 'Validation failed');
    expect(fieldErr.code).toBe('VALIDATION_ERROR');
  });
});
