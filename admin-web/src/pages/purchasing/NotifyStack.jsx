import { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { WhatsAppIcon } from "../kitchens/WhatsAppIcon.jsx";
import { savedLanguage } from "../../whatsappLanguage.js";
import { eventKey, updatePurpose } from "./purchasing.js";
import { groupMessage } from "./whatsappMessages.js";

const when = (value) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value));

/**
 * The Notify box at the top of the order popup (Anand, 2026-11-23): each status change waiting to be shared is a WhatsApp message
 * card showing what it will send, newest on top, stacked behind one another like iPhone notifications. The chevron fans the
 * stack out into a list and tucks it back. Notify opens the WhatsApp update popup with that update ticked and the message ready;
 * sending it there removes the card. ✕ cancels one card, "Clear all" all of them; nothing else removes them.
 */
export function NotifyStack({ order, pending, onNotify, onCancel }) {
  const [open, setOpen] = useState(false);
  const cards = [...pending].reverse(); // newest first
  const language = savedLanguage();
  const shown = open ? cards : cards.slice(0, 1);

  return (
    <section className={`po-stack${open ? " po-stack--open" : ""}`} aria-label="Notify">
      <div className="po-stack__head">
        <button type="button" className="po-stack__toggle" aria-expanded={open} disabled={cards.length < 2} onClick={() => setOpen(!open)}>
          <WhatsAppIcon size={16} />
          <span>Notify</span>
          <span className="po-notify__count">{cards.length}</span>
          {cards.length > 1 && <ChevronDown size={16} aria-hidden="true" className={open ? "wa-composer__chevron--open" : undefined} />}
        </button>
        <button type="button" className="po-notify__clear" onClick={() => onCancel(pending.map(eventKey))}>Clear all</button>
      </div>
      <div className="po-stack__cards" data-behind={open ? 0 : Math.min(cards.length - 1, 2)}>
        {shown.map((event) => (
          <article key={eventKey(event)} className="po-stack__card">
            <header>
              <span><WhatsAppIcon size={14} /> WhatsApp · {when(event.at)} · <u className="po-stack__purpose">{updatePurpose(event)}</u></span>
              <button type="button" className="po-stack__cancel" aria-label="Cancel this message" title="Cancel this message" onClick={() => onCancel([eventKey(event)])}><X size={14} aria-hidden="true" /></button>
            </header>
            <p className="po-stack__text">{groupMessage(order, { events: [event] }, language)}</p>
            <button type="button" className="po-notify__button" onClick={() => onNotify(eventKey(event))}><WhatsAppIcon size={16} /> Notify</button>
          </article>
        ))}
      </div>
    </section>
  );
}
