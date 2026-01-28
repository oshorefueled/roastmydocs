// URL and IP validation utilities for SSRF protection

/**
 * Checks if an IP address is private/internal.
 * Blocks: localhost, AWS metadata, private IP ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16),
 * loopback (127.0.0.0/8), special use (0.0.0.0/8), and link-local (169.254.0.0/16).
 */
export function isPrivateIP(hostname: string): boolean {
  // Remove port if present
  const hostWithoutPort = hostname.split(':')[0];

  // Check for localhost variants
  if (hostWithoutPort === 'localhost' || hostWithoutPort === '127.0.0.1' || hostWithoutPort === '::1') {
    return true;
  }

  // Check for AWS metadata endpoint
  if (hostWithoutPort === '169.254.169.254') {
    return true;
  }

  // IPv4 regex for private ranges
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = hostWithoutPort.match(ipv4Regex);
  if (match) {
    const [, a, b, c, d] = match.map(Number);

    // 10.0.0.0/8
    if (a === 10) return true;
    // 172.16.0.0/12
    if (a === 172 && b >= 16 && b <= 31) return true;
    // 192.168.0.0/16
    if (a === 192 && b === 168) return true;
    // 127.0.0.0/8 (loopback)
    if (a === 127) return true;
    // 0.0.0.0/8 (special use)
    if (a === 0) return true;
    // 169.254.0.0/16 (link-local)
    if (a === 169 && b === 254) return true;
  }

  return false;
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
 * Validates a URL for security and format.
 * Returns an object with valid flag and optional error message.
 * - Only allows http and https protocols
 * - Blocks private/internal IP addresses (SSRF protection)
 * - Requires valid hostname with dots (rejects internal hostnames)
 */
export function isValidUrl(url: string): { valid: boolean; error?: string } {
  try {
    const parsed = new URL(url);

    // Only allow http and https protocols
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, error: 'Only HTTP and HTTPS URLs are allowed' };
    }

    // SSRF protection: Block private/internal IP addresses
    if (isPrivateIP(parsed.hostname)) {
      return { valid: false, error: 'Access to internal or private IP addresses is not allowed' };
    }

    // Block hostname without dots (likely internal) unless it's localhost (already blocked above)
    if (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost') {
      return { valid: false, error: 'Invalid hostname' };
    }

    return { valid: true };
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }
}
