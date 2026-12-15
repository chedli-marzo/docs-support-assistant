// POST /api/feedback: the request check, and the handler around it (architecture §5).

/** One rating, as the page sends it: 1 is thumbs up and -1 is thumbs down. */
export type Feedback = { question_id: string; rating: 1 | -1 };

/** Saves a rating on its question. False when no question has that id. */
export type Rate = (feedback: Feedback) => Promise<boolean>;

export const handleFeedback: (request: Request, rate: Rate) => Promise<Response> = async () => {
  throw new Error("not implemented");
};
