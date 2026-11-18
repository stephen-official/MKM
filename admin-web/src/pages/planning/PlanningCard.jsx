import { ORDER_STEPS } from "./planning.js";

/** Open to join → Needs approval → Ordered → On the way → Delivered, with the current step lit and named underneath. */
export function StepTracker({ step, caption }) {
  return (
    <div className="pl-steps">
      <ol className="pl-steps__track" aria-label={`Status: ${ORDER_STEPS[step]}`}>
        {ORDER_STEPS.map((label, index) => (
          <li key={label} className={index < step ? "is-done" : index === step ? "is-current" : ""} title={label}>
            <span className="pl-steps__dot" aria-hidden="true" />
            <span className="sr-only">{label}{index === step ? " (now)" : ""}</span>
          </li>
        ))}
      </ol>
      <span className={`pl-steps__caption pl-steps__caption--${step}`}>{caption}</span>
    </div>
  );
}
