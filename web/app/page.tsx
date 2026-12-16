"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Rating } from "@/components/rating";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { MAX_QUESTION } from "@/lib/ask";
import { errorText, isOverLimit, isUnanswered, messageText, questionText } from "@/lib/chat";

/** A message of the conversation. An answer's question_id comes in its stream's first part (architecture §5). */
type ChatMessage = UIMessage<{ question_id: string }>;

// /api/ask takes only { question }, never the message history.
const transport = new DefaultChatTransport({
  api: "/api/ask",
  prepareSendMessagesRequest: ({ messages }) => ({ body: { question: questionText(messages) } }),
});

export default function Home() {
  // The ids of the answers that ended well. Only these have a saved row to rate (spec 012, decision 5).
  const [finished, setFinished] = useState<string[]>([]);
  const { messages, sendMessage, status, error } = useChat<ChatMessage>({
    transport,
    onFinish: ({ message, isError, isAbort }) => {
      if (!isError && !isAbort) setFinished((ids) => [...ids, message.id]);
    },
  });
  const [input, setInput] = useState("");
  const conversation = useRef<HTMLDivElement>(null);
  const streaming = status === "submitted" || status === "streaming";
  // The answer's message can exist before its first word does.
  const last = messages.at(-1);
  const waiting = streaming && (last?.role !== "assistant" || messageText(last) === "");
  const question = input.trim();
  const canSend = !streaming && question !== "";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    sendMessage({ text: question });
    setInput("");
    // Back to the newest message, if the asker had scrolled up.
    if (conversation.current) conversation.current.scrollTop = 0;
  }

  /** Enter sends and Shift+Enter adds a line. An Enter that picks a word in an input method (IME) does neither. */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  return (
    // The conversation scrolls and the question box stays under it, at the bottom of the window.
    // On a window under 320px high, the page itself scrolls, so the conversation keeps some room.
    <main className="flex h-dvh min-h-80 flex-col wrap-anywhere">
      {/* flex-col-reverse starts the scroll at the bottom, so a growing answer stays in view. */}
      <div
        ref={conversation}
        role="region"
        aria-label="Conversation"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto -outline-offset-2"
      >
        <div className="mx-auto mb-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
          <h1 className="text-2xl font-semibold">n8n Docs Assistant</h1>
          <div aria-live="polite" className="flex flex-col gap-4">
            {messages.map((message) => (
              // An answer with no text yet shows nothing, so it takes no space either.
              <div key={message.id} className="flex flex-col gap-2 empty:hidden">
                <Message message={message} streaming={streaming && message === last} />
                {message.metadata && finished.includes(message.id) && (
                  <Rating questionId={message.metadata.question_id} />
                )}
              </div>
            ))}
            {waiting && <Waiting />}
          </div>
        </div>
      </div>
      <div className="border-t">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-4">
          {error && (
            <Alert variant={isOverLimit(error) ? "warning" : "destructive"}>
              <AlertDescription>{errorText(error)}</AlertDescription>
            </Alert>
          )}
          <form onSubmit={onSubmit} className="flex flex-col gap-2">
            <Label htmlFor="question">Your question</Label>
            <Textarea
              id="question"
              rows={3}
              maxLength={MAX_QUESTION}
              aria-describedby="question-count"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={onKeyDown}
              className="max-h-40"
            />
            <div className="flex items-center justify-between gap-4">
              <p id="question-count" className="text-sm text-muted-foreground">
                {input.length.toLocaleString("en-US")} / {MAX_QUESTION.toLocaleString("en-US")}
              </p>
              <Button type="submit" disabled={!canSend}>
                Ask
              </Button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}

/** Stands in for the answer until its first word. */
function Waiting() {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <span className="sr-only">Loading the answer</span>
        <Skeleton className="h-4" />
        <Skeleton className="h-4" />
        <Skeleton className="h-4 w-1/2" />
      </CardContent>
    </Card>
  );
}

/** A question, an answer with its source links under it, or an "I don't know". An answer with no text yet shows nothing. */
function Message({ message, streaming }: { message: UIMessage; streaming: boolean }) {
  const text = messageText(message);
  if (message.role === "user") return <p className="font-semibold">{text}</p>;
  if (text === "") return null;
  if (!streaming && isUnanswered(message)) {
    return (
      // No role="alert": the live region around it reads it out like any answer.
      <Alert variant="warning" role={undefined}>
        <AlertDescription className="text-base">{text}</AlertDescription>
      </Alert>
    );
  }

  const sources = message.parts.filter((part) => part.type === "source-url");
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <p className="leading-answer whitespace-pre-wrap">{text}</p>
        {sources.length > 0 && (
          <ul aria-label="Sources" className="flex flex-wrap gap-2">
            {sources.map((source) => (
              <li key={source.sourceId}>
                <Badge asChild>
                  <a href={source.url} target="_blank" rel="noreferrer">
                    {source.title ?? source.url}
                  </a>
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
