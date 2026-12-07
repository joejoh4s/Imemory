/**
 * The search box: a plain GET form to /{locale}/search, so it works before (and
 * without) JavaScript. No hooks: Server Components render it. No maxLength: it counts UTF-16
 * units; the page cuts the query at MAX_QUERY_CHARS code points (src/lib/search/tokens.ts).
 */
import { Search } from 'lucide-react';

export function SearchForm({ locale, label, query = '', autoFocus = false }: { locale: string; label: string; query?: string; autoFocus?: boolean }) {
  return (
    <form
      action={`/${locale}/search`}
      method="get"
      role="search"
      className="flex items-center gap-3 px-4 py-3 bg-bg-input border border-border rounded-full transition-colors duration-150 focus-within:border-border-focus focus-within:shadow-[0_0_0_3px_rgba(108,99,255,0.15)]"
    >
      <Search size={15} className="text-text-muted shrink-0" aria-hidden="true" />
      <input
        className="flex-1 bg-transparent border-none outline-none text-text-primary placeholder:text-text-muted text-sm"
        type="search"
        name="q"
        defaultValue={query}
        placeholder={label}
        aria-label={label}
        autoFocus={autoFocus}
        enterKeyHint="search"
        id="search-input"
      />
    </form>
  );
}
