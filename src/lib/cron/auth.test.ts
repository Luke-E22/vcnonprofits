import { describe, expect, it } from 'vitest';
import { cronUnauthorized, isCronAuthorized } from './auth';

function requestWith(authorization?: string) {
  return new Request('http://localhost/api/cron/test', {
    headers: authorization ? { authorization } : {},
  });
}

describe('isCronAuthorized', () => {
  it('accepts the bearer secret', () => {
    expect(isCronAuthorized(requestWith('Bearer s3cret'), 's3cret')).toBe(true);
  });

  it('rejects a wrong or missing header', () => {
    expect(isCronAuthorized(requestWith('Bearer other'), 's3cret')).toBe(false);
    expect(isCronAuthorized(requestWith(), 's3cret')).toBe(false);
  });

  it('rejects everything when no secret is configured', () => {
    expect(isCronAuthorized(requestWith('Bearer '), undefined)).toBe(false);
    expect(isCronAuthorized(requestWith('Bearer '), '')).toBe(false);
  });

  it('returns a 401 response', async () => {
    const res = cronUnauthorized();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });
});
