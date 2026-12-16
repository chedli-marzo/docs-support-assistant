// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import Home from "@/app/page";
import { TEXTS } from "@/lib/ask";

type Part = { type: string; [key: string]: unknown };

const QUESTION = "How do I retry a failed node?";
const ANSWER = "Turn on Retry On Fail in the node's settings.";
const ID = "77d4dee0-6c11-4a64-83bd-01897b31c5e6";
const SOURCES: Part[] = [
  {
    type: "source-url",
    sourceId: "1",
    url: "https://docs.n8n.io/flow-logic/error-handling/#retry",
    title: "Error handling > Retry",
  },
  {
    type: "source-url",
    sourceId: "2",
    url: "https://docs.n8n.io/workflows/settings/#retry-on-fail",
    title: "Settings > Retry On Fail",
  },
];

const encoder = new TextEncoder();
const event = (data: string) => encoder.encode(`data: ${data}\n\n`);

/** A /api/ask stream response that the test feeds one part at a time. */
function openStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  return {
    response: new Response(body, {
      headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
    }),
    send: (part: Part) => controller.enqueue(event(JSON.stringify(part))),
    end: () => {
      controller.enqueue(event("[DONE]"));
      controller.close();
    },
  };
}

/** A whole /api/ask stream response. */
function streamOf(parts: Part[]) {
  const stream = openStream();
  parts.forEach(stream.send);
  stream.end();
  return stream.response;
}

/** The parts of a finished answer, as /api/ask streams them. */
function answer(text: string, sources = SOURCES, id = ID): Part[] {
  return [
    { type: "start", messageId: id, messageMetadata: { question_id: id } },
    { type: "text-start", id: "answer" },
    { type: "text-delta", id: "answer", delta: text },
    { type: "text-end", id: "answer" },
    ...sources,
    { type: "finish" },
  ];
}

/** Stubs fetch to answer each request with the next response. */
function stubFetch(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const box = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Your question" });
const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Ask" });

/** Types a question into the box, replacing what is there, and sends it. */
async function send(user: UserEvent, question: string) {
  await user.clear(box());
  await user.type(box(), question);
  await user.click(button());
}

/** Waits until the page can send again, which means the last answer has finished. */
async function untilReady(user: UserEvent) {
  await user.type(box(), "next");
  await waitFor(() => expect(button().disabled).toBe(false));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("home page shows the assistant's name", () => {
  render(<Home />);
  expect(
    screen.getByRole("heading", { name: "n8n Docs Assistant" }),
  ).toBeDefined();
});

// AC1
test("chat page sends only the question", async () => {
  const fetch = stubFetch(streamOf(answer(ANSWER)), streamOf(answer(ANSWER)));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await screen.findByText(ANSWER);
  await untilReady(user);
  await send(user, "How long between tries?");
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));

  // No message history: the second request holds the second question alone.
  const bodies = fetch.mock.calls.map(([url, init]) => {
    expect(url).toBe("/api/ask");
    expect(init?.method).toBe("POST");
    return JSON.parse(String(init?.body));
  });
  expect(bodies).toEqual([{ question: QUESTION }, { question: "How long between tries?" }]);
});

test("chat page streams the answer as it arrives", async () => {
  const stream = openStream();
  stubFetch(stream.response);
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  stream.send({ type: "start", messageId: ID, messageMetadata: { question_id: ID } });
  stream.send({ type: "text-start", id: "answer" });
  stream.send({ type: "text-delta", id: "answer", delta: "Turn on Retry On Fail" });

  // The stream is still open.
  expect(await screen.findByText("Turn on Retry On Fail")).toBeDefined();

  stream.send({ type: "text-delta", id: "answer", delta: " in the node's settings." });
  stream.send({ type: "text-end", id: "answer" });
  stream.send({ type: "finish" });
  stream.end();
  expect(await screen.findByText(ANSWER)).toBeDefined();
});

test("send is disabled while streaming and for a blank question", async () => {
  const stream = openStream();
  stubFetch(stream.response);
  const user = userEvent.setup();
  render(<Home />);

  expect(box().maxLength).toBe(1000);
  expect(button().disabled).toBe(true);
  await user.type(box(), "   ");
  expect(button().disabled).toBe(true);

  await send(user, QUESTION);
  stream.send({ type: "start", messageId: ID, messageMetadata: { question_id: ID } });
  // A question typed while the answer streams still can't be sent.
  await user.type(box(), "How long between tries?");
  expect(button().disabled).toBe(true);

  for (const part of answer(ANSWER).slice(1)) stream.send(part);
  stream.end();
  await waitFor(() => expect(button().disabled).toBe(false));
});

test("chat page trims the question before sending it", async () => {
  const fetch = stubFetch(streamOf(answer(ANSWER)));
  const user = userEvent.setup();
  render(<Home />);

  await user.click(box());
  await user.paste(`\n ${QUESTION}\n\n`);
  await user.click(button());
  await screen.findByText(ANSWER);

  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ question: QUESTION });
});

test("Enter sends the question and Shift+Enter adds a line", async () => {
  const stream = openStream();
  const fetch = stubFetch(stream.response);
  const user = userEvent.setup();
  render(<Home />);

  // A blank question can't be sent with Enter either.
  await user.type(box(), "{Enter}");
  expect(box().value).toBe("");
  expect(fetch).not.toHaveBeenCalled();

  await user.type(box(), "My node fails.{Shift>}{Enter}{/Shift}How do I retry it?");
  expect(box().value).toBe("My node fails.\nHow do I retry it?");
  // Enter that picks a word in an input method (IME) is not a send.
  fireEvent.keyDown(box(), { key: "Enter", isComposing: true });
  expect(box().value).toBe("My node fails.\nHow do I retry it?");
  expect(fetch).not.toHaveBeenCalled();

  await user.type(box(), "{Enter}");
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({
    question: "My node fails.\nHow do I retry it?",
  });

  // While the answer streams, Enter sends nothing and keeps the text.
  await user.type(box(), "And then?{Enter}");
  expect(box().value).toBe("And then?");
  expect(fetch).toHaveBeenCalledTimes(1);
});

// AC2
test("chat page shows each source as a link to its heading", async () => {
  stubFetch(streamOf(answer(ANSWER)));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  const list = await screen.findByRole("list", { name: "Sources" });
  const links = within(list)
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
  expect(links).toEqual([
    ["Error handling > Retry", "https://docs.n8n.io/flow-logic/error-handling/#retry"],
    ["Settings > Retry On Fail", "https://docs.n8n.io/workflows/settings/#retry-on-fail"],
  ]);
});

test("chat page shows no sources list without sources", async () => {
  stubFetch(streamOf(answer(ANSWER, [])));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await screen.findByText(ANSWER);
  await untilReady(user);
  expect(screen.queryByRole("list", { name: "Sources" })).toBeNull();
});

test("chat page shows the error and lets the asker retry", async () => {
  const fetch = stubFetch(
    Response.json({ error: TEXTS.badRequest }, { status: 400 }),
    streamOf([
      { type: "start", messageId: ID, messageMetadata: { question_id: ID } },
      { type: "text-start", id: "answer" },
      { type: "text-delta", id: "answer", delta: "Turn on" },
      { type: "error", errorText: TEXTS.stoppedEarly },
    ]),
    streamOf(answer(ANSWER)),
  );
  const user = userEvent.setup();
  render(<Home />);

  // A JSON error body shows its `error` text.
  await send(user, QUESTION);
  expect((await screen.findByRole("alert")).textContent).toBe(TEXTS.badRequest);

  // An `error` part shows its `errorText`.
  await send(user, QUESTION);
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toBe(TEXTS.stoppedEarly),
  );

  // A third send works, and the error goes away.
  await send(user, QUESTION);
  expect(await screen.findByText(ANSWER)).toBeDefined();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(3);
});

// Spec 045: the design system. The tests above are spec 012's, and stay as they were.

/** The element a shadcn/ui component renders, by its data-slot name. */
const slot = (name: string) => document.querySelector(`[data-slot="${name}"]`);

/** The counter under the question box, which describes the box to screen readers. */
const count = () => document.getElementById(box().getAttribute("aria-describedby") ?? "")?.textContent;

const LOADING = "Loading the answer";

// Spec 045, AC2
test("chat page is built from the design system's components", async () => {
  stubFetch(streamOf(answer(ANSWER)), Response.json({ error: TEXTS.upstream }, { status: 502 }));
  const user = userEvent.setup();
  render(<Home />);

  expect(slot("label")?.textContent).toBe("Your question");
  expect(box().dataset.slot).toBe("textarea");
  expect(button().dataset.slot).toBe("button");

  // The answer and its sources share one card, and each source link is a badge.
  await send(user, QUESTION);
  const card = (await screen.findByText(ANSWER)).closest<HTMLElement>('[data-slot="card"]');
  expect(card).not.toBeNull();
  await within(card!).findByRole("list", { name: "Sources" });
  expect(within(card!).getAllByRole("link").map((link) => link.dataset.slot)).toEqual(["badge", "badge"]);

  await untilReady(user);
  await send(user, QUESTION);
  expect((await screen.findByRole("alert")).dataset.slot).toBe("alert");
});

// Spec 045, AC3
test("counter shows the characters typed out of 1,000", async () => {
  const user = userEvent.setup();
  render(<Home />);
  expect(count()).toBe("0 / 1,000");

  // Spaces count too, as they do for the box's maxLength.
  await user.type(box(), `${QUESTION} `);
  expect(count()).toBe("30 / 1,000");
});

test("counter stops at 1,000 when a longer text is pasted", async () => {
  const user = userEvent.setup();
  render(<Home />);

  await user.click(box());
  await user.paste("a".repeat(1200));
  expect(box().value).toHaveLength(1000);
  expect(count()).toBe("1,000 / 1,000");
});

test("counter goes back to 0 after sending", async () => {
  stubFetch(streamOf(answer(ANSWER)));
  const user = userEvent.setup();
  render(<Home />);

  await user.type(box(), QUESTION);
  expect(count()).toBe("29 / 1,000");
  await user.click(button());
  expect(count()).toBe("0 / 1,000");
});

// Spec 045, AC4
test("skeleton shows until the answer's first word", async () => {
  const stream = openStream();
  stubFetch(stream.response);
  const user = userEvent.setup();
  render(<Home />);
  expect(slot("skeleton")).toBeNull();

  await send(user, QUESTION);
  expect(await screen.findByText(LOADING)).toBeDefined();
  expect(slot("skeleton")).not.toBeNull();

  // The answer has started, but holds no word yet. Nothing on the page shows that this part
  // has arrived, so the test gives it a moment.
  stream.send({ type: "start", messageId: ID, messageMetadata: { question_id: ID } });
  stream.send({ type: "text-start", id: "answer" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.getByText(LOADING)).toBeDefined();
  // The skeleton's card is the only one: the empty answer has none.
  expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(1);

  stream.send({ type: "text-delta", id: "answer", delta: "Turn" });
  expect(await screen.findByText("Turn")).toBeDefined();
  expect(screen.queryByText(LOADING)).toBeNull();
  expect(slot("skeleton")).toBeNull();
});

test("an error replaces the skeleton and leaves no empty answer", async () => {
  const stream = openStream();
  stubFetch(stream.response);
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  expect(await screen.findByText(LOADING)).toBeDefined();
  stream.send({ type: "start", messageId: ID, messageMetadata: { question_id: ID } });
  stream.send({ type: "text-start", id: "answer" });
  stream.send({ type: "error", errorText: TEXTS.stoppedEarly });

  expect((await screen.findByRole("alert")).textContent).toBe(TEXTS.stoppedEarly);
  expect(screen.queryByText(LOADING)).toBeNull();
  expect(slot("card")).toBeNull();
});

// Spec 045, AC9. jsdom has no layout, so the box's place at the bottom is checked in a browser.
test("sending a question scrolls the conversation back to its newest message", async () => {
  stubFetch(streamOf(answer(ANSWER)));
  const user = userEvent.setup();
  render(<Home />);
  const conversation = screen.getByRole("region", { name: "Conversation" });
  // The area is laid out from its bottom up: 0 is the newest message, and older ones are below 0.
  conversation.scrollTop = -400;

  await user.type(box(), QUESTION);
  expect(conversation.scrollTop).toBe(-400);
  await user.click(button());
  expect(conversation.scrollTop).toBe(0);
  expect(conversation.contains(await screen.findByText(ANSWER))).toBe(true);
  expect(conversation.contains(box())).toBe(false);
});

// Spec 013: the "I don't know" state. The page knows it by its missing sources, never by its text.

const REPLY = "I don't know. I couldn't find an answer to this in the docs.";

// Two answers on one page need two ids: useChat replaces a message that has the same one.
const NEXT_ID = "f11823cd-ebbc-4e2b-8287-b5eb20adafc7";

/** The warning that holds this text, or null. */
const warning = (text: string) => screen.getByText(text).closest<HTMLElement>('[data-slot="alert"].bg-warning-bg');

// Spec 013, AC6
test('chat page shows "I don\'t know" as a warning without sources', async () => {
  const stream = openStream();
  const fetch = stubFetch(stream.response, streamOf(answer(ANSWER, SOURCES, NEXT_ID)));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  const parts = answer(REPLY, []);
  for (const part of parts.slice(0, -1)) stream.send(part);
  // Sources may still come until the stream ends, so it looks like any answer.
  await screen.findByText(REPLY);
  expect(warning(REPLY)).toBeNull();

  stream.send(parts.at(-1)!);
  stream.end();
  await waitFor(() => expect(warning(REPLY)).not.toBeNull());
  expect(screen.queryByRole("list", { name: "Sources" })).toBeNull();
  expect(slot("card")).toBeNull();
  // Read out like an answer, not as an urgent alert.
  expect(screen.queryByRole("alert")).toBeNull();

  // The asker can ask again, and the warning stays on the first reply only.
  await send(user, "How long between tries?");
  await screen.findByText(ANSWER);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(warning(REPLY)).not.toBeNull();
});

test('an answer with sources is not shown as "I don\'t know"', async () => {
  const stream = openStream();
  stubFetch(stream.response);
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  // The text is complete, and its sources haven't arrived yet.
  const [start, textStart, delta, textEnd, ...rest] = answer(REPLY);
  for (const part of [start, textStart, delta, textEnd]) stream.send(part);
  await screen.findByText(REPLY);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(warning(REPLY)).toBeNull();

  for (const part of rest) stream.send(part);
  stream.end();
  await screen.findByRole("list", { name: "Sources" });
  await untilReady(user);
  expect(warning(REPLY)).toBeNull();
});

test('an answer that stopped early is not shown as "I don\'t know"', async () => {
  stubFetch(
    streamOf([...answer("Turn on", []).slice(0, 3), { type: "error", errorText: TEXTS.stoppedEarly }]),
    streamOf(answer(ANSWER, SOURCES, NEXT_ID)),
  );
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await screen.findByRole("alert");
  expect(warning("Turn on")).toBeNull();

  // Still not, once the next answer has come and the error has gone.
  await send(user, "How long between tries?");
  await screen.findByRole("list", { name: "Sources" });
  await untilReady(user);
  expect(warning("Turn on")).toBeNull();
});

// Spec 014: the thumbs under each answer.

const GOOD = "Good answer";
const BAD = "Bad answer";
const NOT_SAVED = "Your rating wasn't saved. Please try again.";

/** The nth answer's thumb with this name. It waits for it, since thumbs show once the answer has finished. */
async function thumb(name: string, nth = 0) {
  await waitFor(() => expect(screen.queryAllByRole("button", { name }).length).toBeGreaterThan(nth));
  return screen.getAllByRole("button", { name })[nth];
}

/** Which of the nth answer's thumbs are pressed, up first. */
const pressed = (nth = 0) =>
  [GOOD, BAD].map((name) => screen.getAllByRole("button", { name })[nth].getAttribute("aria-pressed") === "true");

/** Every rating sent, in order. */
const ratings = (fetch: ReturnType<typeof stubFetch>) =>
  fetch.mock.calls
    .filter(([url]) => url === "/api/feedback")
    .map(([, init]) => {
      expect(init?.method).toBe("POST");
      return JSON.parse(String(init?.body));
    });

const saved = () => new Response(null, { status: 204 });

// Spec 014, AC1
test("thumbs show under a finished answer", async () => {
  stubFetch(streamOf(answer(ANSWER)));
  const user = userEvent.setup();
  render(<Home />);
  expect(screen.queryByRole("button", { name: GOOD })).toBeNull();

  await send(user, QUESTION);
  const up = await thumb(GOOD);
  expect(pressed()).toEqual([false, false]);
  // Under the answer, not above it.
  expect(screen.getByText(ANSWER).compareDocumentPosition(up)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test('thumbs show under an "I don\'t know"', async () => {
  const fetch = stubFetch(streamOf(answer(REPLY, [])), saved());
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await user.click(await thumb(BAD));
  await waitFor(() => expect(pressed()).toEqual([false, true]));
  expect(warning(REPLY)).not.toBeNull();
  expect(ratings(fetch)).toEqual([{ question_id: ID, rating: -1 }]);
});

test("no thumbs while an answer streams or after it stopped early", async () => {
  const stream = openStream();
  stubFetch(stream.response, streamOf(answer(ANSWER, SOURCES, NEXT_ID)));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  // The whole text and its sources are there, but the row isn't saved yet.
  for (const part of answer("Turn on").slice(0, -1)) stream.send(part);
  await screen.findByRole("list", { name: "Sources" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByRole("button", { name: GOOD })).toBeNull();

  // Saving the row failed, so there is nothing to rate.
  stream.send({ type: "error", errorText: TEXTS.stoppedEarly });
  await screen.findByRole("alert");
  expect(screen.queryByRole("button", { name: GOOD })).toBeNull();

  // The next answer gets thumbs, and the stopped one still has none.
  await send(user, "How long between tries?");
  await thumb(GOOD);
  expect(screen.getAllByRole("button", { name: GOOD })).toHaveLength(1);
});

// Spec 014, AC4
test("a thumb sends the rating and shows as pressed once saved", async () => {
  const fetch = stubFetch(streamOf(answer(ANSWER)));
  let save!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise((resolve) => (save = resolve)));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  const up = await thumb(GOOD);
  await user.click(up);
  expect(ratings(fetch)).toEqual([{ question_id: ID, rating: 1 }]);
  // Not saved yet, so not pressed yet. The keyboard's focus stays on the thumb.
  expect(pressed()).toEqual([false, false]);
  expect(document.activeElement).toBe(up);

  save(saved());
  await waitFor(() => expect(pressed()).toEqual([true, false]));
  expect(document.activeElement).toBe(up);
});

test("the other thumb changes the rating", async () => {
  const fetch = stubFetch(streamOf(answer(ANSWER)), saved(), saved());
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await user.click(await thumb(GOOD));
  await waitFor(() => expect(pressed()).toEqual([true, false]));
  await user.click(await thumb(BAD));
  await waitFor(() => expect(pressed()).toEqual([false, true]));
  expect(ratings(fetch)).toEqual([
    { question_id: ID, rating: 1 },
    { question_id: ID, rating: -1 },
  ]);
});

test("a pressed thumb sends nothing", async () => {
  const fetch = stubFetch(streamOf(answer(ANSWER)), saved());
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await user.click(await thumb(GOOD));
  await waitFor(() => expect(pressed()).toEqual([true, false]));
  await user.click(await thumb(GOOD));
  expect(pressed()).toEqual([true, false]);
  expect(ratings(fetch)).toHaveLength(1);
});

test("clicks are ignored while a rating is being saved", async () => {
  const fetch = stubFetch(streamOf(answer(ANSWER)));
  let save!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise((resolve) => (save = resolve)));
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await user.click(await thumb(GOOD));
  await user.click(await thumb(GOOD));
  await user.click(await thumb(BAD));
  save(saved());
  await waitFor(() => expect(pressed()).toEqual([true, false]));
  expect(ratings(fetch)).toEqual([{ question_id: ID, rating: 1 }]);
});

test("each answer keeps its own rating", async () => {
  const stream = openStream();
  const fetch = stubFetch(streamOf(answer(ANSWER)), stream.response, saved(), saved());
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await thumb(GOOD);
  await send(user, "How long between tries?");
  // The first answer is rated while the second one streams.
  const parts = answer("Five seconds.", SOURCES, NEXT_ID);
  for (const part of parts.slice(0, 3)) stream.send(part);
  await screen.findByText("Five seconds.");
  await user.click(await thumb(GOOD));
  await waitFor(() => expect(pressed()).toEqual([true, false]));

  for (const part of parts.slice(3)) stream.send(part);
  stream.end();
  await user.click(await thumb(BAD, 1));
  await waitFor(() => expect(pressed(1)).toEqual([false, true]));
  expect(pressed(0)).toEqual([true, false]);
  expect(ratings(fetch)).toEqual([
    { question_id: ID, rating: 1 },
    { question_id: NEXT_ID, rating: -1 },
  ]);
});

// Spec 014, AC5
test("a failed rating shows an error and keeps the earlier rating", async () => {
  const fetch = stubFetch(
    streamOf(answer(ANSWER)),
    saved(),
    Response.json({ error: TEXTS.serverError }, { status: 500 }),
  );
  const user = userEvent.setup();
  render(<Home />);

  await send(user, QUESTION);
  await user.click(await thumb(GOOD));
  await waitFor(() => expect(pressed()).toEqual([true, false]));

  // An error status, then no network.
  await user.click(await thumb(BAD));
  expect(await screen.findByText(NOT_SAVED)).toBeDefined();
  expect(pressed()).toEqual([true, false]);
  fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await user.click(await thumb(BAD));
  expect(await screen.findByText(NOT_SAVED)).toBeDefined();
  expect(pressed()).toEqual([true, false]);
  // The question box isn't affected: no page error, and the asker can send.
  expect(screen.queryByRole("alert")).toBeNull();
  await untilReady(user);

  fetch.mockResolvedValueOnce(saved());
  await user.click(await thumb(BAD));
  await waitFor(() => expect(pressed()).toEqual([false, true]));
  expect(screen.queryByText(NOT_SAVED)).toBeNull();
  expect(ratings(fetch)).toHaveLength(4);
});

// Spec 018, AC5

const OVER_LIMIT = "You've reached the limit of 5 questions a day. Please try again in 7 hours.";

test.fails("chat page shows the limit as a warning", async () => {
  stubFetch(
    streamOf(answer(ANSWER)),
    Response.json({ error: OVER_LIMIT }, { status: 429, headers: { "Retry-After": "25200" } }),
    streamOf(answer("Five seconds.", SOURCES, NEXT_ID)),
  );
  const user = userEvent.setup();
  render(<Home />);
  await send(user, QUESTION);
  await untilReady(user);

  await send(user, "How long between tries?");
  // role="alert": screen readers announce it at once.
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe(OVER_LIMIT);
  expect(warning(OVER_LIMIT)).toBe(alert);
  // The conversation stays, and the asker can send again.
  expect(screen.getByText(ANSWER)).toBeDefined();
  await send(user, "How long between tries?");
  await screen.findByText("Five seconds.");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("chat page shows other errors in red", async () => {
  stubFetch(
    Response.json({ error: TEXTS.upstream }, { status: 502 }),
    streamOf([...answer("Turn on", []).slice(0, 3), { type: "error", errorText: TEXTS.stoppedEarly }]),
  );
  const user = userEvent.setup();
  render(<Home />);
  for (const text of [TEXTS.upstream, TEXTS.stoppedEarly]) {
    await send(user, QUESTION);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(text));
    expect(screen.getByRole("alert").className).toContain("text-destructive");
    expect(warning(text)).toBeNull();
  }
});
