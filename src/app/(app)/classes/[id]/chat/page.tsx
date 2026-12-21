import { Suspense } from "react";
import type { Metadata } from "next";
import { APP_NAME } from "./brand";
import { ChatScreen } from "./ChatScreen";
export const metadata: Metadata = { title: `Chat | ${APP_NAME}` };
type Props = { params: Promise<{ id: string }> };
async function ClassChat({ params }: Props) {
  const { id } = await params;
  return <ChatScreen key={id} classId={id} />;
}
export default function ChatPage(props: Props) {
  return (
    <Suspense fallback={<p role="status">Loading your chat…</p>}>
      <ClassChat {...props} />
    </Suspense>
  );
}
