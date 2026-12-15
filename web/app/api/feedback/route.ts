// POST /api/feedback (architecture §5). The handler and its edge live in lib/; this stays thin.
export const POST: (request: Request) => Promise<Response> = async () => {
  throw new Error("not implemented");
};
