import type { ReactNode } from "react";
import Link from "next/link";
import { COMPANY, LAST_UPDATED } from "./company";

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
    <main style={{ padding: "40px 20px", maxWidth: 720, margin: "0 auto", fontFamily: "sans-serif", lineHeight: 1.6 }}>
      <p style={{ margin: 0 }}>
        <Link href="/">← {COMPANY.brand}</Link>
      </p>
      <h1>{title}</h1>
      <p style={{ color: "#6b5d50" }}>Last updated: {LAST_UPDATED}</p>
      {children}
      <hr style={{ margin: "32px 0" }} />
      <p style={{ color: "#6b5d50", fontSize: 14 }}>
        {COMPANY.brand} is operated by {COMPANY.legalName}. <Link href="/privacy">Privacy</Link> ·{" "}
        <Link href="/terms">Terms</Link>
      </p>
    </main>
  );
}
