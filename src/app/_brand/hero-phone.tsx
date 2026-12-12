import type { CSSProperties } from "react";
import chat from "./chat.module.css";
import s from "./hero-phone.module.css";
import { LogoMark } from "./logo";

const at = (seconds: number) => ({ "--t": seconds }) as CSSProperties;

/**
 * The vendor's side of one order, using the bot's real wording: the alert, the
 * tap on Start preparing, a rider being called, a rider accepting. It plays once
 * on load and holds on the finished state. With reduced motion it simply starts finished.
 */
export function HeroPhone() {
  return (
    <div className={s.stage}>
      <p className="sr-only">
        Example: a customer pays for two chicken shawarma and a zobo. The vendor&apos;s phone shows the order with a Start
        preparing button. One tap tells the customer, calls a rider, and the rider accepts.
      </p>

      <div className={s.hang} aria-hidden="true">
        <svg className={s.handle} viewBox="0 0 220 120" fill="none">
          <path d="M18 116V84C18 38 56 12 110 12s92 26 92 72v32" stroke="#F6A821" strokeWidth="18" strokeLinecap="round" />
        </svg>

        <div className={s.phone}>
          <div className={s.screen}>
            <div className={s.header}>
              <span className={s.avatar}>
                <LogoMark tone="forest" className={s.avatarMark} title="" />
              </span>
              <span>
                <span className={s.name}>Mama Tolu&apos;s Kitchen</span>
                <span className={s.status}>Your shop, admin chat</span>
              </span>
            </div>

            <div className={s.body}>
              <span className={s.day}>Today</span>

              <div className={`${chat.bubble} ${chat.in} ${s.msg}`} style={at(0.7)}>
                <span className={chat.strong}>🔔 New paid order #214 from Tolu</span>
                {"\n🚚 Deliver to: 12 Allen Avenue, Ikeja\n2x Chicken shawarma, 1x Zobo\nTotal: ₦8,200\n\n"}
                Tap below when you start cooking. We&apos;ll call a rider for you then. 🛵
                <span className={`${chat.action} ${s.press}`} style={at(2.9)}>
                  🍳 Start preparing
                </span>
                <span className={chat.time}>1:07 pm</span>
              </div>

              <div className={`${chat.bubble} ${chat.out} ${s.msg}`} style={at(3.3)}>
                🍳 Start preparing
                <span className={chat.time}>
                  1:07 pm<span className={chat.read}>✓✓</span>
                </span>
              </div>

              <div className={`${chat.bubble} ${chat.in} ${s.msg}`} style={at(4.3)}>
                👨‍🍳 Order #214 is being prepared (customer told).
                {"\n\n🛵 Sent order #214 to 3 riders. We'll message you when one accepts."}
                <span className={chat.time}>1:07 pm</span>
              </div>

              <div className={`${chat.bubble} ${chat.in} ${s.msg}`} style={at(6.2)}>
                🛵 Musa (+234 80• ••• ••12) accepted order #214 and is on the way to collect it.
                <span className={chat.time}>1:09 pm</span>
              </div>
            </div>

            <div className={s.compose}>
              <span className={s.field}>Type a message</span>
            </div>
          </div>
        </div>

        <div className={s.tag} style={at(7.1)}>
          <span className={s.tagHole} />
          <span className={s.tagText}>
            <span className={s.tagLabel}>Paid</span>
            <span className={s.tagAmount}>₦8,200</span>
          </span>
        </div>
      </div>
    </div>
  );
}
