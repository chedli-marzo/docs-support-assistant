import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "n8n Docs Assistant",
  description: "Answers from the n8n docs, with links to the sources.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
