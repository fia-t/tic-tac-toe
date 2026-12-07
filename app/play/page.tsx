import { redirect } from "next/navigation";
import { PlayRedirect } from "@/app/components/PlayRedirect";

type PlayPageProps = {
    searchParams: Promise<{ room?: string }>;
};

// Підтримує альтернативний формат запрошення /play?room=CODE - зводить його
// до канонічного /play/CODE, яким оперує решта коду. Статична збірка (Cloudflare) -
// те саме в браузері (worker і сам перенаправляє /play?room=).
export default async function PlayPage({ searchParams }: PlayPageProps) {
    if (process.env.CF_EXPORT === "1") return <PlayRedirect />;
    const { room } = await searchParams;
    if (room) redirect(`/play/${room.toUpperCase()}`);
    redirect("/");
}
