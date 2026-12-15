import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Feedback } from "@/lib/feedback";

type Value = Feedback["rating"];

const THUMBS = [
  {
    value: 1,
    name: "Good answer",
    Icon: ThumbsUp,
    pressed: "bg-success-bg text-success hover:bg-success-bg hover:text-success",
  },
  {
    value: -1,
    name: "Bad answer",
    Icon: ThumbsDown,
    pressed: "bg-card text-destructive hover:bg-card hover:text-destructive",
  },
] as const;

/** Thumbs up and down for one finished answer. A thumb shows as pressed once its rating is saved. */
export function Rating({ questionId }: { questionId: string }) {
  const [rating, setRating] = useState<Value | null>(null);
  const [failed, setFailed] = useState(false);
  // A ref, not a disabled button: disabling it would take the keyboard's focus away.
  const saving = useRef(false);

  async function rate(value: Value) {
    if (saving.current) return;
    setFailed(false);
    if (value === rating) return;
    saving.current = true;
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question_id: questionId, rating: value } satisfies Feedback),
      });
      if (response.ok) setRating(value);
      else setFailed(true);
    } catch {
      setFailed(true); // no network
    } finally {
      saving.current = false;
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {THUMBS.map(({ value, name, Icon, pressed }) => (
        <Button
          key={value}
          type="button"
          variant="ghost"
          size="icon"
          aria-label={name}
          aria-pressed={rating === value}
          onClick={() => rate(value)}
          className={rating === value ? pressed : "text-muted-foreground"}
        >
          <Icon className={rating === value ? "fill-current" : undefined} />
        </Button>
      ))}
      {failed && <p className="text-sm text-destructive">Your rating wasn&apos;t saved. Please try again.</p>}
    </div>
  );
}
