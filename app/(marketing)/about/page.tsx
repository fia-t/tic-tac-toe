import Link from "next/link";
import type { Metadata } from "next";
import { buildMetadata } from "@/app/lib/seo/metadata";
import { Breadcrumbs } from "@/app/components/seo/Breadcrumbs";
import styles from "../marketing.module.css";

export const metadata: Metadata = buildMetadata({
  title: "About the Game and Playing with a Friend",
  description:
    "Tic Tac Toe Online is a free, no-download browser game with AI, friend, and real-time multiplayer modes. Learn what we're building and why.",
  path: "/about",
  keywords: ["about tic tac toe online", "tic tac toe game project"],
});

export default function AboutPage() {
  return (
    <>
      <Breadcrumbs items={[{ name: "About", path: "/about" }]} />

      <div className={styles.hero}>
        <h1 className={styles.heroTitle}>About Tic Tac Toe Online</h1>
      </div>

      <div className={styles.prose}>
        <p>
          Tic Tac Toe Online is a free browser game built around one goal: let anyone play a match
          in seconds, on any device, without an account, a download, or a paywall.
        </p>

        <h2>What you can play</h2>
        <ul>
          <li>Classic 3×3 and a bigger 5×5 board against a bot with three levels: Easy, Medium and Master.</li>
          <li>Ultimate Tic Tac Toe: nine small boards inside a big one, for a deeper challenge.</li>
          <li>Online play with a friend by invite link, on 3×3, 5×5 or Ultimate.</li>
          <li>A daily challenge and an 18-level campaign.</li>
        </ul>

        <h2>How to play tic tac toe with a friend online</h2>
        <p>
          Open the game, go to the Online tab and choose a board. The game makes a room with its own
          link: send it to your friend. They open it in their browser and join the match, with no
          account and nothing to install.
        </p>

        <h2>How it&apos;s built</h2>
        <p>
          The game is built with Next.js and React for the interface, and Firebase for real-time
          multiplayer state - so moves sync between players the instant they happen, with no page
          refresh required.
        </p>

        <div className={styles.ctaRow}>
          <Link href="/" className={styles.ctaButton}>
            Play Now
          </Link>
          <Link href="/contact" className={styles.ctaButtonSecondary}>
            Contact Us
          </Link>
        </div>
      </div>
    </>
  );
}
