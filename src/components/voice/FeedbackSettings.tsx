import SelectField from "@/components/shared/SelectField";
import type { FeedbackDelivery, FeedbackLevel } from "@/domains/speech/FeedbackService";
import { FEEDBACK_DELIVERY_OPTIONS, FEEDBACK_LEVEL_OPTIONS } from "./options";

type Props = {
  feedbackLevel: FeedbackLevel;
  feedbackDelivery: FeedbackDelivery;
  speechOutputSupported: boolean;
  onFeedbackLevelChange: (value: FeedbackLevel) => void;
  onFeedbackDeliveryChange: (value: FeedbackDelivery) => void;
};

export default function FeedbackSettings({
  feedbackLevel, feedbackDelivery, speechOutputSupported, onFeedbackLevelChange, onFeedbackDeliveryChange
}: Props) {
  return (
    <>
      <SelectField id="feedback-level" label="Feedback level" value={feedbackLevel} options={FEEDBACK_LEVEL_OPTIONS} onChange={onFeedbackLevelChange} />
      <SelectField
        id="feedback-delivery"
        label="Feedback delivery"
        value={feedbackDelivery}
        options={FEEDBACK_DELIVERY_OPTIONS}
        onChange={onFeedbackDeliveryChange}
        describedBy="feedback-delivery-help"
      />
      <p id="feedback-delivery-help" className="quiet-copy">Off disables both. ARIA uses your screen reader; it may not speak when the browser is in the background. Web Speech uses the browser&apos;s built-in voice.</p>
      {feedbackDelivery === "web-speech" && !speechOutputSupported && (
        <p className="quiet-copy">The browser&apos;s voice is unavailable. Choose a screen reader or another browser for feedback.</p>
      )}
    </>
  );
}
