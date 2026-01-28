'use client';

import { useState } from 'react';

// Type guards for API response validation
type RoastResponse = { roast: string };
type ErrorResponse = { error: string };

function isRoastResponse(data: unknown): data is RoastResponse {
  return (
    typeof data === 'object' &&
    data !== null &&
    'roast' in data &&
    typeof (data as RoastResponse).roast === 'string'
  );
}

function isErrorResponse(data: unknown): data is ErrorResponse {
  return (
    typeof data === 'object' &&
    data !== null &&
    'error' in data &&
    typeof (data as ErrorResponse).error === 'string'
  );
}

export default function HomePage() {
  const [url, setUrl] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [roastResult, setRoastResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Align with server-side validation - only allow http/https
  const isValidUrl = (string: string): boolean => {
    try {
      const parsed = new URL(string);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  };

  const handleRoast = async () => {
    setError(null);
    setRoastResult(null);

    if (!url.trim()) {
      setError('Please enter a URL');
      return;
    }

    if (!isValidUrl(url)) {
      setError('Please enter a valid URL (e.g., https://example.com)');
      return;
    }

    setIsLoading(true);

    try {
      // Add 30 second timeout for the fetch request
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);

      const response = await fetch('/api/roast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorData = await response.json() as unknown;
        if (isErrorResponse(errorData)) {
          throw new Error(errorData.error);
        }
        throw new Error('Failed to roast documentation');
      }

      const data = await response.json() as unknown;
      if (isRoastResponse(data)) {
        setRoastResult(data.roast);
      } else {
        throw new Error('Invalid response format from server');
      }
    } catch (err) {
      if (err instanceof Error) {
        if (err.name === 'AbortError') {
          setError('Request timeout - the server took too long to respond');
        } else {
          setError(err.message);
        }
      } else {
        setError('Something went wrong');
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-2xl">
        {/* Header */}
        <div className="text-center mb-12">
          <h1 className="text-5xl font-bold text-green-900 mb-3">
            RoastMyDocs
          </h1>
          <p className="text-green-700 text-lg">
            Get your documentation roasted in the most hilariously brutal way possible
          </p>
        </div>

        {/* Input Card */}
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-xl p-8 mb-6">
          <label htmlFor="url-input" className="block text-green-800 font-semibold mb-3 text-lg">
            Paste your documentation URL
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              id="url-input"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://your-docs.example.com"
              className="flex-1 px-4 py-3 rounded-xl border-2 border-green-200 focus:border-green-500 focus:outline-none transition-colors text-green-900 placeholder-green-400"
              disabled={isLoading}
              onKeyDown={(e) => e.key === 'Enter' && handleRoast()}
            />
            <button
              onClick={handleRoast}
              disabled={isLoading}
              className="px-8 py-3 bg-gradient-to-r from-green-400 to-green-500 hover:from-green-500 hover:to-green-600 text-white font-bold rounded-xl shadow-lg hover:shadow-xl transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            >
              {isLoading ? 'Roasting...' : 'Roast It!'}
            </button>
          </div>

          {/* Error Message */}
          {error && (
            <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700">
              {error}
            </div>
          )}
        </div>

        {/* Results Card */}
        {(roastResult || isLoading) && (
          <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-xl p-8">
            {isLoading ? (
              <div className="flex items-center justify-center py-12">
                <div className="text-center">
                  <div className="inline-block animate-spin rounded-full h-12 w-12 border-4 border-green-500 border-t-transparent mb-4"></div>
                  <p className="text-green-700 font-medium">Cooking up your roast...</p>
                </div>
              </div>
            ) : roastResult ? (
              <div>
                <h2 className="text-2xl font-bold text-green-900 mb-4 flex items-center gap-2">
                  <span>The Roast</span>
                  <span className="text-3xl">🔥</span>
                </h2>
                <div className="prose prose-green max-w-none">
                  <p className="text-green-800 whitespace-pre-wrap leading-relaxed">
                    {roastResult}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        )}

        {/* Footer */}
        <div className="text-center mt-8 text-green-700 text-sm">
          Powered by VectorLint — Docs so clean, they practically roast themselves
        </div>
      </div>
    </div>
  );
}
