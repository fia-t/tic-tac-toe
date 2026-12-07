"use client";
import { useEffect } from "react";

// /play?room=CODE у статичній збірці: перехід на /play/CODE (або на головну).
export const PlayRedirect = () => {
    useEffect(() => {
        const room = new URLSearchParams(window.location.search).get("room");
        window.location.replace(room && /^[A-Za-z0-9]{4,12}$/.test(room) ? `/play/${room.toUpperCase()}` : "/");
    }, []);
    return null;
};
