import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, it } from "vitest";

function ExampleButton() {
  const [clicked, setClicked] = useState(false);

  return (
    <button type="button" onClick={() => setClicked(true)}>
      {clicked ? "Clicked" : "Click me"}
    </button>
  );
}

it("updates the button after a click", async () => {
  const user = userEvent.setup();
  render(<ExampleButton />);

  await user.click(screen.getByRole("button", { name: "Click me" }));

  expect(screen.getByRole("button", { name: "Clicked" })).toBeInTheDocument();
});
