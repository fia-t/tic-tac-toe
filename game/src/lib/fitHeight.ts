"use client";
import { RefObject, useLayoutEffect } from "react";

// Вікно (модалка) завжди вміщується у висоту екрана/iframe без прокрутки: max-height знімаємо,
// а якщо вміст вищий за екран, вікно пропорційно зменшується через CSS zoom (не transform -
// від нього на кнопках з border-image проступають шви). Природну висоту міряємо при zoom 1,
// тож результат сталий: після підгонки розмір той самий, що й минулого разу, і ResizeObserver
// не зациклюється, але помічає зміну вмісту (зникла кнопка реклами, з'явився відлік).
export const useFitHeight = (ref: RefObject<HTMLElement | null>, margin = 12, enabled = true): void => {
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || !enabled) return;
        el.style.maxHeight = "none";
        el.style.overflow = "hidden";
        const fit = () => {
            el.style.zoom = "1";
            const natural = el.getBoundingClientRect().height;
            const room = window.innerHeight - margin * 2;
            const k = natural > room && natural > 0 ? Math.max(0.5, Math.floor((room / natural) * 1000) / 1000) : 1;
            el.style.zoom = k === 1 ? "" : String(k);
        };
        fit();
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        window.addEventListener("resize", fit);
        return () => {
            ro.disconnect();
            window.removeEventListener("resize", fit);
            el.style.zoom = "";
            el.style.maxHeight = "";
            el.style.overflow = "";
        };
    }, [ref, margin, enabled]);
};
