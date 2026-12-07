"use client";
import React, { useEffect, useState } from "react";
import { GoogleAuthProvider, onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut, getIdTokenResult, User } from "firebase/auth";
import { getFirebaseAuth, isFirebaseConfigured } from "@game/lib/firebase";
import { PillButton, TextInput, ErrorText } from "@game/components/onlineStyles";
import {
    AdminPage,
    AdminHeader,
    AdminHeading,
    LoginCard,
    GhostButton,
    AdminShell,
    Sidebar,
    SidebarBrand,
    SidebarNav,
    SidebarItem,
    SidebarFooter,
    MainContent,
    MainContentInner,
} from "@/app/admin/adminStyles";
import { DashboardSection } from "@/app/admin/sections/DashboardSection";
import { ThemesSection } from "@/app/admin/sections/ThemesSection";
import { NamesSection } from "@/app/admin/sections/NamesSection";
import { SeoSection } from "@/app/admin/sections/SeoSection";
import { GameBuildSection } from "@/app/admin/sections/GameBuildSection";
import { PlayersSection } from "@/app/admin/sections/PlayersSection";
import { CampaignSection } from "@/app/admin/sections/CampaignSection";
import { ModifiersSection } from "@/app/admin/sections/ModifiersSection";
import { TranslationsSection } from "@/app/admin/sections/TranslationsSection";
import { setLocale } from "@game/lib/i18n";

// Права адміна визначаються ВИКЛЮЧНО custom claim'ом `admin: true` у ID
// token (встановлюється лише через scripts/setAdminClaim.js, Firebase Admin
// SDK). Це той самий claim, що перевіряють firestore.rules/storage.rules -
// UI-перевірка тут лише для зручності інтерфейсу, а не єдиний захист.
type AdminAuthState =
    | { status: "loading" }
    | { status: "signed-out" }
    | { status: "forbidden"; email: string | null }
    | { status: "admin"; user: User }
    | { status: "error"; message: string };

type AdminSection = "dashboard" | "players" | "campaign" | "modifiers" | "themes" | "names" | "translations" | "seo" | "build";

const NAV_ITEMS: { id: AdminSection; label: string }[] = [
    { id: "dashboard", label: "Дашборд" },
    { id: "players", label: "Гравці" },
    { id: "campaign", label: "Кампанія" },
    { id: "modifiers", label: "Модифікатори" },
    { id: "themes", label: "Теми" },
    { id: "names", label: "Імена" },
    { id: "translations", label: "Переклади" },
    { id: "seo", label: "SEO" },
    { id: "build", label: "Білд гри" },
];

export default function AdminPageRoute() {
    const [authState, setAuthState] = useState<AdminAuthState>({ status: "loading" });
    const [loginEmail, setLoginEmail] = useState("");
    const [loginPassword, setLoginPassword] = useState("");
    const [loginLoading, setLoginLoading] = useState(false);
    const [loginError, setLoginError] = useState<string | null>(null);
    // Вхід поштою й паролем - запасний (основний - Google), ховається за посиланням.
    const [passwordLogin, setPasswordLogin] = useState(false);

    // Адмінка українською: назви модифікаторів, ліг тощо беруться зі словника гри,
    // а він без цього стартує англійською (мова гравця вмикається лише в самій грі).
    useEffect(() => {
        void setLocale("uk");
    }, []);

    // Дашборд - стартовий розділ одразу після входу в адмінку.
    const [activeSection, setActiveSection] = useState<AdminSection>("dashboard");

    useEffect(() => {
        if (!isFirebaseConfigured) {
            setAuthState({
                status: "error",
                message: "Firebase не налаштовано. Заповніть NEXT_PUBLIC_FIREBASE_* у .env.local і перезапустіть сервер.",
            });
            return;
        }
        const auth = getFirebaseAuth();
        return onAuthStateChanged(auth, async (u) => {
            // Анонімний вхід гравця (гра на цьому ж сайті) - для адмінки це "не увійшли".
            if (!u || u.isAnonymous) {
                setAuthState({ status: "signed-out" });
                return;
            }
            try {
                // Примусове оновлення ID token: custom claims "запікаються" в токен
                // у момент його видачі, тож щойно встановлений admin:true інакше не
                // зʼявиться в уже відкритій/кешованій сесії до природного оновлення
                // токена (до ~1 години).
                const tokenResult = await getIdTokenResult(u, true);
                if (tokenResult.claims.admin === true) {
                    setAuthState({ status: "admin", user: u });
                    setActiveSection("dashboard");
                } else {
                    setAuthState({ status: "forbidden", email: u.email });
                }
            } catch {
                setAuthState({ status: "error", message: "Не вдалося перевірити права доступу. Спробуйте ще раз." });
            }
        });
    }, []);

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoginError(null);
        setLoginLoading(true);
        try {
            await signInWithEmailAndPassword(getFirebaseAuth(), loginEmail.trim(), loginPassword);
            // onAuthStateChanged вище сам підхопить нову сесію, примусово оновить
            // token і виставить "admin" або "forbidden" - дублювати перевірку тут не треба.
        } catch {
            setLoginError("Невірна пошта або пароль.");
        } finally {
            setLoginLoading(false);
        }
    };

    // Вхід через Google (провайдер Google має бути ввімкнений у Firebase Console -> Authentication).
    // Права - той самий custom claim admin на акаунті (scripts/setAdminClaim.js).
    const handleGoogleLogin = async () => {
        setLoginError(null);
        setLoginLoading(true);
        try {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: "select_account" });
            await signInWithPopup(getFirebaseAuth(), provider);
        } catch (error) {
            const code = (error as { code?: string }).code ?? "";
            if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return;
            setLoginError(
                code === "auth/operation-not-allowed"
                    ? "Вхід через Google не ввімкнено: Firebase Console → Authentication → Sign-in method → Google."
                    : code === "auth/unauthorized-domain"
                      ? `Домен ${window.location.hostname} не додано в Firebase Auth → Settings → Authorized domains.`
                      : code === "auth/account-exists-with-different-credential"
                        ? "Ця пошта вже має вхід з паролем - увійдіть поштою й паролем."
                        : code === "auth/popup-blocked"
                          ? "Браузер заблокував вікно входу - дозвольте спливаючі вікна для цього сайту."
                          : "Не вдалося увійти через Google. Спробуйте ще раз."
            );
        } finally {
            setLoginLoading(false);
        }
    };

    const handleSignOut = () => {
        setLoginEmail("");
        setLoginPassword("");
        void signOut(getFirebaseAuth());
    };

    if (authState.status === "error") {
        return (
            <AdminPage>
                <LoginCard>
                    <AdminHeading>Помилка</AdminHeading>
                    <ErrorText>{authState.message}</ErrorText>
                </LoginCard>
            </AdminPage>
        );
    }

    if (authState.status === "loading") {
        return <AdminPage />;
    }

    if (authState.status === "signed-out") {
        return (
            <AdminPage>
                <LoginCard>
                    <AdminHeading>Вхід в адмінку</AdminHeading>
                    <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10 }}>
                        <PillButton type="button" onClick={handleGoogleLogin} disabled={loginLoading}>
                            {loginLoading && !passwordLogin ? "Входимо..." : "Увійти через Google"}
                        </PillButton>
                        {loginError && <ErrorText>{loginError}</ErrorText>}
                        {!passwordLogin && (
                            <GhostButton type="button" onClick={() => setPasswordLogin(true)}>
                                Увійти поштою й паролем
                            </GhostButton>
                        )}
                    </div>
                    {passwordLogin && (
                        <form onSubmit={handleLogin} style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10 }}>
                            <TextInput
                                type="email"
                                placeholder="Пошта"
                                value={loginEmail}
                                onChange={(e) => setLoginEmail(e.target.value)}
                                autoFocus
                                required
                            />
                            <TextInput
                                type="password"
                                placeholder="Пароль"
                                value={loginPassword}
                                onChange={(e) => setLoginPassword(e.target.value)}
                                required
                            />
                            <PillButton type="submit" disabled={loginLoading}>
                                {loginLoading ? "Входимо..." : "Увійти"}
                            </PillButton>
                        </form>
                    )}
                </LoginCard>
            </AdminPage>
        );
    }

    if (authState.status === "forbidden") {
        return (
            <AdminPage>
                <LoginCard>
                    <AdminHeading>Access denied</AdminHeading>
                    <p style={{ margin: "0 0 4px" }}>
                        {authState.email ? `Акаунт ${authState.email}` : "Цей акаунт"} не має прав адміністратора
                        (відсутній custom claim <code>admin</code>).
                    </p>
                    <GhostButton type="button" onClick={handleSignOut} style={{ marginTop: 14 }}>
                        Вийти й спробувати інший акаунт
                    </GhostButton>
                </LoginCard>
            </AdminPage>
        );
    }

    // authState.status === "admin"
    const { user } = authState;

    return (
        <AdminShell>
            <Sidebar>
                <SidebarBrand>Адмінка</SidebarBrand>
                <SidebarNav>
                    {NAV_ITEMS.map((item) => (
                        <SidebarItem
                            key={item.id}
                            type="button"
                            $active={activeSection === item.id}
                            onClick={() => setActiveSection(item.id)}
                        >
                            {item.label}
                        </SidebarItem>
                    ))}
                </SidebarNav>
                <SidebarFooter>
                    <GhostButton type="button" onClick={handleSignOut}>
                        Вийти ({user.email})
                    </GhostButton>
                </SidebarFooter>
            </Sidebar>

            <MainContent>
                <MainContentInner>
                    <AdminHeader style={{ margin: "0 0 20px" }}>
                        <AdminHeading>{NAV_ITEMS.find((item) => item.id === activeSection)?.label}</AdminHeading>
                    </AdminHeader>

                    {activeSection === "dashboard" && <DashboardSection />}
                    {activeSection === "players" && <PlayersSection />}
                    {activeSection === "campaign" && <CampaignSection />}
                    {activeSection === "modifiers" && <ModifiersSection />}
                    {activeSection === "themes" && <ThemesSection />}
                    {activeSection === "names" && <NamesSection />}
                    {activeSection === "translations" && <TranslationsSection />}
                    {activeSection === "seo" && <SeoSection />}
                    {activeSection === "build" && <GameBuildSection user={user} />}
                </MainContentInner>
            </MainContent>
        </AdminShell>
    );
}
