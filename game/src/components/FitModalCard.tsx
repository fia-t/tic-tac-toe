"use client";
import React, { forwardRef, useImperativeHandle, useRef } from "react";
import { ModalCard } from "@game/components/onlineStyles";
import { useFitHeight } from "@game/lib/fitHeight";

// ModalCard для ігрових вікон (результат, серія, кампанія, нагороди): без прокрутки - якщо вміст
// вищий за екран/iframe, вікно пропорційно зменшується (див. useFitHeight). Для вікон-списків
// (налаштування, профіль, альбом) лишається звичайний ModalCard з прокруткою.
export const FitModalCard = forwardRef<HTMLDivElement, React.ComponentProps<typeof ModalCard>>(function FitModalCard(props, ref) {
    const inner = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => inner.current as HTMLDivElement);
    useFitHeight(inner);
    return <ModalCard {...props} ref={inner} />;
});
