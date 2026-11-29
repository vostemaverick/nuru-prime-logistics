import React, { useState } from 'react';

interface SearchSource {
  title: string;
  uri: string;
}

interface SearchGroundingResult {
  query: string;
  answer: string;
  sources: SearchSource[];
  webSearchQueries?: string[];
}

const PRESET_TOPICS = [
  'Kenya KRA vehicle import duty & age limit rules 2026',
  'Mombasa Port container clearance & SGR cargo rates',
  'China Guangzhou to Kenya air vs sea freight transit time',
  'Nairobi to Kisumu commercial highway transport advisory',
];

function extractHost(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, '');
  } catch {
    return uri;
  }
}

export function LogisticsSearchInsights({
  onQuoteTopic,
}: {
  onQuoteTopic: (topic: string) => void;
}) {
  const [queryInput, setQueryInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<SearchGroundingResult | null>(null);

  async function runSearch(customQuery?: string) {
    const q = (customQuery ?? queryInput).trim();
    if (!q) {
      setError('Enter a customs, port, or shipping question to run a live search.');
      return;
    }
    if (customQuery !== undefined) {
      setQueryInput(customQuery);
    }

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/search-grounding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q }),
      });
      const payload = (await res.json()) as Partial<SearchGroundingResult> & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Could not retrieve live search briefing.');
      }
      setResult({
        query: payload.query || q,
        answer: payload.answer || '',
        sources: Array.isArray(payload.sources) ? payload.sources : [],
        webSearchQueries: Array.isArray(payload.webSearchQueries) ? payload.webSearchQueries : [],
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach live search service.');
    } finally {
      setLoading(false);
    }
  }

  const formattedParagraphs = result
    ? result.answer
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
    : [];

  return (
    <section id="trade-search">
      <h2>Live Customs, Port &amp; Freight Search</h2>
      <p className="sub">
        Check up-to-date Kenya import regulations, port clearance guidelines, and corridor conditions with verified web sources.
      </p>

      <div className="box">
        <form
          className="flex flex-col sm:flex-row gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch();
          }}
        >
          <input
            type="text"
            className="nuru-input flex-1"
            placeholder="Ask e.g. KRA import inspection rules from Japan or Dubai..."
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
          />
          <button
            type="submit"
            className="nuru-btn px-7 whitespace-nowrap"
            disabled={loading}
          >
            {loading ? 'Searching Web...' : 'Search Briefing'}
          </button>
        </form>

        <div className="quick-chips">
          <span>Popular briefs:</span>
          {PRESET_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              className="chip-btn"
              disabled={loading}
              onClick={() => void runSearch(topic)}
            >
              {topic}
            </button>
          ))}
        </div>

        {error && (
          <div className="bg-[#fdecea] text-[#b42318] border border-[#f5c2be] rounded-xl p-4 text-sm font-semibold">
            {error}
          </div>
        )}

        {result && (
          <div className="bg-white border border-[#dde6f2] rounded-xl p-5 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#eef2f6] pb-3">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#3479f6]">
                  Verified Web Briefing
                </div>
                <h3 className="text-base font-bold text-[#0B2A4A] mt-0.5">{result.query}</h3>
              </div>
              <button
                type="button"
                onClick={() => onQuoteTopic(`Quote inquiry regarding: ${result.query}`)}
                className="px-3.5 py-2 rounded-lg bg-[#FFB400] text-[#071426] text-xs font-bold cursor-pointer hover:brightness-95"
              >
                Request Quote on This →
              </button>
            </div>

            <div className="space-y-2 text-sm text-[#334155] leading-relaxed">
              {formattedParagraphs.map((line, idx) => (
                <p key={idx}>{line.replace(/^[-*]\s+/, '• ')}</p>
              ))}
            </div>

            {result.sources.length > 0 && (
              <div className="pt-3 border-t border-[#eef2f6]">
                <div className="text-xs font-bold text-[#0B2A4A] uppercase tracking-wider mb-2">
                  Sources Referenced
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {result.sources.slice(0, 6).map((src) => (
                    <a
                      key={src.uri}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#f8fafd] border border-[#e2eaf5] text-xs hover:border-[#3479f6] no-underline"
                    >
                      <span className="font-semibold text-[#0B2A4A] truncate">{src.title}</span>
                      <span className="text-[#3479f6] shrink-0">{extractHost(src.uri)} ↗</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
