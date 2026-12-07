import { PlayRoomEntry } from "@/app/components/PlayRoomEntry";

type PlayRoomPageProps = {
    params: Promise<{ roomId: string }>;
};

// Статична збірка для Cloudflare (CF_EXPORT=1): одна сторінка /play/_ на всі кімнати - worker
// віддає її на /play/<код>, а код кімнати PlayRoomEntry бере з адреси. На Vercel - як було.
export function generateStaticParams() {
    return process.env.CF_EXPORT === "1" ? [{ roomId: "_" }] : [];
}

export default async function PlayRoomPage({ params }: PlayRoomPageProps) {
    const { roomId } = await params;
    return <PlayRoomEntry roomId={roomId.toUpperCase()} />;
}
