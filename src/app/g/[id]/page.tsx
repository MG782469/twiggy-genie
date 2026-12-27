import type { Metadata } from "next";
import { FriendMenu } from "@/components/friend-menu";
import { CommerceError } from "@/lib/commerce";
import { viewGroup } from "@/lib/group";

export const metadata: Metadata = { title: "Group order on Twiggy", robots: { index: false } };

export default async function GroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const group = await viewGroup(id).catch((error) => {
    if (error instanceof CommerceError) return null;
    throw error;
  });
  if (!group) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16">
        <h1 className="text-3xl font-bold">This group order is closed</h1>
        <p className="mt-2 text-muted">It was ordered already or the link expired. Ask your friend for a new link.</p>
      </main>
    );
  }
  return <FriendMenu id={id} group={group} />;
}
