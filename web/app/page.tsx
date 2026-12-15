"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useState, type FormEvent, type KeyboardEvent } from "react";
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
    <main>
      <h1>n8n Docs Assistant</h1>
      <div aria-live="polite">
        {messages.map((message) => (
          <Message key={message.id} message={message} />
        ))}
      </div>
      {error && <p role="alert">{errorText(error)}</p>}
      <form onSubmit={onSubmit}>
        <label htmlFor="question">Your question</label>
        <textarea
          id="question"
          rows={3}
          maxLength={MAX_QUESTION}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="submit" disabled={!canSend}>
          Ask
        </button>
      </form>
    </main>
  );
}

/** A question, or an answer with its source links under it. */
function Message({ message }: { message: UIMessage }) {
  const text = message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  if (message.role === "user") return <p className="question">{text}</p>;

  const sources = message.parts.filter((part) => part.type === "source-url");
  return (
    <div className="answer">
      <p>{text}</p>
      {sources.length > 0 && (
        <ul aria-label="Sources">
          {sources.map((source) => (
            <li key={source.sourceId}>
              <a href={source.url} target="_blank" rel="noreferrer">
                {source.title ?? source.url}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
