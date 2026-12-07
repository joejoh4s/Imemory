import { PassThroughLayout, privatePageMetadata } from '@/lib/seo/private-layout';

// Not a public page: noindex
export const metadata = privatePageMetadata;
export default PassThroughLayout;
