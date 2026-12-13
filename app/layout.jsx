import "./globals.css";

const siteUrl = "https://ai-audit-chat.vercel.app";
const description =
  "Paste a page URL and get a prioritised SEO report: a score, the fixes in order, and the exact HTML to add.";
const cardAlt =
  "SEO Audit Chat: a pasted URL scored 78 out of 100 with the checks to fix first.";

export const metadata = {
  metadataBase: new URL(siteUrl),
  title: "SEO Audit — page report",
  description,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    url: "/",
    title: "SEO Audit — page report",
    description,
    images: [{ url: "/og.png", width: 1200, height: 630, alt: cardAlt }],
  },
  twitter: {
    card: "summary_large_image",
    title: "SEO Audit — page report",
    description,
    images: [{ url: "/og.png", alt: cardAlt }],
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
