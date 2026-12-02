import { ChatPage } from '@/features/chat';
import { parsePetChatHost } from '@wbfm/shared/pet';

/**
 * v2.6 M4：支持 /chat?conversation=<id>&message=<id> 记忆来源深链。
 * v6.3 M4：/chat?pet=1 进入桌宠私聊模式。
 * v6.4 M1：/chat?pet=1&host=pet-window 进入独立私聊窗布局。
 */
export default async function Page({
  searchParams,
}: {
  searchParams?: Promise<{ conversation?: string; message?: string; pet?: string; host?: string }>;
}) {
  const params = (await searchParams) ?? {};
  return (
    <ChatPage
      deepLinkConversationId={params.conversation ?? null}
      deepLinkMessageId={params.message ?? null}
      petMode={params.pet === '1'}
      petWindowHost={parsePetChatHost(params.host) === 'pet-window'}
    />
  );
}
