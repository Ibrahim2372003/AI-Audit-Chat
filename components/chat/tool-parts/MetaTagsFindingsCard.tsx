import { SeoSuggestions } from './SeoSuggestions';

type Finding = { label: string; pass: boolean; value: string | null };

type FetchMetaTagsResult = {
  url: string;
  score: number;
  tags: Record<string, string | null>;
  findings: Finding[];
};

export function MetaTagsFindingsCard({ result }: { result: Partial<FetchMetaTagsResult> }) {
  const findings = Array.isArray(result.findings) ? result.findings : null;
  const score = typeof result.score === 'number' ? result.score : null;

  // A tool can "succeed" (output-available) and still hand back a shape the
  // UI wasn't built for — e.g. a schema drift on the model side. Fail into
  // a designed notice here instead of crashing the message list.
  if (!findings || score === null) {
    return (
      <div
        role="status"
        className="mt-2 rounded-md border border-[#E8B44D]/40 bg-[#E8B44D]/10 px-3 py-2 text-sm text-[#E8B44D]"
      >
        Got a result back, but it wasn't in the expected shape — nothing to show.
      </div>
    );
  }

  const scoreColor = score >= 80 ? '#4FD1A5' : score >= 50 ? '#E8B44D' : '#F0665A';
  const nothingFound = findings.every((f) => !f.pass);

  return (
    <div className="mt-2 overflow-hidden rounded-md border border-[#262B36]">
      <div className="flex items-center justify-between border-b border-[#262B36] bg-[#171B24] px-3 py-2">
        <span className="truncate font-mono text-sm text-[#E7E9EE]">{result.url}</span>
        <span
          className="ml-3 shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold"
          style={{ color: scoreColor, backgroundColor: `${scoreColor}1A` }}
          aria-label={`Score ${score} out of 100`}
        >
          {score}/100
        </span>
      </div>

      <table className="w-full text-sm">
        <tbody>
          {findings.map((f, i) => (
            <tr key={i} className="border-b border-[#1D2230] last:border-0">
              <td className="w-6 px-3 py-1.5 text-center">
                {f.pass ? (
                  <span className="text-[#4FD1A5]">✓</span>
                ) : (
                  <span className="text-[#F0665A]">✕</span>
                )}
              </td>
              <td className="px-2 py-1.5 text-[#C4C9D4]">{f.label}</td>
              <td className="px-3 py-1.5 text-right font-mono text-xs text-[#8891A3]">
                {f.value ? truncate(f.value, 40) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {nothingFound && (
        <p className="border-t border-[#1D2230] px-3 py-2 text-xs text-[#8891A3]">
          None of the checked tags were found in the HTML we fetched. That can
          be a genuine gap, but a page that adds its head tags with JavaScript,
          or serves bots a stripped-down page, can look empty here — so this
          describes the fetched HTML, not proof the page has no SEO tags.
        </p>
      )}

      {typeof result.url === 'string' &&
        (hasSuggestionBasis(result.tags) ? (
          <SeoSuggestions url={result.url} />
        ) : (
          <p className="border-t border-[#1D2230] px-3 py-2 text-xs text-[#8891A3]">
            No title or meta description was found, so AI suggestions aren&rsquo;t available for
            this page. Write a first draft yourself, then audit again to generate suggestions.
          </p>
        ))}
    </div>
  );
}

/**
 * Suggestions need at least a title or a description to build on; with neither, the
 * model could only invent text, so the action is replaced by an explanation. A result
 * that carries no `tags` object at all keeps the previous behaviour (action shown).
 */
function hasSuggestionBasis(tags: FetchMetaTagsResult['tags'] | undefined): boolean {
  if (!tags || typeof tags !== 'object') return true;
  return [tags.title, tags.description].some(
    (value) => typeof value === 'string' && value.trim() !== '',
  );
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
