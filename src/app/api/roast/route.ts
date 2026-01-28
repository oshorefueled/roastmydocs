import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import TurndownService from 'turndown';

// Simple in-memory rate limiting
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_WINDOW = 60000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 10;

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

function getClientIdentifier(request: NextRequest): string {
  // Try to get real IP from various headers (useful for proxied requests)
  const forwardedFor = request.headers.get('x-forwarded-for');
  const realIp = request.headers.get('x-real-ip');
  const cfConnectingIp = request.headers.get('cf-connecting-ip');

  if (forwardedFor) return forwardedFor.split(',')[0].trim();
  if (realIp) return realIp;
  if (cfConnectingIp) return cfConnectingIp;

  // Fallback to a default if we can't determine the IP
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

function isValidUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    // Only allow http and https protocols
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { url } = body;

    if (!url || typeof url !== 'string') {
      return NextResponse.json(
        { error: 'URL is required' },
        { status: 400 }
      );
    }

    // Validate URL format
    if (!isValidUrl(url)) {
      return NextResponse.json(
        { error: 'Invalid URL format. Must be a valid HTTP or HTTPS URL.' },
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
