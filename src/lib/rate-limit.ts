import { NextRequest } from 'next/server';

// Rate limiting configuration
export const RATE_LIMIT_WINDOW = 60000; // 1 minute in milliseconds
export const MAX_REQUESTS_PER_WINDOW = 10;

// Rate limit store entry
interface RateLimitEntry {
  count: number;
  resetTime: number;
}

// Simple in-memory rate limiting store
// Note: This resets on server restart, which is acceptable for simple in-memory rate limiting
const rateLimitMap = new Map<string, RateLimitEntry>();

// Cleanup expired rate limit entries periodically (every 5 minutes)
let cleanupInitialized = false;

function initializeCleanup() {
  if (cleanupInitialized) return;
  cleanupInitialized = true;

  setInterval(() => {
    const now = Date.now();
    for (const [key, value] of rateLimitMap.entries()) {
      if (now > value.resetTime) {
        rateLimitMap.delete(key);
      }
    }
  }, 300000); // 5 minutes
}

/**
 * Basic IPv4 validation to prevent obvious spoofing attempts.
 * Returns true if the string is a valid IPv4 address.
 */
export function isValidIP(ip: string): boolean {
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = ip.match(ipv4Regex);
  if (match) {
    const [, a, b, c, d] = match.map(Number);
    return a <= 255 && b <= 255 && c <= 255 && d <= 255;
  }
  return false;
}

/**
 * Extracts a client identifier from the request for rate limiting.
 * Tries various headers (x-forwarded-for, x-real-ip, cf-connecting-ip)
 * and validates the IP format to prevent spoofing.
 *
 * @param request - The Next.js request object
 * @returns A client identifier (IP address or 'unknown' fallback)
 */
export function getClientIdentifier(request: NextRequest): string {
  // Try to get real IP from various headers (useful for proxied requests)
  // Only trust headers from our infrastructure - validate format to prevent spoofing
  const forwardedFor = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');
  const cfConnectingIp = request.headers.get('cf-connecting-ip');

  // Validate x-forwarded-for to prevent IP spoofing
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0].trim();
    if (isValidIP(firstIp)) {
      return firstIp;
    }
  }

  if (realIp && isValidIP(realIp)) {
    return realIp;
  }

  if (cfConnectingIp && isValidIP(cfConnectingIp)) {
    return cfConnectingIp;
  }

  // Fallback to a default if we can't determine a valid IP
  // All "unknown" users will share one rate limit bucket
  return 'unknown';
}

/**
 * Checks if a client identifier has exceeded the rate limit.
 * Creates a new rate limit window if none exists or the previous one has expired.
 *
 * @param identifier - The client identifier (usually an IP address)
 * @returns true if the request is allowed, false if rate limit exceeded
 */
export function checkRateLimit(identifier: string): boolean {
  // Initialize cleanup on first call
  initializeCleanup();

  const now = Date.now();
  const record = rateLimitMap.get(identifier);

  if (!record || now > record.resetTime) {
    // Create new rate limit window
    rateLimitMap.set(identifier, {
      count: 1,
      resetTime: now + RATE_LIMIT_WINDOW,
    });
    return true;
  }

  if (record.count >= MAX_REQUESTS_PER_WINDOW) {
    return false;
  }

  record.count++;
  return true;
}

/**
 * Gets the current rate limit status for a client identifier.
 * Useful for displaying rate limit information to users.
 *
 * @param identifier - The client identifier
 * @returns The rate limit record or undefined if no limit exists
 */
export function getRateLimitStatus(identifier: string): RateLimitEntry | undefined {
  return rateLimitMap.get(identifier);
}

/**
 * Resets the rate limit for a client identifier.
 * Primarily used for testing purposes.
 *
 * @param identifier - The client identifier to reset
 */
export function resetRateLimit(identifier: string): void {
  rateLimitMap.delete(identifier);
}

/**
 * Clears all rate limit entries.
 * Primarily used for testing purposes.
 */
export function clearAllRateLimits(): void {
  rateLimitMap.clear();
}

/**
 * Gets the current number of entries in the rate limit map.
 * Useful for monitoring memory usage.
 */
export function getRateLimitMapSize(): number {
  return rateLimitMap.size;
}
