const siteUrl = 'https://ai-audit-chat.vercel.app';

export const metadata = {
  title: 'SEO Audit — site report',
  description:
    'Audit a whole site: up to 10 pages scored, every page with its own fixes, and the issues that repeat across pages grouped together.',
  alternates: {
    canonical: `${siteUrl}/site`,
  },
};

export default function SiteLayout({ children }) {
  return children;
}
