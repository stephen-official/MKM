import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import { WhatsAppIcon } from "../kitchens/WhatsAppIcon.jsx";
import { api } from "../../api.js";
import { useKitchenRefetch } from "../../kitchenScope.js";
import { useToast } from "../../useToast.js";
import { Button, Card, EmptyState, ErrorState, LoadingState, Tabs } from "../../components/ui/index.jsx";
import TableExport from "../../components/TableExport.jsx";
import { formatDateTime } from "../../businessTime.js";
import { whatsappLink } from "../kitchens/kitchenUsers.js";
import { KINDS, STATUS_TONE, actionWords, canAcknowledge, canAnswer, exportColumns, filterIssues, itemsText, kitchenMessage, lookedAtText, metaOf, sentStep, sentText, statusLabel, titleOf, waitingCount, whatsappLabel, whatsappStage } from "./issuesList.js";
import "./issues.css";

const errorOf = (error, fallback) => error?.response?.data?.message || fallback;
const ANSWER_MAX = 500; // backend ANSWER_MAX
const openPhoto = (url) => window.open(url, "_blank", "noopener");

/** One issue: what was reported, who picked it up, the answer, and the two steps the super admin can take. */
function IssueCard({ issue, onChanged }) {
  const { showToast } = useToast();
  const words = actionWords(issue.kind);
  const [answering, setAnswering] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (path, body, done) => {
    if (busy) return;
    setBusy(true);
    try {
      await api.post(`/issues/${issue._id}/${path}`, body);
      showToast(done, "success");
      setAnswering(false);
      setText("");
    } catch (error) {
      // 409: someone else got there first. Show their words and reload so the card is true.
      showToast(errorOf(error, "That did not work. Try again."), "error");
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  // Record the tap first (who, when), then open WhatsApp with the message ready. The window opens at the tap so it is not blocked.
  const tellKitchen = async () => {
    if (busy) return;
    setBusy(true);
    const win = window.open("", "_blank");
    try {
      await api.post(`/issues/${issue._id}/whatsapp`, { stage: whatsappStage(issue) });
      const url = whatsappLink(issue.raisedByPhone, kitchenMessage(issue));
      if (win) { win.opener = null; win.location.href = url; } else window.location.assign(url);
    } catch (error) {
      if (win) win.close();
      showToast(errorOf(error, "Could not open WhatsApp. Try again."), "error");
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  const sent = sentStep(issue);
  const items = itemsText(issue);
  return (
    <li className={`kg-glass iss-card${issue.status === "open" ? " kg-glass--rose" : ""}`}>
      <div className="iss-card__head">
        <div>
          <strong className="iss-card__title">{titleOf(issue)}</strong>
          <small className="iss-card__meta">{metaOf(issue)}</small>
        </div>
        <span className={`kg-pill kg-pill--${STATUS_TONE[issue.status]}`}>{statusLabel(issue.kind, issue.status)}</span>
      </div>
      <p className="iss-card__note">{issue.note}</p>
      {items && <p className="iss-card__items"><span>{issue.kind === "damaged_stock" ? "Damaged" : "Items"}:</span> {items}</p>}
      {issue.photoUrl && <div><Button size="sm" variant="dark" onClick={() => openPhoto(issue.photoUrl)}><ExternalLink size={14} aria-hidden="true" /> Open the photo</Button></div>}
      {lookedAtText(issue) && <p className="iss-card__looked">{lookedAtText(issue)}</p>}
      {issue.answer && (
        <div className="iss-card__answer">
          <small>{issue.kind === "equipment" ? "Completed" : "Answered"} by {issue.answer.by || "the office"} · {formatDateTime(issue.answer.at)}</small>
          <p>{issue.answer.text}</p>
        </div>
      )}

      {sent ? <p className="iss-card__sent">{sentText(sent)}</p> : (
        <div><Button size="sm" variant="ghost" disabled={busy || !issue.raisedByPhone} onClick={tellKitchen} title={issue.raisedByPhone ? "Open WhatsApp with the message ready" : `${issue.raisedBy || "This person"} has no WhatsApp number. Add one on the Users page.`}>
          <WhatsAppIcon size={15} /> {whatsappLabel(issue)}
        </Button></div>
      )}

      {canAnswer(issue) && (answering ? (
        <form className="iss-card__form" onSubmit={(event) => { event.preventDefault(); run("answer", { answer: text.trim() }, issue.kind === "equipment" ? "Marked completed. The kitchen can read what was done." : "Answer sent to the kitchen"); }}>
          <label htmlFor={`answer-${issue._id}`}>{words.prompt}<small>{words.note}</small></label>
          <textarea id={`answer-${issue._id}`} rows={3} maxLength={ANSWER_MAX} autoFocus value={text} placeholder={words.placeholder} onChange={(e) => setText(e.target.value)} />
          <div className="iss-card__actions">
            <small>{text.length}/{ANSWER_MAX}</small>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { setAnswering(false); setText(""); }}>Cancel</Button>
            <Button type="submit" size="sm" disabled={busy || !text.trim()}>{busy ? "Sending…" : words.send}</Button>
          </div>
        </form>
      ) : (
        <div className="iss-card__actions">
          {canAcknowledge(issue) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run("acknowledge", {}, issue.kind === "equipment" ? "Marked as in progress" : "Marked as being looked at")}>{words.look}</Button>}
          <Button size="sm" disabled={busy} onClick={() => setAnswering(true)}><CheckCircle2 size={14} aria-hidden="true" /> {words.answer}</Button>
        </div>
      ))}
    </li>
  );
}

/** Issues › one kind (damaged stock, messages, equipment repairs): every issue as a card, "Everything" or "Needs handling". Super admin. */
export function IssuesPanel({ kind }) {
  const { showToast } = useToast();
  const [issues, setIssues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [show, setShow] = useState("waiting");
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const { data } = await api.get("/issues", { params: { kind, status: "all" } });
      if (mine !== latest.current) return;
      setIssues(Array.isArray(data) ? data : []);
      setLoadError("");
    } catch (error) {
      if (mine !== latest.current) return;
      const message = errorOf(error, "Could not load the issues.");
      setLoadError(message);
      showToast(message, "error");
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [kind, showToast]);
  useEffect(() => { setLoading(true); load(); }, [load]);
  useKitchenRefetch(load);

  const waiting = waitingCount(issues);
  const list = filterIssues(issues, show);
  const info = KINDS[kind];
  return (
    <Card>
      <div className="iss-head">
        <div>
          <h3>{info.label}</h3>
          <p>{waiting === 0 ? "Nothing is waiting on the office." : `${waiting} ${waiting === 1 ? "issue is" : "issues are"} waiting on the office.`}</p>
        </div>
        <div className="iss-head__tools">
          <TableExport name={info.label} columns={exportColumns(kind)} rows={list} disabled={list.length === 0} filters={[{ label: "Show", value: show === "waiting" ? "Needs handling" : "" }]} />
          <Tabs label="Filter" value={show} onChange={setShow} items={[{ value: "waiting", label: "Needs handling", count: waiting || undefined }, { value: "all", label: "Everything", count: issues.length || undefined }]} />
        </div>
      </div>
      {loadError && !issues.length ? <ErrorState message={loadError} onRetry={() => { setLoading(true); load(); }} />
        : loading && !issues.length ? <LoadingState label="Loading…" />
        : list.length === 0 ? <EmptyState title={show === "waiting" ? "Nothing is waiting on the office" : "Nothing here yet"}>{info.empty}</EmptyState>
        : <ul className="iss-cards" aria-label={info.label}>{list.map((issue) => <IssueCard key={issue._id} issue={issue} onChanged={load} />)}</ul>}
    </Card>
  );
}
