"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_QUESTION } from "@/lib/ask";
import { errorText, questionText } from "@/lib/chat";

// /api/ask takes only { question }, never the message history.
const transport = new DefaultChatTransport({
  api: "/api/ask",
  prepareSendMessagesRequest: ({ messages }) => ({ body: { question: questionText(messages) } }),
});

export default function Home() {
  const { messages, sendMessage, status, error } = useChat({ transport });
  const [input, setInput] = useState("");
  const streaming = status === "submitted" || status === "streaming";
  const question = input.trim();
  const canSend = !streaming && question !== "";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend) return;
    sendMessage({ text: question });
    setInput("");
  }

  /** Enter sends and Shift+Enter adds a line. An Enter that picks a word in an input method (IME) does neither. */
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 wrap-anywhere">
      <h1 className="text-2xl font-semibold">n8n Docs Assistant</h1>
      <div aria-live="polite" className="flex flex-col gap-4">
        {messages.map((message) => (
          <Message key={message.id} message={message} />
        ))}
      </div>
      {error && (
        <Alert variant="destructive">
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
    </main>
  );
}

/** A question, or an answer with its source links under it. */
function Message({ message }: { message: UIMessage }) {
  const text = message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  if (message.role === "user") return <p className="font-semibold">{text}</p>;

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
