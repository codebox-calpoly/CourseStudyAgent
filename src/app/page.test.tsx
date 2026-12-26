import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import Home from "./page";

it("shows the getting started instructions", () => {
  render(<Home />);

  expect(
    screen.getByRole("heading", {
      name: /to get started, edit the page\.tsx file/i,
    }),
  ).toBeInTheDocument();
});
