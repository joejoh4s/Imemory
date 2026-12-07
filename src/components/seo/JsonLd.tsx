import { jsonLdText } from '@/lib/seo/json-ld';

/** Structured data for a public page; a data block, never run as a script */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} />;
}
