import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import TurndownService from 'turndown';
import {
  getClientIdentifier,
  checkRateLimit,
  MAX_REQUESTS_PER_WINDOW,
  RATE_LIMIT_WINDOW,
} from '@/lib/rate-limit';
import { isValidUrl } from '@/lib/utils';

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
