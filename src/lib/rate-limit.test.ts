import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  isValidIP,
  getClientIdentifier,
  checkRateLimit,
  getRateLimitStatus,
  resetRateLimit,
  clearAllRateLimits,
  getRateLimitMapSize,
  RATE_LIMIT_WINDOW,
  MAX_REQUESTS_PER_WINDOW,
} from './rate-limit';

// Variable to track current time for rate limit tests
let currentTime = Date.now();

// Mock Date.now for predictable rate limit testing
vi.stubGlobal('Date', {
  now: () => currentTime,
});

describe('isValidIP', () => {
  it('should accept valid IPv4 addresses', () => {
    expect(isValidIP('192.168.1.1')).toBe(true);
    expect(isValidIP('8.8.8.8')).toBe(true);
    expect(isValidIP('255.255.255.255')).toBe(true);
    expect(isValidIP('0.0.0.0')).toBe(true);
  });

  it('should reject invalid IPv4 addresses', () => {
    expect(isValidIP('256.1.1.1')).toBe(false);
    expect(isValidIP('1.1.1')).toBe(false);
    expect(isValidIP('abc.def.ghi.jkl')).toBe(false);
    expect(isValidIP('')).toBe(false);
    expect(isValidIP('1.1.1.256')).toBe(false);
  });

  it('should reject IP addresses with extra characters', () => {
    expect(isValidIP('192.168.1.1:8080')).toBe(false); // port not allowed
    expect(isValidIP(' 192.168.1.1')).toBe(false); // leading space
    expect(isValidIP('192.168.1.1 ')).toBe(false); // trailing space
  });
});

describe('getClientIdentifier', () => {
  it('should extract IP from x-forwarded-for header when valid', () => {
    const request = {
      headers: {
        get: (name: string) => {
          if (name === 'x-forwarded-for') return '192.168.1.100, 10.0.0.1';
          return null;
        },
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('192.168.1.100');
  });

  it('should extract IP from x-real-ip header when valid', () => {
    const request = {
      headers: {
        get: (name: string) => {
          if (name === 'x-real-ip') return '8.8.8.8';
          return null;
        },
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('8.8.8.8');
  });

  it('should extract IP from cf-connecting-ip header when valid', () => {
    const request = {
      headers: {
        get: (name: string) => {
          if (name === 'cf-connecting-ip') return '1.1.1.1';
          return null;
        },
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('1.1.1.1');
  });

  it('should prioritize headers in correct order: x-forwarded-for > x-real-ip > cf-connecting-ip', () => {
    const request = {
      headers: {
        get: (name: string) => {
          const headers: Record<string, string> = {
            'x-forwarded-for': '1.1.1.1',
            'x-real-ip': '2.2.2.2',
            'cf-connecting-ip': '3.3.3.3',
          };
          return headers[name] || null;
        },
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('1.1.1.1');
  });

  it('should fall back to x-real-ip when x-forwarded-for is invalid', () => {
    const request = {
      headers: {
        get: (name: string) => {
          const headers: Record<string, string> = {
            'x-forwarded-for': 'invalid-ip',
            'x-real-ip': '8.8.8.8',
          };
          return headers[name] || null;
        },
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('8.8.8.8');
  });

  it('should return "unknown" when no valid IP found', () => {
    const request = {
      headers: {
        get: () => null,
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('unknown');
  });

  it('should return "unknown" when all headers contain invalid IPs', () => {
    const request = {
      headers: {
        get: (name: string) => {
          const headers: Record<string, string> = {
            'x-forwarded-for': 'not-an-ip',
            'x-real-ip': 'also-not-an-ip',
            'cf-connecting-ip': 'totally-invalid',
          };
          return headers[name] || null;
        },
      },
    } as unknown as NextRequest;

    expect(getClientIdentifier(request)).toBe('unknown');
  });
});

describe('checkRateLimit', () => {
  beforeEach(() => {
    clearAllRateLimits();
    // Reset time before each test
    currentTime = Date.now();
  });

  it('should allow first request from a new identifier', () => {
    expect(checkRateLimit('192.168.1.1')).toBe(true);
  });

  it('should allow requests up to the limit', () => {
    const identifier = '192.168.1.1';
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i++) {
      expect(checkRateLimit(identifier)).toBe(true);
    }
  });

  it('should block requests exceeding the limit', () => {
    const identifier = '192.168.1.1';
    // Use up the limit
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i++) {
      checkRateLimit(identifier);
    }
    // Next request should be blocked
    expect(checkRateLimit(identifier)).toBe(false);
  });

  it('should reset rate limit after window expires', () => {
    const identifier = '192.168.1.1';
    // Use up the limit
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i++) {
      checkRateLimit(identifier);
    }
    expect(checkRateLimit(identifier)).toBe(false);

    // Advance time past the window
    currentTime += RATE_LIMIT_WINDOW + 1000;

    // Should be allowed again
    expect(checkRateLimit(identifier)).toBe(true);
  });

  it('should handle multiple identifiers independently', () => {
    const id1 = '192.168.1.1';
    const id2 = '192.168.1.2';

    // Use up limit for id1
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i++) {
      checkRateLimit(id1);
    }
    expect(checkRateLimit(id1)).toBe(false);

    // id2 should still be allowed
    expect(checkRateLimit(id2)).toBe(true);
  });

  it('should increment count correctly', () => {
    const identifier = '192.168.1.1';
    checkRateLimit(identifier);
    expect(getRateLimitStatus(identifier)?.count).toBe(1);

    checkRateLimit(identifier);
    expect(getRateLimitStatus(identifier)?.count).toBe(2);
  });

  it('should set correct reset time on first request', () => {
    const identifier = '192.168.1.1';
    const beforeTime = currentTime;
    checkRateLimit(identifier);
    const status = getRateLimitStatus(identifier);

    expect(status?.resetTime).toBe(beforeTime + RATE_LIMIT_WINDOW);
  });
});

describe('getRateLimitStatus', () => {
  beforeEach(() => {
    clearAllRateLimits();
  });

  it('should return undefined for non-existent identifier', () => {
    expect(getRateLimitStatus('non-existent')).toBeUndefined();
  });

  it('should return status for existing identifier', () => {
    checkRateLimit('192.168.1.1');
    const status = getRateLimitStatus('192.168.1.1');

    expect(status).toBeDefined();
    expect(status?.count).toBe(1);
    expect(status?.resetTime).toBeDefined();
  });
});

describe('resetRateLimit', () => {
  it('should remove the rate limit entry for an identifier', () => {
    const identifier = '192.168.1.1';
    checkRateLimit(identifier);
    expect(getRateLimitStatus(identifier)).toBeDefined();

    resetRateLimit(identifier);
    expect(getRateLimitStatus(identifier)).toBeUndefined();
  });

  it('should allow requests after reset', () => {
    const identifier = '192.168.1.1';
    // Use up the limit
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i++) {
      checkRateLimit(identifier);
    }
    expect(checkRateLimit(identifier)).toBe(false);

    // Reset and try again
    resetRateLimit(identifier);
    expect(checkRateLimit(identifier)).toBe(true);
  });
});

describe('clearAllRateLimits', () => {
  it('should remove all rate limit entries', () => {
    checkRateLimit('192.168.1.1');
    checkRateLimit('192.168.1.2');
    checkRateLimit('192.168.1.3');
    expect(getRateLimitMapSize()).toBe(3);

    clearAllRateLimits();
    expect(getRateLimitMapSize()).toBe(0);
  });
});

describe('getRateLimitMapSize', () => {
  beforeEach(() => {
    clearAllRateLimits();
  });

  it('should return 0 for empty map', () => {
    expect(getRateLimitMapSize()).toBe(0);
  });

  it('should return the correct number of entries', () => {
    checkRateLimit('192.168.1.1');
    expect(getRateLimitMapSize()).toBe(1);

    checkRateLimit('192.168.1.2');
    expect(getRateLimitMapSize()).toBe(2);

    // Same identifier should not increase count
    checkRateLimit('192.168.1.1');
    expect(getRateLimitMapSize()).toBe(2);
  });
});
