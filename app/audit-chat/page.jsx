import { AuditChat } from '@/components/chat/AuditChat';

export const metadata = {
  title: 'SEO Audit — Chat',
  description: 'Ask the FlyRank audit assistant about a page and get a streamed SEO audit.',
  alternates: { canonical: '/audit-chat' },
};

/**
 * The original chat, kept at its own route now that the homepage is the URL
 * form and report. It renders the same component the test suite covers
 * (components/chat/AuditChat.tsx), so there is one implementation of the chat
 * UI rather than the two near-copies that used to drift apart.
 */
export default function AuditChatPage() {
  return <AuditChat />;
}
