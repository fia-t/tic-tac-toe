// Ефекти "соковитості" для білду CrazyGames: конфеті на перемогу і бризки піску, коли фішка
// падає на поле. Один полотняний шар на весь екран поверх гри, але під вікном результату
// (z-index 1600) і без перехоплення кліків. На сайті, в новині й на порталі - вимкнено.
export const BEACH_FX = process.env.GAME_TARGET === "crazygames";

type Particle = {
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    color: string;
    rot: number;
    vr: number;
    life: number;
    maxLife: number;
    shape: "rect" | "circle";
    gravity: number;
    drag: number;
};

const CONFETTI_COLORS = ["#ff5a5f", "#ffc93c", "#1fb3d9", "#3ddc97", "#ff8fd8", "#ffffff", "#ff9f1c"];
const SAND_COLORS = ["#f3dcae", "#e9c88c", "#fff4d8", "#d9b06a"];

let canvas: HTMLCanvasElement | null = null;
let ctx2d: CanvasRenderingContext2D | null = null;
let particles: Particle[] = [];
let frame = 0;
let last = 0;

const reducedMotion = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const ensureCanvas = (): CanvasRenderingContext2D | null => {
    if (typeof document === "undefined") return null;
    if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.setAttribute("aria-hidden", "true");
        Object.assign(canvas.style, { position: "fixed", inset: "0", width: "100%", height: "100%", pointerEvents: "none", zIndex: "1590" });
        document.body.appendChild(canvas);
        ctx2d = canvas.getContext("2d");
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
    }
    ctx2d?.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx2d;
};

const tick = (now: number) => {
    const c = ctx2d;
    if (!c || !canvas) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    c.clearRect(0, 0, window.innerWidth, window.innerHeight);
    particles = particles.filter((p) => (p.life += dt) < p.maxLife && p.y < window.innerHeight + 40);
    for (const p of particles) {
        p.vy += p.gravity * dt;
        p.vx *= 1 - p.drag * dt;
        p.vy *= 1 - p.drag * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        const fade = Math.min(1, (p.maxLife - p.life) / 0.4);
        c.globalAlpha = fade;
        c.fillStyle = p.color;
        if (p.shape === "circle") {
            c.beginPath();
            c.arc(p.x, p.y, p.size / 2, 0, Math.PI * 2);
            c.fill();
        } else {
            c.save();
            c.translate(p.x, p.y);
            c.rotate(p.rot);
            // Сплющення по Y - імітація перевертання папірця в повітрі.
            c.scale(1, Math.cos(p.rot * 1.7));
            c.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
            c.restore();
        }
    }
    c.globalAlpha = 1;
    if (particles.length) frame = requestAnimationFrame(tick);
    else frame = 0;
};

const start = () => {
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
};

const rand = (min: number, max: number) => min + Math.random() * (max - min);

// Конфеті: два залпи з нижніх кутів до центру + дощик згори.
export const confetti = (): void => {
    if (!BEACH_FX || reducedMotion() || !ensureCanvas()) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const scale = Math.min(1.4, Math.max(0.7, w / 900));
    for (const side of [0, 1]) {
        for (let i = 0; i < 70; i++) {
            const angle = side === 0 ? rand(-1.35, -0.75) : rand(-2.4, -1.8);
            const speed = rand(650, 1150) * scale;
            particles.push({
                x: side === 0 ? -10 : w + 10,
                y: h * 0.85,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                size: rand(8, 14),
                color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                rot: rand(0, Math.PI * 2),
                vr: rand(-12, 12),
                life: 0,
                maxLife: rand(2.2, 3.4),
                shape: i % 5 === 0 ? "circle" : "rect",
                gravity: 900,
                drag: 1.4,
            });
        }
    }
    for (let i = 0; i < 50; i++) {
        particles.push({
            x: rand(0, w),
            y: rand(-120, -10),
            vx: rand(-60, 60),
            vy: rand(80, 220),
            size: rand(7, 12),
            color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
            rot: rand(0, Math.PI * 2),
            vr: rand(-10, 10),
            life: -rand(0, 0.5),
            maxLife: rand(2.6, 3.6),
            shape: "rect",
            gravity: 260,
            drag: 0.6,
        });
    }
    start();
};

// Бризки піску в точці (x, y) - коли фішка "вдаряється" об поле.
export const splash = (x: number, y: number, size: number): void => {
    if (!BEACH_FX || reducedMotion() || !ensureCanvas()) return;
    const n = 12;
    for (let i = 0; i < n; i++) {
        const angle = Math.PI + (Math.PI * (i + 0.5)) / n + rand(-0.15, 0.15);
        const speed = rand(120, 260) * Math.min(1.3, size / 120);
        particles.push({
            x: x + Math.cos(angle) * size * 0.25,
            y: y + size * 0.28,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            size: rand(3, 6),
            color: SAND_COLORS[i % SAND_COLORS.length],
            rot: 0,
            vr: 0,
            life: 0,
            maxLife: rand(0.45, 0.7),
            shape: "circle",
            gravity: 900,
            drag: 2,
        });
    }
    start();
};
