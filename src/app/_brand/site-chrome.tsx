import Link from "next/link";
import { COMPANY, chatLink } from "../_legal/company";
import { Logo } from "./logo";
import s from "./site-chrome.module.css";

export function SiteHeader() {
  return (
    <header className={s.header}>
      <div className={s.headerInner}>
        <Link href="/" className={s.logoLink} aria-label="OGA MAZI home">
          <Logo tone="forest" className={s.logo} title="" />
        </Link>
        <nav className={s.nav} aria-label="Main">
          <Link href="/#how">How it works</Link>
          <Link href="/#price">Pricing</Link>
          <Link href="/#riders">Riders</Link>
          <Link href="/#faq">Questions</Link>
        </nav>
        <a href={chatLink("hi")} className={s.cta}>
          Start selling
        </a>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className={s.footer}>
      <div className={s.footerInner}>
        <div className={s.footBrand}>
          <Logo tone="cream" className={s.footLogo} title="OGA MAZI" />
          <p className={s.footLine}>Chat. Order. Paid.</p>
          <p className={s.footSmall}>
            OGA MAZI is run by {COMPANY.legalName}, Nigeria. Vendors sell, customers order and riders deliver, all in
            WhatsApp.
          </p>
        </div>

        <nav className={s.footCol} aria-label="Sell with us">
          <p className={s.footHead}>Sell</p>
          <a href={chatLink("hi")}>Start selling</a>
          <Link href="/#price">Pricing</Link>
          <Link href="/#faq">Questions</Link>
        </nav>

        <nav className={s.footCol} aria-label="Ride with us">
          <p className={s.footHead}>Ride</p>
          <a href={chatLink("rider")}>Apply to ride</a>
          <Link href="/#riders">How riding works</Link>
        </nav>

        <nav className={s.footCol} aria-label="Company">
          <p className={s.footHead}>Company</p>
          <Link href="/privacy">Privacy policy</Link>
          <Link href="/terms">Terms of service</Link>
          <a href={COMPANY.whatsappLink}>{COMPANY.whatsappDisplay}</a>
          {COMPANY.email && <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>}
        </nav>
      </div>
      <p className={s.copy}>© {new Date().getFullYear()} {COMPANY.legalName}. All rights reserved.</p>
    </footer>
  );
}
