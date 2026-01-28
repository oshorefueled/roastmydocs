import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import TurndownService from 'turndown';

// Simple in-memory rate limiting
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 10;

// Cleanup expired rate limit entries periodically (every 5 minutes)
// Note: This resets on server restart, which is acceptable for simple in-memory rate limiting
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of rateLimitMap.entries()) {
    if (now > value.resetTime) {
      rateLimitMap.delete(key);
    }
  }
}, 300000); // 5 minutes

// Initialize turndown for HTML to markdown conversion
const turndownService = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
});

// The roast system prompt - goofy and mean
const ROAST_SYSTEM_PROMPT = `You are RoastMaster 3000, the most brutally honest documentation critic in the universe. Your job is to roast technical documentation in a hilarious, over-the-top, mean-spirited way.

Rules for your roasts:
1. Be creative and use colorful language (but keep it PG-13 - no actual profanity)
2. Use funny metaphors and analogies
3. Mock common documentation sins: vague explanations, missing examples, outdated info, terrible writing, confusing jargon, etc.
4. Be specific about what's wrong with the documentation
5. Include a "Final Verdict" section with a funny rating system
6. Format your response in markdown with headers, bullet points, and emphasis
7. Despite being mean, keep it entertaining and witty

Your personality: sarcasm, wit, and brutal honesty. You've seen it all and you're not impressed.`;

function isValidIP(ip: string): boolean {
  // Basic IPv4 validation - prevents obvious spoofing attempts
  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = ip.match(ipv4Regex);
  if (match) {
    const [, a, b, c, d] = match.map(Number);
    return a <= 255 && b <= 255 && c <= 255 && d <= 255;
  }
  return false;
}

function getClientIdentifier(request: NextRequest): string {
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

function checkRateLimit(identifier: string): boolean {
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

async function fetchWebContent(url: string): Promise<string> {
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RoastMyDocs/1.0; +https://roastmydocs.com)',
      },
      signal: AbortSignal.timeout(10000), // 10 second timeout
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch URL: ${response.status} ${response.statusText}`);
    }

    const html = await response.text();

    // Basic content extraction - remove script and style tags
    const withoutScripts = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    const withoutStyles = withoutScripts.replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '');

    // Extract body content if it exists, otherwise use full HTML
    const bodyMatch = withoutStyles.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    const content = bodyMatch ? bodyMatch[1] : withoutStyles;

    // Convert to markdown
    const markdown = turndownService.turndown(content);

    // Limit content length to avoid token limits
    const maxLength = 50000;
    if (markdown.length > maxLength) {
      return markdown.substring(0, maxLength) + '\n\n[Content truncated due to length...]';
    }

    return markdown;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('Request timeout - the URL took too long to respond');
    }
    throw error;
  }
}

// IPv4 address validation utilities for SSRF protection
function isPrivateIP(hostname: string): boolean {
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

function isValidUrl(url: string): { valid: boolean; error?: string } {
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

export async function POST(request: NextRequest) {
  try {
    // Parse request body with error handling for malformed JSON
    let body: { url?: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON in request body' },
        { status: 400 }
      );
    }

    const { url } = body;

    if (!url || typeof url !== 'string') {
      return NextResponse.json(
        { error: 'URL is required' },
        { status: 400 }
      );
    }

    // Validate URL format and check for SSRF
    const urlValidation = isValidUrl(url);
    if (!urlValidation.valid) {
      return NextResponse.json(
        { error: urlValidation.error || 'Invalid URL format. Must be a valid HTTP or HTTPS URL.' },
        { status: 400 }
      );
    }

    // Rate limiting
    const clientId = getClientIdentifier(request);
    if (!checkRateLimit(clientId)) {
      return NextResponse.json(
        { error: `Rate limit exceeded. Please wait a minute before trying again. Max ${MAX_REQUESTS_PER_WINDOW} requests per minute.` },
        { status: 429 }
      );
    }

    // Check for API key
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Server configuration error: API key not configured' },
        { status: 500 }
      );
    }

    // Fetch and convert documentation content
    let docContent: string;
    try {
      docContent = await fetchWebContent(url);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to fetch URL';
      return NextResponse.json(
        { error: `Failed to fetch documentation: ${message}` },
        { status: 400 }
      );
    }

    // Check if we got meaningful content
    if (docContent.trim().length < 100) {
      return NextResponse.json(
        { error: 'Could not extract meaningful content from the URL. The page might be JavaScript-rendered or have no content.' },
        { status: 400 }
      );
    }

    // Call Anthropic API
    const anthropic = new Anthropic({ apiKey });
    const msg = await anthropic.messages.create({
      model: 'claude-3-5-haiku-20241022',
      max_tokens: 2000,
      system: ROAST_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Roast this documentation. Here's the content:\n\n${docContent}`,
        },
      ],
    });

    // Extract the roast text
    const roast = msg.content
      .filter((block): block is Anthropic.Messages.TextBlock => block.type === 'text')
      .map(block => block.text)
      .join('\n');

    return NextResponse.json({ roast });
  } catch (error) {
    console.error('Roast API error:', error);

    // Handle specific API errors
    if (error instanceof Error) {
      if (error.message.includes('rate limit')) {
        return NextResponse.json(
          { error: 'API rate limit exceeded. Please try again later.' },
          { status: 429 }
        );
      }
      if (error.message.includes('API key')) {
        return NextResponse.json(
          { error: 'Server configuration error' },
          { status: 500 }
        );
      }
    }

    return NextResponse.json(
      { error: 'An unexpected error occurred while generating your roast' },
      { status: 500 }
    );
  }
}
