import { describe, it, expect } from 'vitest';
import { isPrivateIP, isValidIP, isValidUrl } from './utils';

describe('isPrivateIP', () => {
  describe('localhost variants', () => {
    it('should block localhost', () => {
      expect(isPrivateIP('localhost')).toBe(true);
    });

    it('should block 127.0.0.1', () => {
      expect(isPrivateIP('127.0.0.1')).toBe(true);
    });

    // Note: Our isPrivateIP only handles IPv4, not IPv6
    // IPv6 ::1 would not be caught by our regex
    it('should not block ::1 (IPv6 not supported)', () => {
      expect(isPrivateIP('::1')).toBe(false);
    });
  });

  describe('AWS metadata endpoint', () => {
    it('should block AWS metadata endpoint 169.254.169.254', () => {
      expect(isPrivateIP('169.254.169.254')).toBe(true);
    });
  });

  describe('private IP ranges', () => {
    it('should block 10.0.0.0/8 range', () => {
      expect(isPrivateIP('10.0.0.1')).toBe(true);
      expect(isPrivateIP('10.255.255.255')).toBe(true);
    });

    it('should block 172.16.0.0/12 range', () => {
      expect(isPrivateIP('172.16.0.1')).toBe(true);
      expect(isPrivateIP('172.31.255.255')).toBe(true);
    });

    it('should not block 172.15.x.x or 172.32.x.x (outside private range)', () => {
      expect(isPrivateIP('172.15.0.1')).toBe(false);
      expect(isPrivateIP('172.32.0.1')).toBe(false);
    });

    it('should block 192.168.0.0/16 range', () => {
      expect(isPrivateIP('192.168.0.1')).toBe(true);
      expect(isPrivateIP('192.168.255.255')).toBe(true);
    });

    it('should not block 192.167.x.x or 192.169.x.x (outside private range)', () => {
      expect(isPrivateIP('192.167.0.1')).toBe(false);
      expect(isPrivateIP('192.169.0.1')).toBe(false);
    });
  });

  describe('loopback range (127.0.0.0/8)', () => {
    it('should block entire 127.0.0.0/8 range', () => {
      expect(isPrivateIP('127.0.0.1')).toBe(true);
      expect(isPrivateIP('127.0.0.2')).toBe(true);
      expect(isPrivateIP('127.255.255.255')).toBe(true);
    });
  });

  describe('special use and link-local ranges', () => {
    it('should block 0.0.0.0/8 (special use)', () => {
      expect(isPrivateIP('0.0.0.0')).toBe(true);
      expect(isPrivateIP('0.255.255.255')).toBe(true);
    });

    it('should block 169.254.0.0/16 (link-local)', () => {
      expect(isPrivateIP('169.254.0.1')).toBe(true);
      expect(isPrivateIP('169.254.255.255')).toBe(true);
    });
  });

  describe('public IP addresses', () => {
    it('should allow public IP addresses', () => {
      expect(isPrivateIP('8.8.8.8')).toBe(false); // Google DNS
      expect(isPrivateIP('1.1.1.1')).toBe(false); // Cloudflare DNS
      expect(isPrivateIP('93.184.216.34')).toBe(false); // example.com
      expect(isPrivateIP('172.15.0.1')).toBe(false);
      expect(isPrivateIP('192.167.0.1')).toBe(false);
    });
  });

  describe('hostname with port', () => {
    it('should handle hostnames with ports', () => {
      expect(isPrivateIP('localhost:8080')).toBe(true);
      expect(isPrivateIP('127.0.0.1:3000')).toBe(true);
      expect(isPrivateIP('192.168.1.1:8080')).toBe(true);
      expect(isPrivateIP('8.8.8.8:53')).toBe(false);
    });
  });

  describe('non-IP hostnames', () => {
    it('should return false for domain names', () => {
      expect(isPrivateIP('example.com')).toBe(false);
      expect(isPrivateIP('google.com')).toBe(false);
      expect(isPrivateIP('docs.example.com')).toBe(false);
    });
  });
});

describe('isValidIP', () => {
  describe('valid IPv4 addresses', () => {
    it('should accept valid IPv4 addresses', () => {
      expect(isValidIP('8.8.8.8')).toBe(true);
      expect(isValidIP('1.1.1.1')).toBe(true);
      expect(isValidIP('255.255.255.255')).toBe(true);
      expect(isValidIP('0.0.0.0')).toBe(true);
      expect(isValidIP('192.168.1.1')).toBe(true);
    });
  });

  describe('invalid IPv4 addresses', () => {
    it('should reject invalid IPv4 addresses', () => {
      expect(isValidIP('256.1.1.1')).toBe(false); // octet > 255
      expect(isValidIP('1.1.1')).toBe(false); // too few octets
      expect(isValidIP('1.1.1.1.1')).toBe(false); // too many octets
      expect(isValidIP('abc.def.ghi.jkl')).toBe(false); // not numbers
      expect(isValidIP('')).toBe(false); // empty string
      expect(isValidIP('1.1.1.1.1.1')).toBe(false); // too many octets
      expect(isValidIP('-1.1.1.1')).toBe(false); // negative number
      expect(isValidIP('1.1.1.256')).toBe(false); // octet > 255
    });
  });
});

describe('isValidUrl', () => {
  describe('valid URLs', () => {
    it('should accept valid HTTPS URLs', () => {
      expect(isValidUrl('https://example.com').valid).toBe(true);
      expect(isValidUrl('https://docs.example.com/docs').valid).toBe(true);
      expect(isValidUrl('https://example.com:8080/path').valid).toBe(true);
    });

    it('should accept valid HTTP URLs', () => {
      expect(isValidUrl('http://example.com').valid).toBe(true);
      expect(isValidUrl('http://docs.example.com/docs').valid).toBe(true);
    });

    it('should accept URLs with query parameters and fragments', () => {
      expect(isValidUrl('https://example.com/path?query=value').valid).toBe(true);
      expect(isValidUrl('https://example.com/path#fragment').valid).toBe(true);
    });
  });

  describe('SSRF protection - private IPs', () => {
    it('should block localhost URLs', () => {
      const result = isValidUrl('http://localhost:3000');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Access to internal or private IP addresses is not allowed');
    });

    it('should block 127.0.0.1', () => {
      const result = isValidUrl('http://127.0.0.1:3000');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Access to internal or private IP addresses is not allowed');
    });

    it('should block 10.0.0.0/8 range', () => {
      const result = isValidUrl('http://10.0.0.1/admin');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Access to internal or private IP addresses is not allowed');
    });

    it('should block 172.16.0.0/12 range', () => {
      const result = isValidUrl('http://172.16.0.1/internal');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Access to internal or private IP addresses is not allowed');
    });

    it('should block 192.168.0.0/16 range', () => {
      const result = isValidUrl('http://192.168.1.1/config');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Access to internal or private IP addresses is not allowed');
    });

    it('should block AWS metadata endpoint', () => {
      const result = isValidUrl('http://169.254.169.254/latest/meta-data/');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Access to internal or private IP addresses is not allowed');
    });
  });

  describe('protocol validation', () => {
    it('should reject non-HTTP protocols', () => {
      let result = isValidUrl('ftp://example.com');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Only HTTP and HTTPS URLs are allowed');

      result = isValidUrl('file:///etc/passwd');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Only HTTP and HTTPS URLs are allowed');

      result = isValidUrl('javascript:alert(1)');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Only HTTP and HTTPS URLs are allowed');

      result = isValidUrl('data:text/html,<script>alert(1)</script>');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Only HTTP and HTTPS URLs are allowed');
    });
  });

  describe('hostname validation', () => {
    it('should reject hostnames without dots (likely internal)', () => {
      const result = isValidUrl('http://internal-server');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid hostname');
    });

    it('should reject empty hostnames', () => {
      const result = isValidUrl('http://');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid URL format');
    });
  });

  describe('invalid URL formats', () => {
    it('should reject malformed URLs', () => {
      let result = isValidUrl('not-a-url');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid URL format');

      result = isValidUrl('ht!tp://example.com');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid URL format');

      result = isValidUrl('');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('Invalid URL format');
    });
  });
});
