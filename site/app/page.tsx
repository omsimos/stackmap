import { Landing } from '@/components/landing/Landing';
import { SITE } from '@/lib/site-data';
import { pageMeta, siteUrl, softwareApplication } from '@/lib/seo';

export const metadata = pageMeta('/');

// Escaping `<` keeps a string in the data from closing the script tag early.
const jsonLd = JSON.stringify(softwareApplication(siteUrl(), SITE.version)).replace(/</g, '\\u003c');

export default function Home() {
  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
      <Landing />
    </main>
  );
}
