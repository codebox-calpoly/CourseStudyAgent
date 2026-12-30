# Contributing

Follow these steps when contributing to the repo! Make sure you have cloned the repo and are all set to go.

## Making Changes

Before you start making changes, always make sure you're on the main branch.

1. Make sure your code is up to date with `git pull`
2. Create a new branch with `git checkout -b <name-of-branch>`
3. Make your changes

## Commiting Changes

Using git or your choice of preference, follow these steps (assuming you have done the above).

1. `git add .` (to stage all files) or `git add <file-name>` (to stage specific file)
2. `git commit -m "<type>: <description>"` using [conventional commit messages](https://www.conventionalcommits.org/en/v1.0.0/)
3. `git push -u origin <name-of-branch>`

## Making Pull Requests

After pushing, go to the project repo on Github

1. Create a new pull request and fill out the PR template
2. Make sure your PR is linked to the corresponding issue
3. Request a reviewer to check out your code
4. Once approved, your code is ready to be merged!

## Component tests

Place component tests next to the component, using the `.test.tsx` suffix. These tests run in jsdom; existing `.test.ts` tests run in Node. Run the suite with `pnpm test`.

Use `render` and `screen` from `@testing-library/react` to render a component and find elements as a user would. Use `userEvent` from `@testing-library/user-event` for interactions. See [the component example test](../src/component-example.test.tsx) for an example. Rendered components are cleaned up after each test.

To fake `fetch`, use a Vitest stub and restore globals after each test:

```ts
import { afterEach, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}")));
```

To control timers, enable fake timers in the test and restore real timers afterward. Wrap timer advances that update React state in `act`:

```ts
import { act } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => vi.useRealTimers());

vi.useFakeTimers();
// Render the component and start its timer.
act(() => vi.advanceTimersByTime(1000));
```

When using `userEvent` with fake timers, set it up with `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })` so interactions can advance their timers.

## Conventions

- Branch names: `<name>/<short-description>`, e.g. `snehil/add-schema`
- PR titles: conventional commit style, e.g. `feat: add join codes`
- Before pushing: `pnpm lint && pnpm typecheck && pnpm test && pnpm format`
- Never commit `.env.local`; add new variables to `.env.example`
