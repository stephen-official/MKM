import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Loader2, X } from "lucide-react";
import { api } from "../../api.js";
import { Button, Field, Modal, Select } from "../../components/ui/index.jsx";
import { WhatsAppIcon } from "../kitchens/WhatsAppIcon.jsx";
import { eventText } from "../sharedOrders/sharedOrders.js";
import { eventKey, notifyWorthy, orderName, statusLabel, updateHint, whatsappShareUrl } from "./purchasing.js";
import { groupMessage } from "./whatsappMessages.js";
import { LANGUAGES, saveLanguage, savedLanguage } from "../../whatsappLanguage.js";

const BASE = "/procurement/collaborative-purchase-orders";
const when = (value) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value));

/**
 * Send a WhatsApp update (Anand, 2026-11-21), from the round WhatsApp button next to Export (any order) or in an order's popup
 * (that order). Pick the order, tick what to tell (a summary of the order and/or any of its updates), check or edit the message,
 * and Send opens WhatsApp with it filled in; the admin picks the group there.
 * Round ticks, each choice says what it tells the group; the message can be edited; a language picker by the title remembers the
 * last choice (Anand, 2026-11-21). The message is Anand's wording (whatsappMessages.js) in the chosen language.
 */
/* Opened from a Notify card (Anand, 2026-11-23): `initialTicked` (eventKeys) are ticked, the summary off, both drop-downs closed;
   `onSent(keys)` hears which updates went out. */
export function WhatsAppComposer({ orders, initialOrderId, initialTicked = null, onSent, onClose }) {
  const sorted = useMemo(() => [...orders].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)), [orders]);
  const [orderId, setOrderId] = useState(initialOrderId || sorted[0]?._id || "");
  const [detail, setDetail] = useState(null); // the order with its history, or { error }
  const [summary, setSummary] = useState(!initialTicked);
  const [ticked, setTicked] = useState(initialTicked || []); // eventKey of the updates to include
  const [edited, setEdited] = useState(null); // the message as typed, once the admin changes it
  const [language, setLanguage] = useState(savedLanguage);
  const pickLanguage = (value) => { setLanguage(value); saveLanguage(value); setEdited(null); };

  useEffect(() => {
    if (!orderId) return undefined;
    let active = true;
    api.get(`${BASE}/${orderId}`)
      .then(({ data }) => { if (active) setDetail(data); })
      .catch(() => { if (active) setDetail({ error: "Could not load this order. Close and try again." }); });
    return () => { active = false; };
  }, [orderId]);

  const order = detail && !detail.error ? detail : null;
  // By time, oldest first (Anand, 2026-11-23): the lists read in the order things happened, as the message does.
  const updates = order ? [...(order.events || [])].filter(notifyWorthy).sort((a, b) => new Date(a.at) - new Date(b.at)) : [];
  const chosen = updates.filter((event) => ticked.includes(eventKey(event)));
  // Whole-order updates are always shown; updates about one kitchen sit in a drop-down, grouped by kitchen (Anand, 2026-11-23).
  const wholeOrder = updates.filter((event) => !event.godownId);
  const byKitchen = Object.entries(updates.filter((event) => event.godownId).reduce((groups, event) => {
    const name = event.godownId?.name || "Kitchen";
    return { ...groups, [name]: [...(groups[name] || []), event] };
  }, {})).sort(([, a], [, b]) => new Date(a[0].at) - new Date(b[0].at)); // each kitchen placed by its first update
  const kitchenCount = byKitchen.reduce((sum, [, events]) => sum + events.length, 0);
  const kitchenTicked = byKitchen.reduce((sum, [, events]) => sum + events.filter((event) => ticked.includes(eventKey(event))).length, 0);
  // Opened from a Notify card, both drop-downs start closed so the message shows straight away (Anand, 2026-11-23).
  const [kitchensOpen, setKitchensOpen] = useState(false);
  const [wholeOpen, setWholeOpen] = useState(!initialTicked);
  const wholeTicked = (summary ? 1 : 0) + wholeOrder.filter((event) => ticked.includes(eventKey(event))).length;
  const choice = (event) => (
    <li key={eventKey(event)}>
      <label className="wa-composer__tick">
        <input type="checkbox" checked={ticked.includes(eventKey(event))} onChange={() => toggle(eventKey(event))} />
        <span><strong>{eventText(event)}</strong><small>{updateHint(event)} · {when(event.at)}</small></span>
      </label>
    </li>
  );
  const message = edited ?? (order && (summary || chosen.length) ? groupMessage(order, { summary, events: chosen }, language) : "");
  const toggle = (key) => { setTicked((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key])); setEdited(null); };

  const send = () => {
    if (!message.trim()) return;
    window.open(whatsappShareUrl(message), "_blank", "noopener,noreferrer");
    onSent?.(chosen.map(eventKey));
    onClose();
  };

  return createPortal(
    <Modal title={(
      <span className="wa-title">
        WhatsApp update
        {/* A drop-down in the popup's top right corner (Anand, 2026-11-21). */}
        <span className="wa-lang">
          <Select value={language} aria-label="Message language" onChange={(e) => pickLanguage(e.target.value)}>
            {LANGUAGES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </span>
      </span>
    )} onClose={onClose} actions={(
      <>
        <Button variant="ghost" className="icon-tip icon-tip--up icon-accent icon-accent--no" aria-label="Cancel" data-tip="Cancel" onClick={onClose}><X size={18} aria-hidden="true" /></Button>
        <Button variant="ghost" className="icon-tip icon-tip--up icon-accent icon-accent--ok wa-send" aria-label="Send on WhatsApp" data-tip={message.trim() ? "Send on WhatsApp" : "Tick what to tell first"} disabled={!message.trim()} onClick={send}>
          <WhatsAppIcon size={20} />
        </Button>
      </>
    )}>
      <div className="wa-composer">
        {orders.length > 1 && (
          <Field label="1 · Which order">
            <Select value={orderId} aria-label="Which order" onChange={(e) => { setOrderId(e.target.value); setDetail(null); setTicked([]); setEdited(null); }}>
              {sorted.map((o) => <option key={o._id} value={o._id}>{orderName(o)} · {statusLabel(o)}</option>)}
            </Select>
          </Field>
        )}

        <fieldset className="wa-composer__what">
          <legend>{orders.length > 1 ? "2 · " : ""}What to tell</legend>
          {!detail ? <p className="po-hint" role="status"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading…</p>
            : detail.error ? <p className="pl-error" role="alert">{detail.error}</p> : (
              <>
                {/* Two drop-downs (Anand, 2026-11-23): the words bold and underlined with a chevron, like History; opened, the choices
                    sit along a line on the left. */}
                <button type="button" className="wa-composer__toggle" aria-expanded={wholeOpen} onClick={() => setWholeOpen(!wholeOpen)}>
                  <span>Whole order</span>
                  <ChevronDown size={16} aria-hidden="true" className={wholeOpen ? "wa-composer__chevron--open" : undefined} />
                  {wholeTicked > 0 && <small>{wholeTicked} ticked</small>}
                </button>
                {wholeOpen && <ul className="wa-composer__list wa-composer__drop">
                  <li>
                    <label className="wa-composer__tick">
                      <input type="checkbox" checked={summary} onChange={() => { setSummary(!summary); setEdited(null); }} />
                      <span><strong>Order summary</strong><small>Explains the whole order: when it is needed, where it stands, and what each kitchen gets.</small></span>
                    </label>
                  </li>
                  {wholeOrder.map(choice)}
                </ul>}

                <button type="button" className="wa-composer__toggle" aria-expanded={kitchensOpen} disabled={!kitchenCount} onClick={() => setKitchensOpen(!kitchensOpen)}>
                  <span>Kitchen updates</span>
                  <ChevronDown size={16} aria-hidden="true" className={kitchensOpen ? "wa-composer__chevron--open" : undefined} />
                  <small>{kitchenCount ? `${kitchenCount} ${kitchenCount === 1 ? "update" : "updates"}${kitchenTicked ? ` · ${kitchenTicked} ticked` : ""}` : "none yet"}</small>
                </button>
                {kitchensOpen && byKitchen.map(([name, events]) => (
                  <section key={name} className="wa-composer__kitchen wa-composer__drop" aria-label={name}>
                    <p className="wa-composer__kitchen-name">{name}</p>
                    <ul className="wa-composer__list">{events.map(choice)}</ul>
                  </section>
                ))}
              </>
            )}
        </fieldset>

        <Field label={<span className="wa-composer__label"><span>{orders.length > 1 ? "3 · " : ""}Message</span><em>edit as you prefer</em></span>}>
          <textarea rows={7} value={message} placeholder="Tick what to tell, and the message is written here." onChange={(e) => setEdited(e.target.value)} />
        </Field>
        {edited !== null && <button type="button" className="wa-composer__reset" onClick={() => setEdited(null)}>Write it again from the ticks</button>}
      </div>
    </Modal>,
    document.body
  );
}
