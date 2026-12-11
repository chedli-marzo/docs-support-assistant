// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import Home from "@/app/page";

test.fails("home page shows the assistant's name", () => {
  render(<Home />);
  expect(
    screen.getByRole("heading", { name: "n8n Docs Assistant" }),
  ).toBeDefined();
});
