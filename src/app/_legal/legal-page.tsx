import type { ReactNode } from "react";
import { COMPANY, LAST_UPDATED } from "./company";
import { SiteHeader, SiteFooter } from "../_brand/site-chrome";
import s from "./legal.module.css";

export function Contact() {
  return (
    <>
      {COMPANY.email && (
        <>
          Email: <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a>
          <br />
        </>
      )}
      WhatsApp: <a href={COMPANY.whatsappLink}>{COMPANY.whatsappDisplay}</a>
      {COMPANY.address && (
        <>
          <br />
          Address: {COMPANY.address}
        </>
      )}
    </>
  );
}

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className={s.main}>
        <article className={s.article}>
          <h1 className={s.title}>{title}</h1>
          <p className={s.updated}>Last updated {LAST_UPDATED}</p>
          <div className={s.prose}>{children}</div>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
