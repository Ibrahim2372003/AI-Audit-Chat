import "./globals.css";

const siteUrl = "https://ai-audit-chat.vercel.app";
const description = "Paste a URL or page content and get a streamed SEO audit.";
const cardAlt =
  "SEO Audit Chat: a pasted URL scored 78 out of 100 with the checks to fix first.";

export const metadata = {
  metadataBase: new URL(siteUrl),
  title: "SEO Audit — Chat",
  description,
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "SEO Audit Chat",
    title: "SEO Audit — Chat",
    description,
    images: [{ url: "/og.png", width: 1200, height: 630, alt: cardAlt }],
  },
  twitter: {
    card: "summary_large_image",
    title: "SEO Audit — Chat",
    description,
    images: [{ url: "/og.png", alt: cardAlt }],
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body className="h-dvh overflow-hidden">{children}</body>
    </html>
  );
}
